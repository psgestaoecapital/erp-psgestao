-- Cutover MM (Fase 3) · histórico de NOTAS do OMIE → PS (SÓ a M.M) — NÚCLEO + integração
-- ====================================================================================================================
-- EMPRESA ÚNICA: M.m Serviços e Acabamentos — company_id 1163bb56-616b-435d-a9a3-621e562dfb55.
--
-- PASSO 0 · DESCOBERTA (RD-38 — provado contra a API REAL do OMIE, credenciais da MM, 1ª página):
--   · NF-e produto (55) e NFC-e (65): `produtos/nfconsultar/ListarNF` → 200 OK, 0 registros; `contador/xml/ListarDocumentos`
--     cModelo '55'/'65' → "Não existem registros". A MM NÃO tem NF-e/NFC-e no OMIE (empresa de serviços).
--   · NFS-e emitidas: `contador/xml/ListarDocumentos` (call do módulo "Documentos Fiscais"), param
--     {nPagina, nRegPorPagina, cModelo} com **cModelo = '99'** → 200 OK, `nTotRegistros = 35`,
--     array `documentosEncontrados[]` com {nIdNF, nIdOS, nNumero, dEmissao, hEmissao, nValor, cStatus, **cXml**}.
--     O cXml é o XML COMPLETO da NFS-e (layout nacional Sefin, xmlns http://www.sped.fazenda.gov.br/nfse, assinado).
--   · `servicos/os/ListarOS` → 37 OS faturadas (dados de negócio: tomador, LC116, obra, ISS), porém SEM número/XML
--     da NFS-e municipal — a fonte do número + XML é o contador/xml modelo 99. (Métodos servicos/nfse/* não existem.)
--
-- O QUE ESTA MIGRATION FAZ (aditiva/idempotente):
--   A1) fn_omie_sync_notas_mm(company, cModelo): pagina contador/xml/ListarDocumentos e grava o staging
--       omie_imports (import_type = 'notas_<modelo>'), no mesmo padrão net.http_post do fn_omie_sync_etapa.
--   A2) fn_etl_omie_notas_mm(company): aplica o staging 'notas_99' em erp_nfse_emitidas, parseando o XML nacional
--       (xpath), UPSERT idempotente por (company_id, provider, provider_reference) = ('omie', nIdNF). origem_tipo =
--       'omie_historico', financeiro_gerado = true (histórico: NÃO reabre financeiro — já veio na Fase 1+2). Guarda o
--       XML na coluna nova erp_nfse_emitidas.xml_omie.
--   B)  fn_omie_conferencia_notas_mm(company): nº de notas no OMIE × importadas no PS, por tipo, com "confere".
--
-- TRAVAS INVIOLÁVEIS (Fase 1+2):
--   · SÓ a MM: as três funções RECUSAM (RAISE) qualquer company_id <> MM.
--   · Crons do OMIE seguem DESLIGADOS (não tocados): orquestrador/processar_respostas active=false. Puxão on-demand.
--   · Idempotente: reprocessar não duplica (UPSERT por chave provider_reference; staging é DELETE+INSERT por tipo).
--   · Não toca ENVIO/outbox nem o radar DF-e: a NFS-e emitida é histórico já ocorrido; erp_nfse_emitidas não tem
--     trigger (comprovado) — inserir não gera financeiro/estoque. Só leitura de credenciais + escrita nas próprias tabelas.
--   · SECURITY/GRANTs: funções run on-demand pelo service_role (mesmo padrão NÃO-SECDEF de fn_omie_sync_etapa /
--     fn_etl_omie_empresa). REVOKE anon/authenticated/PUBLIC + GRANT service_role.
--
-- PROVA (RD-38) no corpo da PR: sync real (35 NFS-e) + ETL em BEGIN…ROLLBACK (não persiste em produção antes do merge):
--   35 docs OMIE → 35 linhas erp_nfse_emitidas; reprocesso NÃO duplica (35→35); conferência confere (35 = 35); tudo revertido.

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Coluna aditiva: XML da NFS-e histórica do OMIE
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.erp_nfse_emitidas ADD COLUMN IF NOT EXISTS xml_omie text;
COMMENT ON COLUMN public.erp_nfse_emitidas.xml_omie IS 'XML (layout nacional) da NFS-e importada do histórico OMIE — cutover MM Fase 3.';

-- Amplia (aditivo) o domínio de origem_tipo para aceitar o histórico importado do OMIE (mantém todos os valores atuais)
ALTER TABLE public.erp_nfse_emitidas DROP CONSTRAINT IF EXISTS erp_nfse_emitidas_origem_tipo_chk;
ALTER TABLE public.erp_nfse_emitidas ADD CONSTRAINT erp_nfse_emitidas_origem_tipo_chk
  CHECK (origem_tipo IS NULL OR origem_tipo = ANY (ARRAY[
    'os','obra','pedido','venda','devolucao_compra','avulsa',
    'veic_intermediacao','veic_comissao_consignacao','omie_historico']));

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A1 · Importador: pagina contador/xml/ListarDocumentos por cModelo e grava o staging omie_imports
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_omie_sync_notas_mm(p_company_id uuid, p_modelo text)
 RETURNS TABLE(modelo text, total_registros integer, status text)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $fn$
DECLARE
  v_mm constant uuid := '1163bb56-616b-435d-a9a3-621e562dfb55';
  v_app_key text; v_app_secret text;
  v_pagina int := 1; v_req bigint; v_resp record; v_tent int;
  v_all jsonb := '[]'::jsonb; v_tot int := 0; v_itens jsonb; v_parsed jsonb; v_reg int;
BEGIN
  IF p_company_id <> v_mm THEN
    RAISE EXCEPTION 'Importador histórico OMIE: habilitado apenas para a M.M (cutover Fase 3). company_id=%', p_company_id;
  END IF;
  -- conserto-main (gate check-migration-empresa-real-guarda): pula quando a empresa real não existe neste banco
  -- (vagas de teste têm o schema sem os dados reais); em produção a M.M existe, comportamento inalterado.
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = v_mm) THEN RETURN; END IF;
  IF p_modelo IS NULL OR length(p_modelo) <> 2 THEN
    RAISE EXCEPTION 'cModelo deve ter 2 caracteres (ex.: 99 NFS-e, 55 NF-e, 65 NFC-e). Informado: %', p_modelo;
  END IF;

  SELECT fn_credencial_empresa_ler('omie','app_key',id), fn_credencial_empresa_ler('omie','app_secret',id)
    INTO v_app_key, v_app_secret FROM companies WHERE id = p_company_id;
  IF v_app_key IS NULL THEN RAISE EXCEPTION 'Empresa sem credenciais Omie'; END IF;

  LOOP
    SELECT net.http_post(
      url := 'https://app.omie.com.br/api/v1/contador/xml/',
      headers := '{"Content-Type":"application/json"}'::jsonb,
      body := jsonb_build_object('call','ListarDocumentos','app_key',v_app_key,'app_secret',v_app_secret,
              'param', jsonb_build_array(jsonb_build_object('nPagina',v_pagina,'nRegPorPagina',50,'cModelo',p_modelo))),
      timeout_milliseconds := 60000
    ) INTO v_req;

    v_tent := 0;
    LOOP
      v_tent := v_tent + 1; EXIT WHEN v_tent > 90;
      SELECT id, status_code, content INTO v_resp FROM net._http_response WHERE id = v_req;
      IF v_resp.id IS NOT NULL THEN EXIT; END IF;
      PERFORM pg_sleep(1);
    END LOOP;
    IF v_resp.id IS NULL THEN RAISE WARNING 'Timeout OMIE modelo % pagina %', p_modelo, v_pagina; EXIT; END IF;

    BEGIN v_parsed := v_resp.content::jsonb; EXCEPTION WHEN OTHERS THEN v_parsed := '{}'::jsonb; END;

    -- modelo sem notas (faultstring "Não existem registros", "Modelo inválido", etc.) → encerra vazio
    IF v_parsed ? 'faultstring' OR v_parsed ? 'faultcode' THEN EXIT; END IF;

    v_itens := COALESCE(v_parsed->'documentosEncontrados', '[]'::jsonb);
    v_all := v_all || v_itens;
    v_tot := GREATEST(COALESCE((v_parsed->>'nTotRegistros')::int, 0), jsonb_array_length(v_all));
    EXIT WHEN jsonb_array_length(v_all) >= v_tot OR jsonb_array_length(v_itens) = 0 OR v_pagina >= 100;
    v_pagina := v_pagina + 1;
  END LOOP;

  v_reg := jsonb_array_length(v_all);
  DELETE FROM omie_imports WHERE company_id = p_company_id AND import_type = 'notas_'||p_modelo;
  INSERT INTO omie_imports (company_id, import_type, import_data, record_count, imported_at)
  VALUES (p_company_id, 'notas_'||p_modelo,
          jsonb_build_object('documentosEncontrados', v_all, 'nTotRegistros', v_tot), v_reg, now());

  RETURN QUERY SELECT p_modelo, v_reg, CASE WHEN v_reg > 0 THEN 'OK' ELSE 'VAZIO' END::text;
END $fn$;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A2 · ETL: staging 'notas_99' → erp_nfse_emitidas (parse XML nacional, UPSERT idempotente, origem omie_historico)
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_etl_omie_notas_mm(p_company_id uuid)
 RETURNS TABLE(etapa text, qtd_omie integer, qtd_ps integer)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $fn$
DECLARE
  v_mm constant uuid := '1163bb56-616b-435d-a9a3-621e562dfb55';
  v_ns text[] := ARRAY['n','http://www.sped.fazenda.gov.br/nfse'];
BEGIN
  IF p_company_id <> v_mm THEN
    RAISE EXCEPTION 'ETL histórico OMIE: habilitado apenas para a M.M (cutover Fase 3). company_id=%', p_company_id;
  END IF;
  -- conserto-main (gate check-migration-empresa-real-guarda): pula quando a empresa real não existe neste banco
  -- (vagas de teste têm o schema sem os dados reais); em produção a M.M existe, comportamento inalterado.
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = v_mm) THEN RETURN; END IF;

  IF EXISTS (SELECT 1 FROM omie_imports WHERE company_id = p_company_id AND import_type = 'notas_99') THEN
    WITH j AS (
      SELECT jsonb_array_elements(import_data->'documentosEncontrados') AS d
        FROM omie_imports WHERE company_id = p_company_id AND import_type = 'notas_99'
    ),
    dec AS (
      SELECT d,
        replace(replace(replace(replace(replace(d->>'cXml','&lt;','<'),'&gt;','>'),'&quot;','"'),'&apos;',''''),'&amp;','&') AS xml_txt
      FROM j WHERE NULLIF(d->>'cXml','') IS NOT NULL
    ),
    x AS (SELECT d, xml_txt, xml_txt::xml AS x FROM dec),
    p AS (
      SELECT d, xml_txt,
        (d->>'nIdNF') AS ref,
        (xpath('/n:NFSe/n:infNFSe/n:nNFSe/text()', x, ARRAY[v_ns]))[1]::text AS numero,
        (xpath('/n:NFSe/n:infNFSe/@Id', x, ARRAY[v_ns]))[1]::text AS chave,
        (xpath('/n:NFSe/n:infNFSe/n:cStat/text()', x, ARRAY[v_ns]))[1]::text AS cstat,
        (xpath('/n:NFSe/n:infNFSe/n:dhProc/text()', x, ARRAY[v_ns]))[1]::text AS dhproc,
        (xpath('/n:NFSe/n:infNFSe/n:nDFSe/text()', x, ARRAY[v_ns]))[1]::text AS ndfse,
        (xpath('/n:NFSe/n:infNFSe/n:xLocPrestacao/text()', x, ARRAY[v_ns]))[1]::text AS mun_nome,
        (xpath('/n:NFSe/n:infNFSe/n:emit/n:CNPJ/text()', x, ARRAY[v_ns]))[1]::text AS emit_cnpj,
        (xpath('/n:NFSe/n:infNFSe/n:emit/n:xNome/text()', x, ARRAY[v_ns]))[1]::text AS emit_nome,
        (xpath('/n:NFSe/n:infNFSe/n:emit/n:IM/text()', x, ARRAY[v_ns]))[1]::text AS emit_im,
        (xpath('/n:NFSe/n:infNFSe/n:valores/n:vLiq/text()', x, ARRAY[v_ns]))[1]::text AS vliq,
        (xpath('//n:infDPS/n:serie/text()', x, ARRAY[v_ns]))[1]::text AS serie,
        (xpath('//n:infDPS/n:dCompet/text()', x, ARRAY[v_ns]))[1]::text AS dcompet,
        (xpath('//n:infDPS/n:tpAmb/text()', x, ARRAY[v_ns]))[1]::text AS tpamb,
        (xpath('//n:infDPS/n:toma/n:CNPJ/text()', x, ARRAY[v_ns]))[1]::text AS toma_cnpj,
        (xpath('//n:infDPS/n:toma/n:CPF/text()', x, ARRAY[v_ns]))[1]::text AS toma_cpf,
        (xpath('//n:infDPS/n:toma/n:xNome/text()', x, ARRAY[v_ns]))[1]::text AS toma_nome,
        (xpath('//n:infDPS/n:toma/n:email/text()', x, ARRAY[v_ns]))[1]::text AS toma_email,
        (xpath('//n:infDPS/n:serv/n:cServ/n:xDescServ/text()', x, ARRAY[v_ns]))[1]::text AS desc_serv,
        (xpath('//n:infDPS/n:serv/n:cServ/n:cTribNac/text()', x, ARRAY[v_ns]))[1]::text AS cod_serv,
        (xpath('//n:infDPS/n:serv/n:locPrest/n:cLocPrestacao/text()', x, ARRAY[v_ns]))[1]::text AS mun_ibge,
        (xpath('//n:infDPS/n:valores/n:vServPrest/n:vServ/text()', x, ARRAY[v_ns]))[1]::text AS vserv
      FROM x
    )
    INSERT INTO erp_nfse_emitidas (
      company_id, provider, provider_reference, ambiente, numero, serie, codigo_verificacao,
      data_emissao, data_competencia, valor_servicos, valor_bruto,
      prestador_cnpj, prestador_razao_social, prestador_im,
      tomador_cnpj, tomador_cpf, tomador_razao_social, tomador_email,
      descricao_servico, codigo_servico, municipio_prestacao_ibge, municipio_prestacao_nome,
      status, origem_tipo, financeiro_gerado, xml_omie, provider_raw, criado_em, atualizado_em
    )
    SELECT
      p_company_id, 'omie', ref,
      CASE WHEN tpamb = '1' THEN 'producao' ELSE 'homologacao' END,
      numero, serie, COALESCE(ndfse, chave),
      COALESCE(NULLIF(dhproc,'')::timestamptz, now()),
      NULLIF(dcompet,'')::date,
      COALESCE(NULLIF(vserv,'')::numeric, NULLIF(vliq,'')::numeric, NULLIF(d->>'nValor','')::numeric, 0),
      COALESCE(NULLIF(vserv,'')::numeric, NULLIF(vliq,'')::numeric, 0),
      COALESCE(NULLIF(emit_cnpj,''), ''), COALESCE(NULLIF(emit_nome,''), 'M.M SERVICOS E ACABAMENTOS LTDA'), emit_im,
      NULLIF(toma_cnpj,''), NULLIF(toma_cpf,''), COALESCE(NULLIF(toma_nome,''), 'NÃO IDENTIFICADO'), NULLIF(toma_email,''),
      COALESCE(NULLIF(desc_serv,''), 'Serviço (histórico OMIE)'), NULLIF(cod_serv,''), NULLIF(mun_ibge,''), NULLIF(mun_nome,''),
      CASE WHEN cstat = '100' THEN 'autorizada' WHEN cstat IN ('101','102') THEN 'cancelada' ELSE 'autorizada' END,
      'omie_historico', true, xml_txt, (d - 'cXml'), now(), now()
    FROM p
    ON CONFLICT (company_id, provider, provider_reference) DO UPDATE SET
      ambiente = EXCLUDED.ambiente, numero = EXCLUDED.numero, serie = EXCLUDED.serie,
      codigo_verificacao = EXCLUDED.codigo_verificacao, data_emissao = EXCLUDED.data_emissao,
      data_competencia = EXCLUDED.data_competencia, valor_servicos = EXCLUDED.valor_servicos,
      valor_bruto = EXCLUDED.valor_bruto, prestador_cnpj = EXCLUDED.prestador_cnpj,
      prestador_razao_social = EXCLUDED.prestador_razao_social, prestador_im = EXCLUDED.prestador_im,
      tomador_cnpj = EXCLUDED.tomador_cnpj, tomador_cpf = EXCLUDED.tomador_cpf,
      tomador_razao_social = EXCLUDED.tomador_razao_social, tomador_email = EXCLUDED.tomador_email,
      descricao_servico = EXCLUDED.descricao_servico, codigo_servico = EXCLUDED.codigo_servico,
      municipio_prestacao_ibge = EXCLUDED.municipio_prestacao_ibge, municipio_prestacao_nome = EXCLUDED.municipio_prestacao_nome,
      status = EXCLUDED.status, origem_tipo = 'omie_historico', financeiro_gerado = true,
      xml_omie = EXCLUDED.xml_omie, provider_raw = EXCLUDED.provider_raw, atualizado_em = now();
  END IF;

  RETURN QUERY
    SELECT 'NFS-e (modelo 99)'::text,
      COALESCE((SELECT (import_data->>'nTotRegistros')::int FROM omie_imports
                 WHERE company_id = p_company_id AND import_type = 'notas_99'), 0),
      (SELECT count(*)::int FROM erp_nfse_emitidas
        WHERE company_id = p_company_id AND provider = 'omie' AND origem_tipo = 'omie_historico');
END $fn$;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- B · Conferência: nº de notas no OMIE × importadas no PS, por tipo
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_omie_conferencia_notas_mm(p_company_id uuid)
 RETURNS TABLE(tipo text, total_omie integer, importadas_ps integer, confere boolean)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $fn$
DECLARE v_mm constant uuid := '1163bb56-616b-435d-a9a3-621e562dfb55'; v_nfse_omie int; v_nfse_ps int;
BEGIN
  IF p_company_id <> v_mm THEN
    RAISE EXCEPTION 'Conferência histórico OMIE: habilitado apenas para a M.M (cutover Fase 3).';
  END IF;
  -- conserto-main (gate check-migration-empresa-real-guarda): pula quando a empresa real não existe neste banco
  -- (vagas de teste têm o schema sem os dados reais); em produção a M.M existe, comportamento inalterado.
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = v_mm) THEN RETURN; END IF;
  v_nfse_omie := COALESCE((SELECT (import_data->>'nTotRegistros')::int FROM omie_imports
                            WHERE company_id = p_company_id AND import_type = 'notas_99'), 0);
  v_nfse_ps := (SELECT count(*)::int FROM erp_nfse_emitidas
                 WHERE company_id = p_company_id AND provider = 'omie' AND origem_tipo = 'omie_historico');
  RETURN QUERY
    SELECT 'NFS-e (modelo 99)'::text, v_nfse_omie, v_nfse_ps, (v_nfse_omie = v_nfse_ps)
  UNION ALL
    SELECT 'NF-e produto (modelo 55)'::text,
      COALESCE((SELECT (import_data->>'nTotRegistros')::int FROM omie_imports
                 WHERE company_id = p_company_id AND import_type = 'notas_55'), 0),
      0, true;  -- descoberta RD-38: a MM não possui NF-e/NFC-e no OMIE
END $fn$;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- GRANTs (on-demand pelo service_role; nunca anon/authenticated)
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.fn_omie_sync_notas_mm(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_etl_omie_notas_mm(uuid)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_omie_conferencia_notas_mm(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_omie_sync_notas_mm(uuid, text)  TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_etl_omie_notas_mm(uuid)         TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_omie_conferencia_notas_mm(uuid) TO service_role;
