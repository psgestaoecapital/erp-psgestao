-- Fiscal · NF-e(55)/NFC-e(65) · INUTILIZAÇÃO de faixa de numeração (Ajuste SINIEF 07/2005, cláusula décima quarta)
-- RD-107 · dossiê NF-e/NFC-e SC-PR (CEO 08/12), item 1 — FATIA DE ENVIO + TELA (a fatia de banco é a #8176).
--
-- O QUE MUDA:
--  1) erp_fiscal_inutilizacao ganha o retorno COMPLETO do emissor (resposta_provider jsonb), quem enviou e a marca
--     "conferir no emissor" (o emissor respondeu sem protocolo, ou a resposta não chegou: NUNCA se presume sucesso).
--  2) fn_fiscal_inutilizacao_previa: confere no banco que os números da faixa NUNCA foram usados por nota
--     autorizada / cancelada / denegada / em processamento (mesma empresa, modelo, série, ambiente). Nota com série não
--     registrada na faixa também bloqueia (pode ser da mesma série — na dúvida, não inutiliza).
--  3) fn_fiscal_inutilizacao_marcar_enviada e fn_fiscal_inutilizacao_registrar_retorno: transições
--     rascunho → enviada → inutilizada | rejeitada (ou enviada + conferir no emissor). SÓ o servidor (service_role) as
--     executa, depois da guarda de empresa/papel na rota /api/fiscal/nfe/inutilizar — o navegador não consegue marcar
--     uma faixa como "inutilizada" sozinho. "inutilizada" exige protocolo.
--  4) fn_fiscal_inutilizacao_listar passa a devolver a marca "conferir no emissor" e a data da última mudança.
--  5) Ajuda "?" (RD-95) de cada campo/ação da tela.
--  6) Trilha RD-107: item do Ajuste SINIEF 07/2005 em erp_conformidade_legal (os eventos das PRs o Eng. Chefe registra).
--
-- SEGURANÇA: funções SECURITY DEFINER com search_path public; a prévia valida a empresa contra
-- get_user_company_ids()/is_admin() (ou service_role); as de transição exigem service_role. REVOKE de PUBLIC/anon
-- (e de authenticated nas de transição). Nenhum dado de cliente é alterado; só estrutura nova, catálogo de ajuda e trilha.
-- RD-52: arquivo em supabase/migrations + PR; faixa de versão do agente dev A (…45).

BEGIN;

-- 1) Retorno do emissor e marca de conferência ------------------------------------------------------------------------
ALTER TABLE public.erp_fiscal_inutilizacao ADD COLUMN IF NOT EXISTS resposta_provider   jsonb;
ALTER TABLE public.erp_fiscal_inutilizacao ADD COLUMN IF NOT EXISTS conferir_no_emissor boolean NOT NULL DEFAULT false;
ALTER TABLE public.erp_fiscal_inutilizacao ADD COLUMN IF NOT EXISTS enviado_por         uuid;

-- 2) PRÉVIA: números da faixa já usados por nota que conta como emitida ---------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_previa(
  p_company_id     uuid,
  p_modelo         smallint,
  p_serie          integer,
  p_numero_inicial bigint,
  p_numero_final   bigint,
  p_ambiente       smallint
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_amb    text;
  v_usados jsonb;
  v_total  bigint;
  v_sobrep boolean;
BEGIN
  IF p_company_id IS NULL OR NOT (
       coalesce(auth.role(), '') = 'service_role'
       OR p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  IF p_modelo IS NULL OR p_modelo NOT IN (55, 65) OR p_serie IS NULL OR p_serie < 0 OR p_serie > 999
     OR p_numero_inicial IS NULL OR p_numero_final IS NULL OR p_numero_inicial < 1
     OR p_numero_final < p_numero_inicial OR p_numero_final > 999999999
     OR p_ambiente IS NULL OR p_ambiente NOT IN (1, 2) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'dados da faixa invalidos (modelo 55/65, serie 0-999, inicial >= 1, final >= inicial, ambiente 1/2)');
  END IF;
  v_amb := CASE WHEN p_ambiente = 1 THEN 'producao' ELSE 'homologacao' END;

  WITH notas AS (
    SELECT nullif(regexp_replace(coalesce(e.numero, ''), '\D', '', 'g'), '')::bigint AS num,
           e.serie,
           e.status
    FROM erp_nfe_emitidas e
    WHERE e.company_id = p_company_id
      AND coalesce(e.modelo, '55') = p_modelo::text
      AND coalesce(e.ambiente, 'producao') = v_amb
      AND e.status IN ('autorizada', 'cancelada', 'denegada', 'processando')
      AND (e.serie IS NULL OR coalesce(nullif(ltrim(e.serie, '0'), ''), '0') = p_serie::text)
  ), na_faixa AS (
    SELECT num, status, (serie IS NULL) AS serie_desconhecida
    FROM notas
    WHERE num BETWEEN p_numero_inicial AND p_numero_final
  )
  SELECT count(*),
         coalesce((SELECT jsonb_agg(jsonb_build_object('numero', x.num, 'status', x.status,
                                                       'serie_desconhecida', x.serie_desconhecida) ORDER BY x.num)
                   FROM (SELECT * FROM na_faixa ORDER BY num LIMIT 20) x), '[]'::jsonb)
  INTO v_total, v_usados
  FROM na_faixa;

  SELECT EXISTS (
    SELECT 1 FROM erp_fiscal_inutilizacao i
    WHERE i.company_id = p_company_id AND i.modelo = p_modelo AND i.serie = p_serie
      AND i.ambiente = p_ambiente
      AND i.status IN ('enviada', 'inutilizada')
      AND int8range(i.numero_inicial, i.numero_final, '[]') && int8range(p_numero_inicial, p_numero_final, '[]')
  ) INTO v_sobrep;

  RETURN jsonb_build_object(
    'ok', true,
    'livre', (v_total = 0 AND NOT v_sobrep),
    'total_usados', v_total,
    'usados', v_usados,
    'faixa_ja_enviada', v_sobrep
  );
END;
$function$;

-- 3a) Transição rascunho → enviada (SÓ servidor, antes de chamar o emissor) ------------------------------------------
-- ci-sem-guarda: fn_fiscal_inutilizacao_marcar_enviada — só service_role; a rota /api/fiscal/nfe/inutilizar confere usuário, papel de gerência e a empresa do registro antes de chamar
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_marcar_enviada(p_id uuid, p_usuario uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r       erp_fiscal_inutilizacao%ROWTYPE;
  v_prev  jsonb;
  v_ano   smallint := extract(year FROM (now() AT TIME ZONE 'America/Sao_Paulo'))::smallint;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  SELECT * INTO r FROM erp_fiscal_inutilizacao WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'pedido de inutilizacao nao encontrado');
  END IF;
  IF r.status <> 'rascunho' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so rascunho pode ser enviado (situacao atual: ' || r.status || ')');
  END IF;
  IF r.ano <> v_ano THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'o emissor inutiliza numeros do ano corrente (' || v_ano || '); este rascunho e de ' || r.ano);
  END IF;
  v_prev := fn_fiscal_inutilizacao_previa(r.company_id, r.modelo, r.serie, r.numero_inicial, r.numero_final, r.ambiente);
  IF NOT coalesce((v_prev->>'livre')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'faixa com numero ja usado ou ja enviada', 'previa', v_prev);
  END IF;

  UPDATE erp_fiscal_inutilizacao
     SET status = 'enviada', enviado_em = now(), enviado_por = COALESCE(auth.uid(), p_usuario), atualizado_em = now()
   WHERE id = p_id;

  INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES (r.company_id, p_usuario, (SELECT email FROM public.users WHERE id = p_usuario),
          'erp_fiscal_inutilizacao', p_id::text, 'inutilizacao_enviada',
          jsonb_build_object('modelo', r.modelo, 'serie', r.serie, 'ano', r.ano,
                             'numero_inicial', r.numero_inicial, 'numero_final', r.numero_final, 'ambiente', r.ambiente));

  RETURN jsonb_build_object('ok', true, 'id', p_id, 'status', 'enviada');
END;
$function$;

-- 3b) Retorno do emissor: enviada → inutilizada (com protocolo) | rejeitada | enviada + conferir no emissor ---------
-- ci-sem-guarda: fn_fiscal_inutilizacao_registrar_retorno — só service_role; a rota /api/fiscal/nfe/inutilizar confere usuário, papel de gerência e a empresa do registro antes de chamar
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_registrar_retorno(
  p_id            uuid,
  p_status        text,
  p_protocolo     text,
  p_codigo_status integer,
  p_motivo        text,
  p_resposta      jsonb,
  p_conferir      boolean,
  p_usuario       uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r erp_fiscal_inutilizacao%ROWTYPE;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('inutilizada', 'rejeitada', 'enviada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'situacao de retorno invalida');
  END IF;
  -- nunca presumir sucesso: "inutilizada" só com protocolo da SEFAZ
  IF p_status = 'inutilizada' AND nullif(btrim(coalesce(p_protocolo, '')), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'inutilizada exige protocolo da SEFAZ');
  END IF;
  SELECT * INTO r FROM erp_fiscal_inutilizacao WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'pedido de inutilizacao nao encontrado');
  END IF;
  IF r.status <> 'enviada' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so pedido enviado recebe retorno (situacao atual: ' || r.status || ')');
  END IF;

  UPDATE erp_fiscal_inutilizacao
     SET status              = p_status,
         protocolo           = nullif(btrim(coalesce(p_protocolo, '')), ''),
         codigo_status       = p_codigo_status,
         motivo_status       = left(p_motivo, 1000),
         resposta_provider   = p_resposta,
         conferir_no_emissor = (p_status = 'enviada' AND coalesce(p_conferir, true)),
         atualizado_em       = now()
   WHERE id = p_id;

  INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES (r.company_id, p_usuario, (SELECT email FROM public.users WHERE id = p_usuario),
          'erp_fiscal_inutilizacao', p_id::text, 'inutilizacao_retorno_' || p_status,
          jsonb_build_object('protocolo', p_protocolo, 'codigo_status', p_codigo_status, 'motivo', left(p_motivo, 300)));

  RETURN jsonb_build_object('ok', true, 'id', p_id, 'status', p_status);
END;
$function$;

-- 4) LISTAR (mesma assinatura da #8176) + conferir_no_emissor e atualizado_em --------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_listar(
  p_company_id uuid,
  p_modelo     smallint DEFAULT NULL,
  p_ano        smallint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  IF p_company_id IS NULL OR NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', i.id,
      'modelo', i.modelo,
      'serie', i.serie,
      'ano', i.ano,
      'numero_inicial', i.numero_inicial,
      'numero_final', i.numero_final,
      'ambiente', i.ambiente,
      'justificativa', i.justificativa,
      'status', i.status,
      'protocolo', i.protocolo,
      'codigo_status', i.codigo_status,
      'motivo_status', i.motivo_status,
      'conferir_no_emissor', i.conferir_no_emissor,
      'criado_em', i.criado_em,
      'enviado_em', i.enviado_em,
      'atualizado_em', i.atualizado_em
    ) ORDER BY i.criado_em DESC), '[]'::jsonb)
  INTO v_out
  FROM erp_fiscal_inutilizacao i
  WHERE i.company_id = p_company_id
    AND (p_modelo IS NULL OR i.modelo = p_modelo)
    AND (p_ano    IS NULL OR i.ano    = p_ano);

  RETURN jsonb_build_object('ok', true, 'itens', v_out);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_previa(uuid, smallint, integer, bigint, bigint, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_previa(uuid, smallint, integer, bigint, bigint, smallint) TO authenticated, service_role;
-- transições: só o servidor (a rota já passou pela guarda de empresa/papel)
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_marcar_enviada(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_marcar_enviada(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_registrar_retorno(uuid, text, text, integer, text, jsonb, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_registrar_retorno(uuid, text, text, integer, text, jsonb, boolean, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_listar(uuid, smallint, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_listar(uuid, smallint, smallint) TO authenticated, service_role;

-- 5) Ajuda "?" (RD-95) -------------------------------------------------------------------------------------------------
INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('fiscal.nfe.inutilizar_acao', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Inutilizar numeração',
   'Abra quando um ou mais números da série foram pulados e NUNCA viraram nota autorizada (ex.: nota recusada e o emissor passou para o número seguinte).',
   'Avisa a SEFAZ que esses números não serão usados (Ajuste SINIEF 07/2005). Sem isso o buraco na sequência pode ser cobrado numa fiscalização.',
   'Série 1, números 120 a 122, que ficaram sem nota.',
   'Inutilizar número de nota autorizada ou cancelada — não pode: a tela confere e bloqueia.',
   'fiscal', 30),
  ('fiscal.nfe.inutilizar_modelo', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Modelo',
   'Escolha NF-e (55) para nota fiscal comum ou NFC-e (65) para cupom de consumidor.',
   'Cada modelo tem a própria numeração; a inutilização vale só para o modelo escolhido.',
   'NF-e (55).',
   'Escolher o modelo errado e inutilizar a numeração do outro documento.',
   'fiscal', 31),
  ('fiscal.nfe.inutilizar_serie', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Série',
   'A série dos números pulados (de 0 a 999), a mesma que aparece nas notas daquela sequência.',
   'A SEFAZ controla a numeração por série: o pedido só vale para a série informada.',
   '1.',
   'Informar a série de outra sequência (ex.: a da NFC-e no lugar da NF-e).',
   'fiscal', 32),
  ('fiscal.nfe.inutilizar_ano', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Ano',
   'Não preenche: é sempre o ano corrente.',
   'O emissor envia o pedido de inutilização com o ano em curso. Números pulados de ano anterior precisam ser tratados com o contador.',
   '2026.',
   'Tentar inutilizar número pulado do ano passado por aqui.',
   'fiscal', 33),
  ('fiscal.nfe.inutilizar_numero_inicial', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Número inicial',
   'O primeiro número da faixa que ficou sem nota.',
   'Junto com o número final, define a faixa que será inutilizada. Para um número só, repita o mesmo valor nos dois campos.',
   '120.',
   'Começar a faixa num número que tem nota autorizada.',
   'fiscal', 34),
  ('fiscal.nfe.inutilizar_numero_final', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Número final',
   'O último número da faixa que ficou sem nota (igual ou maior que o inicial).',
   'Fecha a faixa. Todos os números entre o inicial e o final são inutilizados juntos.',
   '122.',
   'Faixa larga demais, englobando notas autorizadas — a prévia mostra quais e bloqueia.',
   'fiscal', 35),
  ('fiscal.nfe.inutilizar_ambiente', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Ambiente',
   'Produção para a numeração real da empresa; Homologação só para teste.',
   'A inutilização em produção é definitiva perante a SEFAZ. Homologação não tem efeito fiscal.',
   'Produção.',
   'Testar em produção. Se a empresa estiver configurada só para homologação, o envio em produção é recusado.',
   'fiscal', 36),
  ('fiscal.nfe.inutilizar_justificativa', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Justificativa',
   'Explique por que os números ficaram sem nota, com 15 a 255 caracteres.',
   'A SEFAZ exige o motivo no pedido de inutilização; ele fica registrado no protocolo.',
   'Números pulados por rejeição da SEFAZ na emissão; nenhuma nota foi autorizada com eles.',
   'Texto curto demais (menos de 15 caracteres) — a SEFAZ recusa.',
   'fiscal', 37),
  ('fiscal.nfe.inutilizar_previa', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Conferir faixa',
   'Toque para o sistema conferir a faixa antes de enviar.',
   'Mostra se algum número da faixa já tem nota autorizada, cancelada, denegada ou em processamento — esses não podem ser inutilizados.',
   '"Estes números nunca foram autorizados" ou a lista dos números já usados.',
   'Enviar sem conferir: o envio confere de novo e bloqueia se houver número usado.',
   'fiscal', 38),
  ('fiscal.nfe.inutilizar_enviar', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Enviar à SEFAZ',
   'Toque depois que a faixa foi conferida e a justificativa preenchida.',
   'Envia o pedido de inutilização pelo emissor e guarda o protocolo de retorno. Inutilização autorizada não se desfaz.',
   'Pedido enviado e protocolo 342260000123456 recebido.',
   'Enviar a faixa errada: confira modelo, série e números antes.',
   'fiscal', 39),
  ('fiscal.nfe.inutilizar_historico', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Pedidos de inutilização',
   'Não preenche: é a lista dos pedidos da empresa, do mais recente para o mais antigo.',
   'Mostra a situação de cada pedido (rascunho, enviado, inutilizado, rejeitado), o protocolo e o motivo devolvido.',
   'NF-e série 1, 120 a 122 — inutilizada — protocolo 342260000123456.',
   'Achar que "enviada" é concluída: só "inutilizada" com protocolo vale.',
   'fiscal', 40),
  ('fiscal.nfe.inutilizar_situacao', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Situação',
   'Não preenche: mostra em que ponto o pedido está.',
   'Rascunho = ainda não enviado; Enviada = aguardando ou a conferir no emissor; Inutilizada = SEFAZ confirmou com protocolo; Rejeitada = SEFAZ ou emissor recusou (o motivo aparece embaixo).',
   'Inutilizada.',
   'Ignorar "conferir no emissor": o emissor não confirmou e é preciso conferir antes de considerar feito.',
   'fiscal', 41),
  ('fiscal.nfe.inutilizar_conferir', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Conferir no emissor',
   'Toque quando o pedido ficou "enviada — conferir no emissor".',
   'Consulta no emissor as inutilizações da faixa e, se houver protocolo da SEFAZ, marca o pedido como inutilizado.',
   'Pedido enviado sem resposta por falta de conexão.',
   'Criar outro pedido para a mesma faixa antes de conferir — o sistema bloqueia faixa já enviada.',
   'fiscal', 42),
  ('fiscal.nfe.inutilizar_remover', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Excluir rascunho',
   'Toque para excluir um pedido que ainda não foi enviado.',
   'Remove o rascunho (fica registrado no histórico de auditoria). Pedido enviado não pode ser excluído.',
   'Rascunho criado com a série errada.',
   'Procurar excluir pedido já enviado ou inutilizado — é histórico fiscal e fica para sempre.',
   'fiscal', 43)
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem;

-- 6) Trilha RD-107: item da norma (mesmo formato das linhas existentes; idempotente) ---------------------------------
INSERT INTO public.erp_conformidade_legal
  (codigo, titulo, orgao, tipo, tema, publicado_em, vigencia, prazo_erp, fonte_url, resumo, o_que_o_erp_faz,
   verticais, modulos, prioridade, situacao)
SELECT
  'AJUSTE-SINIEF-07/2005-INUTILIZACAO',
  'Ajuste SINIEF 07/2005 — inutilização de numeração de NF-e/NFC-e (dossiê NF-e/NFC-e SC-PR)',
  'CONFAZ', 'outro', 'fiscal',
  DATE '2005-10-05', DATE '2005-10-05', DATE '2026-12-12',
  'https://www.confaz.fazenda.gov.br/legislacao/ajustes/2005',
  'Ajuste SINIEF 07/2005 (30/09/2005, DOU 05/10/2005), cláusula décima quarta: o contribuinte informa à SEFAZ, por pedido de inutilização, os números de NF-e não utilizados em caso de quebra de sequência (prazo de envio na redação vigente — conferir na fonte). Dossiê do jurídico 08/12/2026: o ERP não tinha inutilização; auditoria em produção (SC) com rejeições por IE do destinatário, DV da chave, duplicidade e município.',
  'Inutilização de faixa (modelo 55 e 65) pela tela de notas emitidas: série, faixa, ambiente e justificativa de 15 a 255 caracteres; só números nunca autorizados (conferência no banco); envio pelo emissor; protocolo, retorno completo e trilha gravados; nunca presume sucesso sem protocolo. Junto: bloqueio antes do envio (IE do contribuinte, município IBGE), rejeições por motivo e causa de 539/253.',
  ARRAY['comercio','oficina','revenda','frigorifico','agro','industria','ge'],
  ARRAY['fiscal/nfe','fiscal/nfce'],
  'critica', 'em_desenvolvimento'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_conformidade_legal
  WHERE codigo = 'AJUSTE-SINIEF-07/2005-INUTILIZACAO' AND coalesce(orgao, '') = 'CONFAZ'
);

COMMIT;
