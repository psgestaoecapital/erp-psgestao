-- Task F (núcleo revenda) · Consignante e demais pessoas fiscais PUXADOS DO CADASTRO; MUNICÍPIO SEMPRE PELO IBGE,
-- nunca texto livre (CEO). Origem: Alliance — "São Miguel do Oeste" digitado sem acento ("Sao Miguel do Oeste") não
-- resolvia o IBGE porque a NFS-e de comissão redescobria o código por nome com ILIKE (sensível a acento). Agora o
-- front (CepEndereco) deriva e TRAVA o codigo_ibge e grava-o no endereço; a rota lê o código direto.
--
-- Esta migration NÃO muda cálculo/XML/retenção de nota e NÃO altera dado de cliente. Faz 4 coisas, aditivas e
-- idempotentes (RD-52):
--   1) fn_veic_remetente_salvar passa a carregar `codigo_ibge` no jsonb vendedor_pf (antes descartava a chave);
--   2) blueprint vivo (Ficha do veículo) ganha a regra "pessoa fiscal do cadastro + município pelo IBGE";
--   3) ajuda "?" (RD-95) das peças novas do PessoaFiscalBusca;
--   4) backfill LEVE e set-based (sem função por linha — incidente 03/10) do codigo_ibge que falta em veículos já
--      cadastrados, resolvendo o nome do município SEM ACENTO contra a tabela oficial, só quando houver UM único
--      município para (cidade,uf) — nunca chuta; o que não casar fica como está e é CONTADO no aviso.

-- ───────────────────────────── 1) fn_veic_remetente_salvar + codigo_ibge ─────────────────────────────
-- RD-38: definição viva lida com pg_get_functiondef em 06/12; só acrescenta a chave codigo_ibge ao jsonb montado —
-- resto idêntico (mesma guarda de empresa, mesma validação de documento, mesmo evento).
CREATE OR REPLACE FUNCTION public.fn_veic_remetente_salvar(p_veiculo_id uuid, p_remetente jsonb, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_autor uuid := auth.uid(); v_doc text; v_nome text; v_jsonb jsonb;
BEGIN
  SELECT company_id INTO v_company FROM veic_veiculo WHERE id = p_veiculo_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'veiculo_nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  v_nome := NULLIF(btrim(coalesce(p_remetente->>'nome', '')), '');
  v_doc  := NULLIF(regexp_replace(coalesce(p_remetente->>'documento', p_remetente->>'cpf', ''), '\D', '', 'g'), '');
  IF v_doc IS NOT NULL AND length(v_doc) NOT IN (11, 14) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'documento_invalido', 'campo', 'remetente_documento'); END IF;

  IF v_nome IS NULL AND v_doc IS NULL THEN
    v_jsonb := NULL;
  ELSE
    v_jsonb := jsonb_strip_nulls(jsonb_build_object(
      'nome', v_nome,
      'documento', v_doc,
      'cep', NULLIF(regexp_replace(coalesce(p_remetente->>'cep',''), '\D', '', 'g'), ''),
      'logradouro', NULLIF(btrim(coalesce(p_remetente->>'logradouro','')), ''),
      'numero', NULLIF(btrim(coalesce(p_remetente->>'numero','')), ''),
      'bairro', NULLIF(btrim(coalesce(p_remetente->>'bairro','')), ''),
      'municipio', NULLIF(btrim(coalesce(p_remetente->>'municipio','')), ''),
      'uf', NULLIF(upper(btrim(coalesce(p_remetente->>'uf',''))), ''),
      -- Task F · código IBGE do município (derivado/travado no front; a entrada fiscal prefere o código pronto)
      'codigo_ibge', NULLIF(regexp_replace(coalesce(p_remetente->>'codigo_ibge',''), '\D', '', 'g'), '')
    ));
  END IF;

  UPDATE veic_veiculo SET vendedor_pf = v_jsonb, updated_by = v_autor, updated_at = now()
  WHERE id = p_veiculo_id;

  INSERT INTO veic_veiculo_evento(company_id, veiculo_id, tipo, descricao, usuario_id, payload)
  VALUES (v_company, p_veiculo_id, 'edicao',
          CASE WHEN v_jsonb IS NULL THEN 'Remetente da entrada removido' ELSE 'Remetente da entrada salvo' END,
          v_autor, jsonb_build_object('tem_remetente', v_jsonb IS NOT NULL));

  RETURN jsonb_build_object('ok', true, 'tem_remetente', v_jsonb IS NOT NULL);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'erro', 'falha_ao_salvar', 'sqlstate', SQLSTATE, 'mensagem', SQLERRM);
END $function$;

-- Guarda da função SECURITY DEFINER (check-fn-guards): não é rota pública — fecha para anon/PUBLIC e abre só para
-- usuário logado e a conexão de serviço (a rotina do Code). A guarda de empresa (fn__guarda_empresa) já está no corpo.
REVOKE ALL ON FUNCTION public.fn_veic_remetente_salvar(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_veic_remetente_salvar(uuid, jsonb, uuid) TO authenticated, service_role;

-- ───────────────────────────── 2) Blueprint vivo (Ficha do veículo) ─────────────────────────────
-- RD-100: termo genérico ("cadastro", "IBGE"), sem nome de terceiro. Idempotente por NOT EXISTS no texto da regra.
INSERT INTO public.blueprint_tela_requisito (tela_num, tela_nome, vertical, rota_padrao, tipo, prioridade, requisito)
SELECT 4, 'Ficha do veículo', 'revenda_veiculos', '/dashboard/revenda/veiculo/[id]', 'regra', 'essencial',
  'Consignante e remetente da entrada puxados do cadastro de clientes; município sempre pelo código IBGE (travado pelo CEP ou por cidade/UF), nunca texto livre'
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito
   WHERE rota_padrao = '/dashboard/revenda/veiculo/[id]'
     AND requisito LIKE 'Consignante e remetente da entrada puxados do cadastro%'
);

-- ───────────────────────────── 3) Ajuda "?" (RD-95) das peças novas ─────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, status)
VALUES
('revenda.veiculo.remetente_endereco', '/dashboard/revenda/veiculo', 'Remetente da entrada', 'Endereço do remetente',
  'Informe o CEP e confirme — o endereço e o código do município (IBGE) são preenchidos e travados automaticamente. Sem CEP, informe cidade e UF e clique em "Buscar IBGE".',
  'É o endereço do remetente na NF-e de entrada. O código do município (IBGE) é exigido pela nota e sai do cadastro/CEP, nunca digitado à mão.',
  'CEP 89900-000 → São Miguel do Oeste/SC, IBGE 4217204, preenchidos sozinhos.',
  'Digitar a cidade sem acento e seguir sem travar o IBGE: a nota de entrada pode não encontrar o município. Confirme o CEP (ou cidade/UF) até aparecer o código.',
  'revenda_veiculos', 'publicado'),
('revenda.veiculo.remetente_cadastrar', '/dashboard/revenda/veiculo', 'Remetente da entrada', 'Cadastrar no cadastro de clientes',
  'Nada a preencher: clique para salvar este remetente no cadastro de clientes (reaproveita nome, documento e endereço já digitados).',
  'Deixa o remetente no cadastro para a próxima emissão puxar tudo pronto, sem redigitar — e com o município já pelo IBGE.',
  'Comprou de uma pessoa nova: preencha nome/CPF e endereço, clique em Cadastrar e ele passa a aparecer na busca.',
  'Cadastrar sem endereço: o cliente entra, mas a próxima nota ainda vai pedir o endereço. Preencha o CEP antes.',
  'revenda_veiculos', 'publicado'),
('revenda.veiculo.consignante_cadastrar', '/dashboard/revenda/veiculo', 'Consignação', 'Cadastrar no cadastro de clientes',
  'Nada a preencher: clique para salvar o consignante no cadastro de clientes (reaproveita nome, documento e endereço já digitados).',
  'Deixa o dono do veículo no cadastro para a NFS-e de comissão e as notas de consignação puxarem tudo pronto, com o município pelo IBGE.',
  'Consignante novo: preencha nome/CPF e endereço, clique em Cadastrar e ele passa a aparecer na busca.',
  'Cadastrar sem endereço com cidade/UF reconhecida: a NFS-e de comissão continua pedindo o município. Informe o CEP antes.',
  'revenda_veiculos', 'publicado'),
('revenda.patio.vendedor_endereco', '/dashboard/revenda/patio', 'Remetente da entrada', 'Endereço de quem entregou o veículo',
  'Informe o CEP e confirme — o endereço e o código do município (IBGE) são preenchidos e travados automaticamente. Sem CEP, informe cidade e UF e clique em "Buscar IBGE".',
  'É o endereço do remetente na NF-e de entrada. O código do município (IBGE) é exigido pela nota e sai do cadastro/CEP, nunca digitado à mão.',
  'CEP 89900-000 → São Miguel do Oeste/SC, IBGE 4217204, preenchidos sozinhos.',
  'Digitar a cidade sem acento e seguir sem travar o IBGE: a nota de entrada pode não encontrar o município. Confirme o CEP (ou cidade/UF) até aparecer o código.',
  'revenda_veiculos', 'publicado'),
('revenda.patio.vendedor_cadastrar', '/dashboard/revenda/patio', 'Remetente da entrada', 'Cadastrar no cadastro de clientes',
  'Nada a preencher: clique para salvar quem entregou o veículo no cadastro de clientes (reaproveita nome, documento e endereço já digitados).',
  'Deixa o remetente no cadastro para a próxima entrada puxar tudo pronto, sem redigitar — e com o município já pelo IBGE.',
  'Compra de uma pessoa nova: preencha nome/CPF e endereço, clique em Cadastrar e ele passa a aparecer na busca.',
  'Cadastrar sem endereço: o cliente entra, mas a próxima nota ainda vai pedir o endereço. Preencha o CEP antes.',
  'revenda_veiculos', 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- ───────────────────────────── 4) Backfill LEVE do codigo_ibge que falta ─────────────────────────────
-- Set-based (JOIN com a tabela oficial), SEM função por linha. Só mexe em veic_veiculo (NÃO em dado de cliente) e só
-- onde o código está vazio. "Nunca chuta": casa o nome SEM ACENTO/caixa na MESMA UF e só grava quando há UM único
-- município para o par (cidade,uf). Cópia de segurança antes (RD-38: contagem antes/depois no PR).
DO $backfill$
DECLARE
  v_cons_antes int; v_vpf_antes int; v_cons_depois int; v_vpf_depois int;
BEGIN
  -- cópia de segurança dos jsonb que serão tocados (idempotente: cria uma vez)
  CREATE TABLE IF NOT EXISTS public._bkp_taskf_veic_pessoa_ibge (
    veiculo_id uuid PRIMARY KEY, consignante_endereco jsonb, vendedor_pf jsonb, salvo_em timestamptz DEFAULT now()
  );

  -- municípios resolvíveis de forma única por (nome sem acento, uf)
  CREATE TEMP TABLE _mun_unico ON COMMIT DROP AS
    SELECT unaccent(lower(btrim(nome_municipio))) AS nome_norm, uf, min(codigo_ibge) AS codigo_ibge
      FROM public.erp_gov_nfse_municipios
     GROUP BY 1, 2 HAVING count(*) = 1;

  -- CONSIGNANTE: codigo_ibge ausente, cidade+uf preenchidos e resolvíveis de forma única
  SELECT count(*) INTO v_cons_antes
    FROM public.veic_veiculo v JOIN _mun_unico m
      ON m.nome_norm = unaccent(lower(btrim(v.consignante_endereco->>'cidade')))
     AND m.uf = upper(btrim(v.consignante_endereco->>'uf'))
   WHERE v.deleted_at IS NULL
     AND coalesce(btrim(v.consignante_endereco->>'codigo_ibge'),'') = ''
     AND coalesce(btrim(v.consignante_endereco->>'cidade'),'') <> ''
     AND length(upper(btrim(coalesce(v.consignante_endereco->>'uf','')))) = 2;

  INSERT INTO public._bkp_taskf_veic_pessoa_ibge(veiculo_id, consignante_endereco, vendedor_pf)
  SELECT v.id, v.consignante_endereco, v.vendedor_pf FROM public.veic_veiculo v JOIN _mun_unico m
      ON m.nome_norm = unaccent(lower(btrim(v.consignante_endereco->>'cidade')))
     AND m.uf = upper(btrim(v.consignante_endereco->>'uf'))
   WHERE v.deleted_at IS NULL
     AND coalesce(btrim(v.consignante_endereco->>'codigo_ibge'),'') = ''
     AND coalesce(btrim(v.consignante_endereco->>'cidade'),'') <> ''
     AND length(upper(btrim(coalesce(v.consignante_endereco->>'uf','')))) = 2
  ON CONFLICT (veiculo_id) DO NOTHING;

  UPDATE public.veic_veiculo v
     SET consignante_endereco = v.consignante_endereco || jsonb_build_object('codigo_ibge', m.codigo_ibge)
    FROM _mun_unico m
   WHERE v.deleted_at IS NULL
     AND m.nome_norm = unaccent(lower(btrim(v.consignante_endereco->>'cidade')))
     AND m.uf = upper(btrim(v.consignante_endereco->>'uf'))
     AND coalesce(btrim(v.consignante_endereco->>'codigo_ibge'),'') = ''
     AND coalesce(btrim(v.consignante_endereco->>'cidade'),'') <> ''
     AND length(upper(btrim(coalesce(v.consignante_endereco->>'uf','')))) = 2;
  GET DIAGNOSTICS v_cons_depois = ROW_COUNT;

  -- VENDEDOR_PF (remetente da entrada): chave `municipio`
  SELECT count(*) INTO v_vpf_antes
    FROM public.veic_veiculo v JOIN _mun_unico m
      ON m.nome_norm = unaccent(lower(btrim(v.vendedor_pf->>'municipio')))
     AND m.uf = upper(btrim(v.vendedor_pf->>'uf'))
   WHERE v.deleted_at IS NULL
     AND coalesce(btrim(v.vendedor_pf->>'codigo_ibge'),'') = ''
     AND coalesce(btrim(v.vendedor_pf->>'municipio'),'') <> ''
     AND length(upper(btrim(coalesce(v.vendedor_pf->>'uf','')))) = 2;

  INSERT INTO public._bkp_taskf_veic_pessoa_ibge(veiculo_id, consignante_endereco, vendedor_pf)
  SELECT v.id, v.consignante_endereco, v.vendedor_pf FROM public.veic_veiculo v JOIN _mun_unico m
      ON m.nome_norm = unaccent(lower(btrim(v.vendedor_pf->>'municipio')))
     AND m.uf = upper(btrim(v.vendedor_pf->>'uf'))
   WHERE v.deleted_at IS NULL
     AND coalesce(btrim(v.vendedor_pf->>'codigo_ibge'),'') = ''
     AND coalesce(btrim(v.vendedor_pf->>'municipio'),'') <> ''
     AND length(upper(btrim(coalesce(v.vendedor_pf->>'uf','')))) = 2
  ON CONFLICT (veiculo_id) DO NOTHING;

  UPDATE public.veic_veiculo v
     SET vendedor_pf = v.vendedor_pf || jsonb_build_object('codigo_ibge', m.codigo_ibge)
    FROM _mun_unico m
   WHERE v.deleted_at IS NULL
     AND m.nome_norm = unaccent(lower(btrim(v.vendedor_pf->>'municipio')))
     AND m.uf = upper(btrim(v.vendedor_pf->>'uf'))
     AND coalesce(btrim(v.vendedor_pf->>'codigo_ibge'),'') = ''
     AND coalesce(btrim(v.vendedor_pf->>'municipio'),'') <> ''
     AND length(upper(btrim(coalesce(v.vendedor_pf->>'uf','')))) = 2;
  GET DIAGNOSTICS v_vpf_depois = ROW_COUNT;

  RAISE NOTICE 'Task F backfill IBGE — consignante: % resolvíveis / % gravados; vendedor_pf: % resolvíveis / % gravados. (os não resolvidos ficam sem código, nunca chutado)',
    v_cons_antes, v_cons_depois, v_vpf_antes, v_vpf_depois;
END
$backfill$;
