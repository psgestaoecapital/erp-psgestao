-- fix(conciliacao · P0 duplicidade zero · follow-up): código do banco instável por conta + lote só de repetidos +
-- prévia pela regra única + totais da API.
-- Depende da #8283 (20261211132045). CEO 09/12 ("nunca mais duplicação"), Eng. Chefe 09/12.
--
-- N2  CONTA COM CÓDIGO INSTÁVEL: há bancos que renumeram o código do lançamento a cada exportação (em produção, 2
--     empresas, 646 linhas com código alfanumérico de 6 caracteres). Com a #8283, cada reimportação sobreposta dessas
--     contas viraria "possível duplicado" (códigos diferentes, conteúdo igual) — e um "É outro (manter)" distraído
--     duplicaria o lançamento. Regra: quando a conta já mostrou um código REAPROVEITADO para outra data ou valor, os
--     códigos dela deixam de identificar a transação e o conteúdo idêntico cai em duplicado exato. A marca é gravada por
--     conta (conciliacao_conta_codigo_instavel), com a data e a evidência, e a tela mostra o porquê.
--     Detecção: (1) por linha, no classificador: o código que chega já existe nessa conta com outra data/valor;
--     (2) varredura da conta uma vez por importação de arquivo (pega o histórico que já está gravado).
-- N1  LOTE SÓ DE REPETIDOS: lote sem nada a conciliar (só ignorados/agendados) não aparece mais como "conciliado"
--     (status novo 'nada_a_conciliar'); possível duplicado e divergente contam como pendência; total_valor não soma
--     ignorados nem agendados.
-- Prévia (fn_conciliacao_previa_lote) usa a regra única: simula a importação de verdade num sub-bloco e desfaz.
-- Totais do lote da API: fn_extrato_importar_sistema não soma mais por cima do recálculo do gatilho (dava o dobro).
--
-- Sem DML em dado de cliente (lotes antigos recalculam na próxima mudança). Sem DROP. Idempotente.

-- ── 1) MARCA POR CONTA ─────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.conciliacao_conta_codigo_instavel (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  conta_bancaria_id uuid REFERENCES public.erp_banco_contas(id) ON DELETE CASCADE,
  cartao_id uuid,
  detectado_em timestamptz NOT NULL DEFAULT now(),
  origem text NOT NULL DEFAULT 'importacao',
  evidencia jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_conc_conta_codigo_instavel
  ON public.conciliacao_conta_codigo_instavel (company_id,
    COALESCE(conta_bancaria_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(cartao_id, '00000000-0000-0000-0000-000000000000'::uuid));
ALTER TABLE public.conciliacao_conta_codigo_instavel ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                  AND tablename = 'conciliacao_conta_codigo_instavel' AND policyname = 'p_conc_conta_codigo_instavel_ler') THEN
    CREATE POLICY p_conc_conta_codigo_instavel_ler ON public.conciliacao_conta_codigo_instavel
      FOR SELECT TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $pol$;
REVOKE ALL ON public.conciliacao_conta_codigo_instavel FROM anon, PUBLIC;
REVOKE ALL ON public.conciliacao_conta_codigo_instavel FROM authenticated;
GRANT SELECT ON public.conciliacao_conta_codigo_instavel TO authenticated;
GRANT ALL ON public.conciliacao_conta_codigo_instavel TO service_role;
COMMENT ON TABLE public.conciliacao_conta_codigo_instavel IS
  'Conta (ou cartão) cujo banco reaproveita o código do lançamento para outra data/valor: os códigos dela não identificam a transação e a repetição é decidida pelo conteúdo. Gravada pela regra única da conciliação (P0 duplicidade zero, CEO 09/12), com a evidência.';

-- Diz se os códigos do banco desta conta são instáveis; grava a marca (com evidência) na primeira prova.
--   p_codigo informado: confere só esse código contra o que já está gravado (barato, por linha).
--   p_codigo nulo: varre a conta inteira (uma vez por importação de arquivo).
CREATE OR REPLACE FUNCTION public.fn__conciliacao_codigos_instaveis(
  p_company_id uuid, p_conta_bancaria_id uuid, p_cartao_id uuid,
  p_codigo text DEFAULT NULL, p_data date DEFAULT NULL, p_valor numeric DEFAULT NULL, p_excluir uuid DEFAULT NULL)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_d date; v_v numeric; v_cod text; v_oc jsonb;
BEGIN
  IF v_uid IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM user_companies uc WHERE uc.user_id = v_uid AND uc.company_id = p_company_id)
     AND NOT (p_company_id IN (SELECT get_user_company_ids()))
     AND NOT is_admin() THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM conciliacao_conta_codigo_instavel x
              WHERE x.company_id = p_company_id
                AND x.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
                AND x.cartao_id IS NOT DISTINCT FROM p_cartao_id) THEN
    RETURN true;
  END IF;

  IF p_codigo IS NOT NULL THEN
    SELECT cm.data_transacao, round(cm.valor, 2) INTO v_d, v_v
    FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
    WHERE cm.company_id = p_company_id
      AND cm.id_externo = p_codigo
      AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
      AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
      AND l.status <> 'cancelado'
      AND cm.status <> 'agendado'
      AND COALESCE(cm.motivo_status, '') NOT IN ('lancamento_futuro', 'liquidou_no_extrato')
      AND (cm.data_transacao <> p_data OR round(cm.valor, 2) <> round(p_valor, 2))
      AND (p_excluir IS NULL OR cm.id <> p_excluir)
    LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    v_cod := p_codigo;
    v_oc := jsonb_build_array(jsonb_build_object('data', v_d, 'valor', v_v),
                              jsonb_build_object('data', p_data, 'valor', round(p_valor, 2)));
  ELSE
    SELECT cm.id_externo,
           jsonb_path_query_array(jsonb_agg(DISTINCT jsonb_build_object('data', cm.data_transacao, 'valor', round(cm.valor, 2))), '$[0 to 1]')
      INTO v_cod, v_oc
    FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
    WHERE cm.company_id = p_company_id
      AND cm.id_externo IS NOT NULL
      AND fn__conciliacao_codigo_banco(cm.id_externo) IS NOT NULL
      AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
      AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
      AND l.status <> 'cancelado'
      AND cm.status <> 'agendado'
      AND COALESCE(cm.motivo_status, '') NOT IN ('lancamento_futuro', 'liquidou_no_extrato')
    GROUP BY cm.id_externo
    HAVING count(DISTINCT (cm.data_transacao, round(cm.valor, 2))) > 1
    LIMIT 1;
    IF v_cod IS NULL THEN RETURN false; END IF;
  END IF;

  INSERT INTO conciliacao_conta_codigo_instavel (company_id, conta_bancaria_id, cartao_id, origem, evidencia)
  VALUES (p_company_id, p_conta_bancaria_id, p_cartao_id,
          CASE WHEN p_codigo IS NULL THEN 'varredura' ELSE 'importacao' END,
          jsonb_build_object('codigo', v_cod, 'ocorrencias', v_oc))
  ON CONFLICT (company_id, (COALESCE(conta_bancaria_id, '00000000-0000-0000-0000-000000000000'::uuid)),
               (COALESCE(cartao_id, '00000000-0000-0000-0000-000000000000'::uuid))) DO NOTHING;
  RETURN true;
END; $function$;

REVOKE ALL ON FUNCTION public.fn__conciliacao_codigos_instaveis(uuid, uuid, uuid, text, date, numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__conciliacao_codigos_instaveis(uuid, uuid, uuid, text, date, numeric, uuid) TO service_role;

-- ── 2) CLASSIFICADOR: mesma assinatura da #8283; acrescenta o passo N2 (código instável → não é código) ─────────
CREATE OR REPLACE FUNCTION public.fn__conciliacao_classificar_entrada(
  p_company_id uuid,
  p_conta_bancaria_id uuid,
  p_cartao_id uuid,
  p_data date,
  p_valor numeric,
  p_natureza text,
  p_descricao text,
  p_id_externo text DEFAULT NULL,
  p_origem text DEFAULT NULL,
  p_n_no_arquivo integer DEFAULT 1,
  p_n_codigo_no_arquivo integer DEFAULT 1,
  p_fim_extrato date DEFAULT NULL,
  p_ids_desta_chamada uuid[] DEFAULT NULL,
  p_movimento_excluir uuid DEFAULT NULL,
  p_ids_no_arquivo text[] DEFAULT NULL)
 RETURNS TABLE(status_entrada text, motivo text)
 LANGUAGE plpgsql
 -- VOLATILE de propósito: precisa enxergar o que a mesma chamada acabou de gravar (linha a linha).
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_dn text := fn_normalizar_texto_alerta(btrim(COALESCE(p_descricao, '')));
  v_val numeric := round(p_valor, 2);
  v_nat text := NULLIF(btrim(COALESCE(p_natureza, '')), '');
  v_cod text := fn__conciliacao_codigo_banco(p_id_externo);
  v_ext text := NULLIF(btrim(COALESCE(p_id_externo, '')), '');
  v_pluggy boolean := COALESCE(p_origem, '') = 'api_pluggy';
  v_desta uuid[] := COALESCE(p_ids_desta_chamada, ARRAY[]::uuid[]);
  v_n int; v_n_fora int; v_n_cod_dif int;
BEGIN
  IF v_uid IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM user_companies uc WHERE uc.user_id = v_uid AND uc.company_id = p_company_id)
     AND NOT (p_company_id IN (SELECT get_user_company_ids()))
     AND NOT is_admin() THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode = '42501';
  END IF;
  IF p_company_id IS NULL OR p_data IS NULL OR p_valor IS NULL THEN
    RETURN QUERY SELECT 'pendente'::text, NULL::text; RETURN;
  END IF;

  -- N2: conta cujo banco reaproveita código para outra data/valor → o código não identifica nada nessa conta.
  IF v_cod IS NOT NULL
     AND fn__conciliacao_codigos_instaveis(p_company_id, p_conta_bancaria_id, p_cartao_id, v_cod, p_data, v_val, p_movimento_excluir) THEN
    v_cod := NULL;
  END IF;

  -- (a) DUPLICADO EXATO
  SELECT count(*),
         count(*) FILTER (WHERE NOT (cm.id = ANY (v_desta))),
         count(*) FILTER (WHERE NOT (cm.id = ANY (v_desta))
                            AND fn__conciliacao_codigo_banco(cm.id_externo) IS NOT NULL
                            AND fn__conciliacao_codigo_banco(cm.id_externo) <> v_cod)
    INTO v_n, v_n_fora, v_n_cod_dif
  FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
  WHERE cm.company_id = p_company_id
    AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
    AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
    AND l.status <> 'cancelado'
    AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
    AND NOT (cm.status = 'ignorado' AND cm.motivo_status IN ('duplicado_exato', 'duplicado_fitid'))
    AND cm.data_transacao = p_data
    AND round(cm.valor, 2) = v_val
    AND cm.descricao_normalizada = v_dn
    AND cm.natureza IS NOT DISTINCT FROM v_nat
    AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir)
    AND NOT (v_pluggy AND p_ids_no_arquivo IS NOT NULL AND l.origem = 'api_pluggy'
             AND NULLIF(cm.id_externo, '') IS NOT NULL AND NOT (cm.id_externo = ANY (p_ids_no_arquivo)));
  IF v_n >= GREATEST(COALESCE(p_n_no_arquivo, 1), 1) THEN
    IF v_cod IS NOT NULL AND v_n_fora > 0 AND v_n_cod_dif = v_n_fora THEN
      RETURN QUERY SELECT 'possivel_duplicado'::text, 'codigo_banco_diferente'::text; RETURN;
    END IF;
    RETURN QUERY SELECT 'duplicado'::text, 'duplicado_exato'::text; RETURN;
  END IF;

  -- (b) CÓDIGO DO BANCO repetido (mesma conta+data+valor+natureza), descrição livre
  IF v_cod IS NOT NULL THEN
    SELECT count(*) INTO v_n
    FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
    WHERE cm.company_id = p_company_id
      AND cm.id_externo = v_cod
      AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
      AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
      AND l.status <> 'cancelado'
      AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
      AND NOT (cm.status = 'ignorado' AND cm.motivo_status IN ('duplicado_exato', 'duplicado_fitid'))
      AND cm.data_transacao = p_data
      AND round(cm.valor, 2) = v_val
      AND cm.natureza IS NOT DISTINCT FROM v_nat
      AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir);
    IF v_n >= GREATEST(COALESCE(p_n_codigo_no_arquivo, 1), 1) THEN
      RETURN QUERY SELECT 'duplicado'::text, 'duplicado_fitid'::text; RETURN;
    END IF;
  END IF;

  -- (c) AGENDADO
  IF p_data > CURRENT_DATE OR (p_fim_extrato IS NOT NULL AND p_data > p_fim_extrato) THEN
    RETURN QUERY SELECT 'agendado'::text, 'lancamento_futuro'::text; RETURN;
  END IF;

  -- (d) POSSÍVEL DUPLICADO: mesma conta+data+valor+natureza, descrição diferente, fora desta chamada
  SELECT count(*) INTO v_n
  FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
  WHERE cm.company_id = p_company_id
    AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
    AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
    AND l.status <> 'cancelado'
    AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
    AND cm.data_transacao = p_data
    AND round(cm.valor, 2) = v_val
    AND cm.natureza IS NOT DISTINCT FROM v_nat
    AND cm.descricao_normalizada <> v_dn
    AND NOT (cm.id = ANY (v_desta))
    AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir)
    AND NOT (v_pluggy AND l.origem = 'api_pluggy' AND NULLIF(cm.id_externo, '') IS NOT NULL
             AND cm.id_externo IS DISTINCT FROM v_ext);
  IF v_n > 0 THEN
    RETURN QUERY SELECT 'possivel_duplicado'::text, 'descricao_divergente'::text; RETURN;
  END IF;

  -- (e) POSSÍVEL DUPLICADO: mesma descrição/data/valor, entrada × saída trocada, fora desta chamada
  SELECT count(*) INTO v_n
  FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
  WHERE cm.company_id = p_company_id
    AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
    AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
    AND l.status <> 'cancelado'
    AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
    AND cm.data_transacao = p_data
    AND round(cm.valor, 2) = v_val
    AND cm.descricao_normalizada = v_dn
    AND cm.natureza IS DISTINCT FROM v_nat
    AND NOT (cm.id = ANY (v_desta))
    AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir);
  IF v_n > 0 THEN
    RETURN QUERY SELECT 'possivel_duplicado'::text, 'natureza_divergente'::text; RETURN;
  END IF;

  RETURN QUERY SELECT 'pendente'::text, NULL::text;
END; $function$;

REVOKE ALL ON FUNCTION public.fn__conciliacao_classificar_entrada(uuid, uuid, uuid, date, numeric, text, text, text, text, integer, integer, date, uuid[], uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__conciliacao_classificar_entrada(uuid, uuid, uuid, date, numeric, text, text, text, text, integer, integer, date, uuid[], uuid, text[]) TO service_role;

-- ── 3) PORTA 1 · ARQUIVO: igual à #8283 + varredura da conta (N2) antes do laço ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_conciliacao_criar_lote(p_company_id uuid, p_tipo text, p_origem text, p_nome text, p_arquivo_nome text, p_arquivo_hash text, p_storage_path text, p_movimentos jsonb, p_periodo_inicio date DEFAULT NULL::date, p_periodo_fim date DEFAULT NULL::date, p_conta_bancaria_id uuid DEFAULT NULL::uuid, p_cartao_id uuid DEFAULT NULL::uuid, p_operadora text DEFAULT NULL::text, p_saldo_fechamento numeric DEFAULT NULL::numeric, p_saldo_data timestamptz DEFAULT NULL::timestamptz, p_saldo_bruto jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lote_id uuid; v_user_id uuid := auth.uid();
  v_recebidos int := 0; v_novos int := 0; v_ignorados int := 0;
  v_possiveis int := 0; v_agendados int := 0; v_agendados_liquidados int := 0;
  v_dup_codigo int := 0;
  v_total_valor numeric := 0;
  v_existing_lote_id uuid; v_movimento jsonb;
  v_min_data date; v_max_data date; v_tipo_norm text;
  v_fitid text; v_data date; v_valor numeric; v_desc text; v_desc_norm text; v_nat text;
  v_n_arq int; v_n_cod int; v_mult jsonb; v_mult_cod jsonb; v_cod text;
  v_ids uuid[] := ARRAY[]::uuid[]; v_novo_id uuid;
  v_fim date; v_status text; v_motivo text;
  v_saldo_res jsonb := NULL;
BEGIN
  IF p_company_id IS NULL THEN RAISE EXCEPTION 'company_id obrigatorio'; END IF;
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Usuario nao autenticado'; END IF;

  v_tipo_norm := CASE lower(COALESCE(p_tipo,''))
    WHEN 'bancario' THEN 'bancario' WHEN 'extrato_bancario' THEN 'bancario'
    WHEN 'cartao_despesa' THEN 'cartao_despesa' WHEN 'fatura_cartao' THEN 'cartao_despesa'
    WHEN 'cartao_venda' THEN 'cartao_venda' WHEN 'outro' THEN 'outro' ELSE NULL END;
  IF v_tipo_norm IS NULL THEN RAISE EXCEPTION 'tipo invalido: %', p_tipo; END IF;

  IF p_movimentos IS NULL OR jsonb_array_length(p_movimentos) = 0 THEN
    RAISE EXCEPTION 'movimentos vazios - parse OFX falhou'; END IF;

  IF NOT EXISTS(SELECT 1 FROM user_companies WHERE user_id = v_user_id AND company_id = p_company_id)
     AND NOT is_admin() THEN RAISE EXCEPTION 'Sem permissao para essa empresa'; END IF;

  -- Serializa imports da mesma empresa+conta/cartao (mesma chave da API, da Pluggy e do gatilho).
  PERFORM pg_advisory_xact_lock(hashtextextended('conc:' || p_company_id::text || ':' || COALESCE(p_conta_bancaria_id::text,'') || ':' || COALESCE(p_cartao_id::text,''), 0));

  IF p_arquivo_hash IS NOT NULL THEN
    SELECT id INTO v_existing_lote_id FROM conciliacao_lote
    WHERE company_id = p_company_id AND arquivo_hash = p_arquivo_hash AND status <> 'cancelado' LIMIT 1;
    IF v_existing_lote_id IS NOT NULL THEN
      RETURN jsonb_build_object('sucesso', false, 'erro', 'arquivo_duplicado',
        'mensagem', 'Esse arquivo já foi importado antes.', 'lote_existente_id', v_existing_lote_id);
    END IF;
  END IF;

  -- N2: a conta já mostrou código reaproveitado (histórico gravado)? Marca uma vez, antes de classificar.
  PERFORM fn__conciliacao_codigos_instaveis(p_company_id, p_conta_bancaria_id, p_cartao_id);

  IF p_periodo_inicio IS NULL OR p_periodo_fim IS NULL THEN
    SELECT MIN((m->>'data_transacao')::date), MAX((m->>'data_transacao')::date)
    INTO v_min_data, v_max_data FROM jsonb_array_elements(p_movimentos) m;
  END IF;
  v_fim := COALESCE(p_periodo_fim, v_max_data);  -- fim do extrato: define o que e "agendado"

  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_mult
  FROM (
    SELECT COALESCE(((m->>'data_transacao')::date)::text, '∅') || '|' || COALESCE(round((m->>'valor')::numeric, 2)::text, '∅')
           || '|' || COALESCE(fn_normalizar_texto_alerta(btrim(m->>'descricao')), '∅')
           || '|' || COALESCE(COALESCE(NULLIF(m->>'natureza',''), fn_normalizar_natureza_ofx(btrim(m->>'descricao'))), '∅') AS k,
           count(*)::int AS n
    FROM jsonb_array_elements(p_movimentos) m
    GROUP BY 1
  ) x;
  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_mult_cod
  FROM (
    SELECT fn__conciliacao_codigo_banco(m->>'id_externo') || '|' || COALESCE(((m->>'data_transacao')::date)::text, '∅')
           || '|' || COALESCE(round((m->>'valor')::numeric, 2)::text, '∅')
           || '|' || COALESCE(COALESCE(NULLIF(m->>'natureza',''), fn_normalizar_natureza_ofx(btrim(m->>'descricao'))), '∅') AS k,
           count(*)::int AS n
    FROM jsonb_array_elements(p_movimentos) m
    WHERE fn__conciliacao_codigo_banco(m->>'id_externo') IS NOT NULL
    GROUP BY 1
  ) x;

  PERFORM set_config('ps.conciliacao_classificado', 'on', true);

  FOR v_movimento IN SELECT * FROM jsonb_array_elements(p_movimentos)
  LOOP
    v_recebidos := v_recebidos + 1;
    v_fitid := NULLIF(btrim(v_movimento->>'id_externo'), '');
    v_data  := (v_movimento->>'data_transacao')::date;
    v_valor := (v_movimento->>'valor')::numeric;
    v_desc  := btrim(v_movimento->>'descricao');
    v_desc_norm := fn_normalizar_texto_alerta(v_desc);
    v_nat   := COALESCE(NULLIF(v_movimento->>'natureza',''), fn_normalizar_natureza_ofx(v_desc));
    v_cod   := fn__conciliacao_codigo_banco(v_fitid);

    v_n_arq := (v_mult->>(COALESCE(v_data::text, '∅') || '|' || COALESCE(round(v_valor, 2)::text, '∅')
                          || '|' || COALESCE(v_desc_norm, '∅') || '|' || COALESCE(v_nat, '∅')))::int;
    v_n_cod := CASE WHEN v_cod IS NULL THEN 1 ELSE
               (v_mult_cod->>(v_cod || '|' || COALESCE(v_data::text, '∅') || '|' || COALESCE(round(v_valor, 2)::text, '∅')
                              || '|' || COALESCE(v_nat, '∅')))::int END;

    SELECT c.status_entrada, c.motivo INTO v_status, v_motivo
      FROM fn__conciliacao_classificar_entrada(
        p_company_id, p_conta_bancaria_id, p_cartao_id, v_data, v_valor, v_nat, v_desc, v_fitid,
        p_origem, COALESCE(v_n_arq, 1), COALESCE(v_n_cod, 1), v_fim, v_ids, NULL, NULL) c;

    IF v_lote_id IS NULL THEN
      INSERT INTO conciliacao_lote (company_id, tipo, origem, nome, arquivo_nome, arquivo_hash,
        importado_por, periodo_inicio, periodo_fim, conta_bancaria_id, cartao_id, operadora, status)
      VALUES (p_company_id, v_tipo_norm, p_origem, p_nome, p_arquivo_nome, p_arquivo_hash,
        v_user_id, COALESCE(p_periodo_inicio, v_min_data), COALESCE(p_periodo_fim, v_max_data),
        p_conta_bancaria_id, p_cartao_id, p_operadora, 'em_andamento')
      RETURNING id INTO v_lote_id;
    END IF;

    INSERT INTO conciliacao_movimento (lote_id, company_id, data_transacao, valor, descricao,
      natureza, id_externo, documento, parcela, adq_bandeira, adq_modalidade, status,
      motivo_status)
    VALUES (v_lote_id, p_company_id, v_data, v_valor, v_desc,
      v_nat, v_fitid,
      v_movimento->>'documento', v_movimento->>'parcela',
      v_movimento->>'adq_bandeira', v_movimento->>'adq_modalidade',
      CASE WHEN v_status = 'duplicado' THEN 'ignorado' ELSE v_status END,
      v_motivo)
    RETURNING id INTO v_novo_id;
    v_ids := v_ids || v_novo_id;

    IF v_status = 'duplicado' AND v_motivo = 'duplicado_exato' THEN
      v_ignorados := v_ignorados + 1; CONTINUE;
    ELSIF v_status = 'duplicado' THEN
      v_dup_codigo := v_dup_codigo + 1; CONTINUE;
    ELSIF v_status = 'agendado' THEN
      v_agendados := v_agendados + 1;
    ELSIF v_status = 'possivel_duplicado' THEN
      v_possiveis := v_possiveis + 1;
    ELSE
      v_novos := v_novos + 1;
      v_total_valor := v_total_valor + v_valor;
    END IF;

    -- (fix 3) AGENDADO QUE LIQUIDOU: o movimento real entrou; fecha o 'agendado' correspondente.
    IF v_status <> 'agendado' THEN
      v_agendados_liquidados := v_agendados_liquidados
        + fn__conciliacao_fechar_agendado(p_company_id, p_conta_bancaria_id, p_cartao_id, v_data, v_valor, v_desc, v_fitid);
    END IF;
  END LOOP;

  PERFORM set_config('ps.conciliacao_classificado', 'off', true);

  -- Saldo de fechamento (RD-65/RD-67): ponto unico de escrita, mesma transacao.
  IF p_saldo_fechamento IS NOT NULL AND p_saldo_data IS NOT NULL AND p_conta_bancaria_id IS NOT NULL THEN
    v_saldo_res := fn_banco_saldo_registrar(
      p_conta_bancaria_id, p_saldo_fechamento,
      COALESCE(NULLIF(p_saldo_bruto->>'origem',''), 'ofx'),
      jsonb_build_object('balamt_bruto', p_saldo_bruto->>'balamt_bruto',
                         'dtasof_bruto', p_saldo_bruto->>'dtasof_bruto',
                         'descricao_linha', p_saldo_bruto->>'descricao_linha',
                         'arquivo_nome', p_arquivo_nome),
      p_saldo_data);
  END IF;

  UPDATE conciliacao_lote SET total_movimentos = v_novos + v_possiveis,
    total_valor = v_total_valor, total_pendentes = v_novos, total_ignorados = v_ignorados + v_dup_codigo
   WHERE id = v_lote_id;

  RETURN jsonb_build_object('sucesso', true, 'lote_id', v_lote_id, 'tipo', v_tipo_norm,
    'total_recebidos', v_recebidos, 'importados_novos', v_novos, 'ignorados_duplicados', v_ignorados,
    'possiveis_duplicados', v_possiveis, 'agendados', v_agendados,
    'agendados_liquidados', v_agendados_liquidados,
    'duplicados_codigo_banco', v_dup_codigo,
    'total_valor', v_total_valor,
    'periodo_inicio', COALESCE(p_periodo_inicio, v_min_data), 'periodo_fim', COALESCE(p_periodo_fim, v_max_data),
    'saldo', v_saldo_res,
    'mensagem', CASE WHEN v_novos = 0 AND v_possiveis = 0 AND v_agendados = 0 THEN
        format('Nenhum lançamento novo. Os %s já existiam no sistema — ficaram em Ignorados, sem duplicar.', v_recebidos)
      ELSE trim(both ' ·' from concat_ws(' · ',
        CASE WHEN v_novos > 0 THEN format('%s novos importados', v_novos) ELSE NULL END,
        CASE WHEN v_ignorados > 0 THEN format('%s já existiam (em Ignorados)', v_ignorados) ELSE NULL END,
        CASE WHEN v_dup_codigo > 0 THEN format('%s repetidos pelo código do banco (em Ignorados)', v_dup_codigo) ELSE NULL END,
        CASE WHEN v_possiveis > 0 THEN format('%s parecem repetidos — confira', v_possiveis) ELSE NULL END,
        CASE WHEN v_agendados > 0 THEN format('%s agendados (entram quando liquidarem)', v_agendados) ELSE NULL END)) END);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('sucesso', false, 'erro', SQLERRM, 'detalhe', SQLSTATE);
END; $function$;

REVOKE ALL ON FUNCTION public.fn_conciliacao_criar_lote(uuid, text, text, text, text, text, text, jsonb, date, date, uuid, uuid, text, numeric, timestamptz, jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_criar_lote(uuid, text, text, text, text, text, text, jsonb, date, date, uuid, uuid, text, numeric, timestamptz, jsonb) TO authenticated, service_role;

-- ── 4) PORTA 2 · API: igual à #8283, sem somar totais por cima do recálculo do gatilho (dava o dobro) ────────────
CREATE OR REPLACE FUNCTION public.fn_extrato_importar_sistema(p_company_id uuid, p_conta_bancaria_id uuid, p_provider text, p_movimentos jsonb, p_periodo_inicio date, p_periodo_fim date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lote_id uuid; v_mov jsonb; v_id_ext text; v_valor numeric; v_data date; v_desc text; v_dnorm text; v_nat text;
  v_inseridos integer := 0; v_ignorados integer := 0; v_avisos integer := 0; v_erros integer := 0;
  v_agendados integer := 0; v_dup_codigo integer := 0; v_liquidados integer := 0;
  v_primeiro_erro text := NULL; v_n_arq int; v_n_cod int; v_cod text;
  v_mult jsonb; v_mult_cod jsonb; v_futuro boolean;
  v_ids uuid[] := ARRAY[]::uuid[]; v_novo_id uuid;
  v_status text; v_motivo text;
  v_origem text := 'api_' || COALESCE(p_provider, 'desconhecido');
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'company_id_ausente');
  END IF;
  IF NOT (v_interno OR auth.role()='service_role' OR p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode='42501';
  END IF;
  IF p_movimentos IS NULL OR jsonb_typeof(p_movimentos) <> 'array' THEN
    p_movimentos := '[]'::jsonb;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('conc:' || p_company_id::text || ':' || COALESCE(p_conta_bancaria_id::text,'') || ':', 0));

  SELECT id INTO v_lote_id
  FROM conciliacao_lote
  WHERE company_id = p_company_id
    AND tipo = 'bancario'
    AND origem = 'api_' || COALESCE(p_provider, 'desconhecido')
    AND conta_bancaria_id = p_conta_bancaria_id
    AND status = 'em_andamento'
    AND periodo_inicio = p_periodo_inicio
    AND periodo_fim = p_periodo_fim
  ORDER BY created_at DESC LIMIT 1;

  IF v_lote_id IS NULL THEN
    INSERT INTO conciliacao_lote
      (company_id, tipo, origem, nome, periodo_inicio, periodo_fim,
       conta_bancaria_id, total_movimentos, total_valor, total_pendentes,
       status, importado_por)
    VALUES
      (p_company_id, 'bancario', 'api_' || p_provider,
       format('%s · Extrato %s–%s', UPPER(p_provider),
              to_char(p_periodo_inicio, 'DD/MM'),
              to_char(p_periodo_fim, 'DD/MM')),
       p_periodo_inicio, p_periodo_fim,
       p_conta_bancaria_id, 0, 0, 0, 'em_andamento', NULL)
    RETURNING id INTO v_lote_id;
  END IF;

  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_mult
  FROM (
    SELECT COALESCE(d::text, '∅') || '|' || COALESCE(v::text, '∅') || '|' || COALESCE(dn, '∅') || '|' || COALESCE(nat, '∅') AS k,
           count(*)::int AS n
    FROM (
      SELECT CASE WHEN (m->>'data_transacao') ~ '^\d{4}-\d{2}-\d{2}' THEN (m->>'data_transacao')::date END AS d,
             round(COALESCE((m->>'valor')::numeric, 0), 2) AS v,
             CASE lower(COALESCE(m->>'natureza','')) WHEN 'debito' THEN 'debito' ELSE 'credito' END AS nat,
             fn_normalizar_texto_alerta(btrim(COALESCE(m->>'descricao',''))) AS dn
      FROM jsonb_array_elements(p_movimentos) m
    ) x
    WHERE d IS NOT NULL
    GROUP BY 1
  ) y;
  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_mult_cod
  FROM (
    SELECT cod || '|' || COALESCE(d::text, '∅') || '|' || COALESCE(v::text, '∅') || '|' || COALESCE(nat, '∅') AS k,
           count(*)::int AS n
    FROM (
      SELECT fn__conciliacao_codigo_banco(m->>'id_externo') AS cod,
             CASE WHEN (m->>'data_transacao') ~ '^\d{4}-\d{2}-\d{2}' THEN (m->>'data_transacao')::date END AS d,
             round(COALESCE((m->>'valor')::numeric, 0), 2) AS v,
             CASE lower(COALESCE(m->>'natureza','')) WHEN 'debito' THEN 'debito' ELSE 'credito' END AS nat
      FROM jsonb_array_elements(p_movimentos) m
    ) x
    WHERE d IS NOT NULL AND cod IS NOT NULL
    GROUP BY 1
  ) y;

  PERFORM set_config('ps.conciliacao_classificado', 'on', true);

  FOR v_mov IN SELECT * FROM jsonb_array_elements(p_movimentos)
  LOOP
    v_id_ext := NULLIF(v_mov->>'id_externo', '');
    v_valor  := COALESCE((v_mov->>'valor')::numeric, 0);
    v_desc   := COALESCE(v_mov->>'descricao', '');
    v_dnorm  := fn_normalizar_texto_alerta(btrim(v_desc));
    v_nat    := CASE lower(COALESCE(v_mov->>'natureza','')) WHEN 'debito' THEN 'debito' ELSE 'credito' END;
    BEGIN
      v_data := (v_mov->>'data_transacao')::date;
    EXCEPTION WHEN OTHERS THEN
      v_erros := v_erros + 1;
      IF v_primeiro_erro IS NULL THEN v_primeiro_erro := 'data_transacao inválida'; END IF;
      CONTINUE;
    END;
    v_futuro := v_data > CURRENT_DATE OR (p_periodo_fim IS NOT NULL AND v_data > p_periodo_fim);

    IF v_id_ext IS NOT NULL AND EXISTS(
         SELECT 1 FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
         WHERE cm.company_id = p_company_id AND cm.id_externo = v_id_ext
           AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
           AND l.origem LIKE 'api\_%' AND l.status <> 'cancelado'
           AND (cm.status <> 'agendado' OR v_futuro)) THEN
      v_ignorados := v_ignorados + 1;
      CONTINUE;
    END IF;

    v_cod := fn__conciliacao_codigo_banco(v_id_ext);
    v_n_arq := (v_mult->>(COALESCE(v_data::text, '∅') || '|' || COALESCE(round(v_valor, 2)::text, '∅')
                          || '|' || COALESCE(v_dnorm, '∅') || '|' || COALESCE(v_nat, '∅')))::int;
    v_n_cod := CASE WHEN v_cod IS NULL THEN 1 ELSE
               (v_mult_cod->>(v_cod || '|' || COALESCE(v_data::text, '∅') || '|' || COALESCE(round(v_valor, 2)::text, '∅')
                              || '|' || COALESCE(v_nat, '∅')))::int END;

    SELECT c.status_entrada, c.motivo INTO v_status, v_motivo
      FROM fn__conciliacao_classificar_entrada(
        p_company_id, p_conta_bancaria_id, NULL, v_data, v_valor, v_nat, v_desc, v_id_ext,
        v_origem, COALESCE(v_n_arq, 1), COALESCE(v_n_cod, 1), p_periodo_fim, v_ids, NULL, NULL) c;

    IF v_status = 'duplicado' AND v_motivo = 'duplicado_exato' THEN
      v_ignorados := v_ignorados + 1;
      CONTINUE;
    END IF;

    BEGIN
      INSERT INTO conciliacao_movimento
        (lote_id, company_id, data_transacao, valor, descricao,
         natureza, id_externo, documento, status, motivo_status)
      VALUES
        (v_lote_id, p_company_id, v_data, v_valor, v_desc,
         v_nat, v_id_ext, NULLIF(v_mov->>'documento', ''),
         CASE WHEN v_status = 'duplicado' THEN 'ignorado' ELSE v_status END, v_motivo)
      RETURNING id INTO v_novo_id;
      v_ids := v_ids || v_novo_id;
      IF v_status = 'duplicado' THEN
        v_dup_codigo := v_dup_codigo + 1;
      ELSIF v_status = 'agendado' THEN
        v_agendados := v_agendados + 1;
      ELSIF v_status = 'possivel_duplicado' THEN
        v_avisos := v_avisos + 1;
      ELSE
        v_inseridos := v_inseridos + 1;
      END IF;
      IF v_status IN ('pendente', 'possivel_duplicado') THEN
        v_liquidados := v_liquidados
          + fn__conciliacao_fechar_agendado(p_company_id, p_conta_bancaria_id, NULL, v_data, v_valor, v_desc, v_id_ext);
      END IF;
    EXCEPTION
      WHEN OTHERS THEN
        v_erros := v_erros + 1;
        IF v_primeiro_erro IS NULL THEN v_primeiro_erro := SQLERRM; END IF;
    END;
  END LOOP;

  PERFORM set_config('ps.conciliacao_classificado', 'off', true);

  -- Totais: o gatilho trg_lote_recalc_after já recalcula a cada linha gravada; aqui só a hora.
  UPDATE conciliacao_lote SET updated_at = now() WHERE id = v_lote_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'lote_id', v_lote_id,
    'inseridos', v_inseridos,
    'ignorados_duplicados', v_ignorados,
    'possiveis_duplicados', v_avisos,
    'agendados', v_agendados,
    'agendados_liquidados', v_liquidados,
    'duplicados_codigo_banco', v_dup_codigo,
    'erros', v_erros,
    'primeiro_erro', v_primeiro_erro
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_extrato_importar_sistema(uuid, uuid, text, jsonb, date, date) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_extrato_importar_sistema(uuid, uuid, text, jsonb, date, date) TO authenticated, service_role;

-- ── 5) N1 · LOTE: status 'nada_a_conciliar' e total_valor sem ignorados/agendados ─────────────────────────────────
ALTER TABLE public.conciliacao_lote DROP CONSTRAINT IF EXISTS cl_status_check;
ALTER TABLE public.conciliacao_lote ADD CONSTRAINT cl_status_check
  CHECK (status = ANY (ARRAY['aberto','em_andamento','conciliado','arquivado','nada_a_conciliar']));

CREATE OR REPLACE FUNCTION public.fn_conciliacao_lote_recalc()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_lote_id uuid := COALESCE(NEW.lote_id, OLD.lote_id);
  v_total int; v_conc int; v_pend int; v_trab int; v_ign int; v_valor numeric; v_st_atual text;
BEGIN
  SELECT count(*),
         count(*) FILTER (WHERE status = 'conciliado'),
         count(*) FILTER (WHERE status = 'pendente'),
         count(*) FILTER (WHERE status IN ('pendente', 'possivel_duplicado', 'divergente')),
         count(*) FILTER (WHERE status = 'ignorado'),
         COALESCE(sum(valor) FILTER (WHERE status NOT IN ('ignorado', 'agendado')), 0)
    INTO v_total, v_conc, v_pend, v_trab, v_ign, v_valor
  FROM conciliacao_movimento WHERE lote_id = v_lote_id;

  SELECT status INTO v_st_atual FROM conciliacao_lote WHERE id = v_lote_id;

  UPDATE conciliacao_lote
  SET total_movimentos  = v_total,
      total_valor       = v_valor,
      total_conciliados = v_conc,
      total_pendentes   = v_pend,
      total_ignorados   = v_ign,
      -- Situação: conciliado só com algo conciliado e nada por decidir; só ignorados/agendados = nada a conciliar
      -- (não é "conciliado"); possível duplicado e divergente contam como pendência. 'arquivado' é decisão da pessoa.
      status = CASE
        WHEN v_st_atual = 'arquivado' THEN 'arquivado'
        WHEN v_total > 0 AND v_trab = 0 AND v_conc > 0 THEN 'conciliado'
        WHEN v_total > 0 AND v_trab = 0 AND v_conc = 0 THEN 'nada_a_conciliar'
        WHEN v_conc > 0 THEN 'em_andamento'
        ELSE 'aberto'
      END,
      fechado_em = CASE WHEN v_total > 0 AND v_trab = 0 AND v_conc > 0 THEN now() ELSE NULL END,
      updated_at = now()
  WHERE id = v_lote_id;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- ── 6) PRÉVIA pela regra única: simula a importação de verdade num sub-bloco e desfaz ───────────────────────────
CREATE OR REPLACE FUNCTION public.fn_conciliacao_previa_lote(
  p_company_id uuid, p_movimentos jsonb,
  p_conta_bancaria_id uuid DEFAULT NULL, p_cartao_id uuid DEFAULT NULL,
  p_arquivo_hash text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  v_min date; v_max date; v_sobrepoe boolean := false; v_lote_id uuid; v_lote_em date; v_arq_dup boolean := false;
  v_sim jsonb;
BEGIN
  IF p_company_id IS NULL OR p_movimentos IS NULL OR jsonb_array_length(p_movimentos)=0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_invalidos'); END IF;
  IF NOT (p_company_id IN (SELECT public.get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  SELECT min((m->>'data_transacao')::date), max((m->>'data_transacao')::date)
    INTO v_min, v_max FROM jsonb_array_elements(p_movimentos) m;

  IF p_arquivo_hash IS NOT NULL THEN
    SELECT true INTO v_arq_dup FROM conciliacao_lote
     WHERE company_id=p_company_id AND arquivo_hash=p_arquivo_hash AND status<>'cancelado' LIMIT 1;
  END IF;

  -- periodo repetido: algum lote da mesma conta/cartao cujo intervalo cruza [v_min,v_max]
  SELECT id, created_at::date INTO v_lote_id, v_lote_em FROM conciliacao_lote
   WHERE company_id=p_company_id
     AND conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
     AND cartao_id IS NOT DISTINCT FROM p_cartao_id
     AND status<>'cancelado'
     AND periodo_inicio IS NOT NULL AND periodo_fim IS NOT NULL
     AND periodo_inicio <= v_max AND periodo_fim >= v_min
   ORDER BY created_at LIMIT 1;
  v_sobrepoe := v_lote_id IS NOT NULL;

  -- Regra única: roda a importação de verdade (mesma classificação, linha a linha) e desfaz tudo.
  BEGIN
    v_sim := fn_conciliacao_criar_lote(p_company_id,
      CASE WHEN p_cartao_id IS NULL THEN 'bancario' ELSE 'cartao_despesa' END, 'ofx', 'prévia', NULL, NULL, NULL,
      p_movimentos, NULL, NULL, p_conta_bancaria_id, p_cartao_id);
    RAISE EXCEPTION 'previa_desfazer' USING ERRCODE = 'PS001';
  EXCEPTION WHEN SQLSTATE 'PS001' THEN
    NULL;  -- nada da simulação fica gravado
  END;

  IF COALESCE((v_sim->>'sucesso')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'erro', COALESCE(v_sim->>'erro', 'previa_falhou'));
  END IF;

  RETURN jsonb_build_object('ok', true,
    'periodo_inicio', v_min, 'periodo_fim', v_max,
    'arquivo_ja_importado', COALESCE(v_arq_dup,false),
    'sobrepoe_periodo', v_sobrepoe, 'lote_sobreposto_id', v_lote_id, 'lote_sobreposto_em', v_lote_em,
    'novos', COALESCE((v_sim->>'importados_novos')::int, 0),
    'ja_existiam', COALESCE((v_sim->>'ignorados_duplicados')::int, 0) + COALESCE((v_sim->>'duplicados_codigo_banco')::int, 0),
    'possiveis_duplicados', COALESCE((v_sim->>'possiveis_duplicados')::int, 0),
    'agendados', COALESCE((v_sim->>'agendados')::int, 0));
END; $function$;

REVOKE ALL ON FUNCTION public.fn_conciliacao_previa_lote(uuid,jsonb,uuid,uuid,text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_previa_lote(uuid,jsonb,uuid,uuid,text) TO authenticated;

-- ── 7) AJUDA "?" (RD-95) ──────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('conciliacao.conta_codigo_instavel','/dashboard/financeiro/conciliacao','Lançamentos','Códigos do banco desta conta não são fixos',
  'Nada — é só um aviso de como comparamos esta conta.',
  'O banco desta conta reaproveita o código do lançamento: o mesmo código já veio para outro dia ou outro valor. Por isso, nesta conta, o código não serve para dizer se um lançamento é repetido. Comparamos pelo conteúdo (data, valor, entrada/saída e descrição): o que for igual ao que já existe vai para Ignorados, sem pedir sua decisão.',
  'O código Q00001 veio para a tarifa de 01/02 num extrato e para um PIX de 08/02 no extrato seguinte.',
  'Achar que o sistema “perdeu” o código: ele só deixou de confiar nele nesta conta.','todas',20,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, status = EXCLUDED.status;
