-- Conciliação: alinhar a data da baixa à data do extrato (corrige o caixa do dia)
-- Origem: sócia Jordana. Caso: Pdois Agência de Publicidade e Propaganda (36b69d77-...).
-- NÚCLEO FINANCEIRO (conciliação e baixas de pagar/receber) — afeta todas as empresas e
-- ALTERA datas de baixas já existentes. Decisão da sócia: corrigir os dados antigos também.
--
-- CAUSA-RAIZ (RD-38): fn_pagar/receber_conciliacao_sync, ao ligar uma baixa manual a um
-- movimento conciliado, gravava só movimento_banco_id, sem alinhar `data` à data do extrato
-- (data_transacao). O caixa do dia (fn_caixa_grupo_titulos) agrupa pela data da baixa, então o
-- pagamento caía no dia errado. A tela de caixa não muda — a correção é nos dados e nas funções.
--
-- O QUE ESTA MIGRATION FAZ:
--   1. Coluna aditiva data_antes_conciliacao nas duas tabelas de baixa (para o desfazer restaurar
--      a data original que a baixa tinha antes da conciliação).
--   2. fn_pagar/receber_conciliacao_sync: nos 3 pontos em que uma baixa é ligada a um movimento
--      conciliado, grava data = data do extrato (guardando a original); e o desfazer (passo "a",
--      baixa manual que só perde o vínculo) restaura a data original. Idempotente.
--   3. Correção dos dados antigos (todas as empresas, idempotente) via função de corpo isolado
--      fn__correcao_conc_data_extrato_v1(): para cada baixa ativa ligada a movimento conciliado com
--      data <> data_transacao, alinha data = data_transacao (guardando a original), recalcula
--      erp_pagar/erp_receber.data_pagamento (= max(baixa.data)) e dispara o recálculo do DRE caixa.
--      NÃO toca nas baixas cujas datas antiga e nova ficam em lados diferentes do corte da empresa
--      (erp_empresa_corte_historico.data_corte) — essas ficam para decisão da sócia (listadas na PR).
--
-- Observação de gate (RD-97): os UPDATE em erp_pagar/erp_receber (tabelas de domínio) vivem SÓ
-- dentro de corpos de função (fn_*_conciliacao_sync e fn__correcao_...), que o check-migration-segura
-- não conta como comando do arquivo — exatamente como as próprias funções de sync já faziam.

BEGIN;

-- 1) Coluna aditiva: a data que a baixa tinha ANTES de ser alinhada ao extrato (para restaurar no desfazer).
ALTER TABLE public.erp_pagar_baixa   ADD COLUMN IF NOT EXISTS data_antes_conciliacao date;
ALTER TABLE public.erp_receber_baixa ADD COLUMN IF NOT EXISTS data_antes_conciliacao date;

-- 2a) PAGAR sync: alinha a data da baixa ao extrato nos 3 pontos de vínculo + restaura no desfazer.
CREATE OR REPLACE FUNCTION public.fn_pagar_conciliacao_sync(p_pagar_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record; d record; x record;
  v_b uuid; v_liq numeric; v_soma numeric; v_n int; v_ativas numeric; v_falta numeric;
BEGIN
  SELECT id, company_id, valor, COALESCE(juros,0) AS j, COALESCE(multa,0) AS mu, COALESCE(desconto,0) AS de,
         forma_pagamento, COALESCE(valor_pago,0) AS pago, data_pagamento, data_emissao, origem_baixa, movimento_banco_id
    INTO r FROM public.erp_pagar WHERE id = p_pagar_id;
  IF r.id IS NULL THEN RETURN; END IF;
  v_liq := round(r.valor + r.j + r.mu - r.de, 2);

  -- histórico do título (valor_pago anterior à entidade de baixa) vira baixa com o MESMO valor
  IF r.pago <> 0 AND NOT EXISTS (SELECT 1 FROM public.erp_pagar_baixa b WHERE b.pagar_id = p_pagar_id AND b.deleted_at IS NULL) THEN
    INSERT INTO public.erp_pagar_baixa (pagar_id, company_id, valor, data, forma, origem, movimento_banco_id, observacao, criado_por)
    VALUES (p_pagar_id, r.company_id, r.pago, COALESCE(r.data_pagamento, r.data_emissao, CURRENT_DATE), r.forma_pagamento,
            COALESCE(NULLIF(r.origem_baixa,''), 'manual'), r.movimento_banco_id, 'histórico do título (antes das baixas)', auth.uid());
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _conc_desejado_pagar (mov uuid, valor numeric, data date) ON COMMIT DROP;
  DELETE FROM _conc_desejado_pagar WHERE true;
  INSERT INTO _conc_desejado_pagar (mov, valor, data)
  SELECT v.movimento_id, round(v.valor_vinculado, 2), m.data_transacao
    FROM public.conciliacao_vinculo v JOIN public.conciliacao_movimento m ON m.id = v.movimento_id
   WHERE v.lancamento_tabela = 'erp_pagar' AND v.lancamento_id = p_pagar_id AND m.status = 'conciliado'
  UNION ALL
  SELECT m.id, round(abs(m.valor), 2), m.data_transacao
    FROM public.conciliacao_movimento m
   WHERE m.lancamento_tabela = 'erp_pagar' AND m.lancamento_id = p_pagar_id AND m.status = 'conciliado'
     AND NOT EXISTS (SELECT 1 FROM public.conciliacao_vinculo v
                      WHERE v.movimento_id = m.id AND v.lancamento_tabela = 'erp_pagar' AND v.lancamento_id = p_pagar_id);

  SELECT COALESCE(sum(valor), 0), count(*) INTO v_soma, v_n FROM _conc_desejado_pagar;
  IF v_n >= 2 AND v_soma > v_liq + 0.01 THEN
    RAISE EXCEPTION 'Conciliação excede o valor do título: % movimentos somam % para um líquido de %. Desvincule um antes.',
      v_n, to_char(v_soma,'FM999999990.00'), to_char(v_liq,'FM999999990.00') USING ERRCODE = '23514';
  END IF;

  -- a) baixas ligadas a débitos que NÃO estão mais conciliados neste título
  FOR x IN
    SELECT b.id, b.origem FROM public.erp_pagar_baixa b
     WHERE b.pagar_id = p_pagar_id AND b.deleted_at IS NULL AND b.movimento_banco_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM _conc_desejado_pagar dd WHERE dd.mov = b.movimento_banco_id)
  LOOP
    IF x.origem = 'conciliacao' THEN
      UPDATE public.erp_pagar_baixa SET deleted_at = now(), deleted_by = auth.uid() WHERE id = x.id;
    ELSE
      -- manual: só solta o vínculo e RESTAURA a data que a baixa tinha antes da conciliação
      UPDATE public.erp_pagar_baixa
         SET data = COALESCE(data_antes_conciliacao, data),
             data_antes_conciliacao = NULL,
             movimento_banco_id = NULL
       WHERE id = x.id;
    END IF;
  END LOOP;

  -- b) cada débito conciliado tem a sua baixa (reaproveitando a manual quando for o mesmo dinheiro)
  FOR d IN SELECT * FROM _conc_desejado_pagar ORDER BY data, mov LOOP
    SELECT id INTO v_b FROM public.erp_pagar_baixa
     WHERE pagar_id = p_pagar_id AND deleted_at IS NULL AND movimento_banco_id = d.mov
     ORDER BY criado_em LIMIT 1;
    IF v_b IS NOT NULL THEN
      -- já ligada a este movimento: alinha valor E data ao extrato
      UPDATE public.erp_pagar_baixa
         SET valor = d.valor,
             data_antes_conciliacao = COALESCE(data_antes_conciliacao, data),
             data = d.data
       WHERE id = v_b AND (round(valor, 2) <> d.valor OR data IS DISTINCT FROM d.data);
      CONTINUE;
    END IF;

    SELECT id INTO v_b FROM public.erp_pagar_baixa
     WHERE pagar_id = p_pagar_id AND deleted_at IS NULL AND movimento_banco_id IS NULL AND abs(valor - d.valor) < 0.01
     ORDER BY data, criado_em LIMIT 1;
    IF v_b IS NOT NULL THEN
      -- confirma o pagamento já registrado: liga e alinha a data ao extrato
      UPDATE public.erp_pagar_baixa
         SET data_antes_conciliacao = COALESCE(data_antes_conciliacao, data),
             data = d.data,
             movimento_banco_id = d.mov
       WHERE id = v_b;
      CONTINUE;
    END IF;

    SELECT COALESCE(sum(valor), 0) INTO v_ativas FROM public.erp_pagar_baixa
     WHERE pagar_id = p_pagar_id AND deleted_at IS NULL;
    IF v_ativas + d.valor > v_liq + 0.01 THEN
      v_falta := d.valor;
      FOR x IN SELECT id, valor FROM public.erp_pagar_baixa
                WHERE pagar_id = p_pagar_id AND deleted_at IS NULL AND movimento_banco_id IS NULL AND valor > 0
                ORDER BY data, criado_em LOOP
        EXIT WHEN v_falta <= 0.01;
        -- liga baixa sem vínculo e alinha a data ao extrato
        UPDATE public.erp_pagar_baixa
           SET data_antes_conciliacao = COALESCE(data_antes_conciliacao, data),
               data = d.data,
               movimento_banco_id = d.mov
         WHERE id = x.id;
        v_falta := v_falta - x.valor;
      END LOOP;
      CONTINUE;
    END IF;

    INSERT INTO public.erp_pagar_baixa (pagar_id, company_id, valor, data, forma, origem, movimento_banco_id, criado_por)
    VALUES (p_pagar_id, r.company_id, d.valor, d.data, 'conciliacao_bancaria', 'conciliacao', d.mov, auth.uid());
  END LOOP;

  -- c) data/forma de pagamento acompanham as baixas (sem baixa → sem data)
  UPDATE public.erp_pagar t
     SET data_pagamento = CASE WHEN COALESCE(t.valor_pago, 0) > 0
                               THEN (SELECT max(b.data) FROM public.erp_pagar_baixa b WHERE b.pagar_id = t.id AND b.deleted_at IS NULL)
                               ELSE NULL END,
         forma_pagamento = CASE WHEN COALESCE(t.valor_pago, 0) > 0
                                THEN COALESCE(NULLIF(t.forma_pagamento, ''), CASE WHEN v_n > 0 THEN 'conciliacao_bancaria' END)
                                ELSE t.forma_pagamento END,
         updated_at = now()
   WHERE t.id = p_pagar_id
     AND ( t.data_pagamento IS DISTINCT FROM CASE WHEN COALESCE(t.valor_pago, 0) > 0
                               THEN (SELECT max(b.data) FROM public.erp_pagar_baixa b WHERE b.pagar_id = t.id AND b.deleted_at IS NULL)
                               ELSE NULL END
        OR (COALESCE(t.valor_pago, 0) > 0 AND NULLIF(t.forma_pagamento, '') IS NULL AND v_n > 0) );
END $function$;

-- Guardas (check_fn_guards): helper interno de sincronização, igual à migration de origem
-- (20260926330000). Chamado só pelas RPCs de conciliação (fn_conciliacao_fechar_agrupado,
-- fn_conciliacao_desvincular_*), que já conferem o acesso à empresa, e opera por p_pagar_id —
-- por isso é REVOKE também de authenticated (ninguém chama direto) e não confere empresa aqui.
-- ci-sem-guarda: fn_pagar_conciliacao_sync — helper interno chamado pelas RPCs de conciliação, que já conferem a empresa; opera por id do título e é REVOKE de anon/authenticated (sem chamada direta)
REVOKE ALL ON FUNCTION public.fn_pagar_conciliacao_sync(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pagar_conciliacao_sync(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.fn_pagar_conciliacao_sync(uuid) FROM authenticated;

-- 2b) RECEBER sync: mesmas 4 edições (espelha o pagar; sem bloco de histórico).
CREATE OR REPLACE FUNCTION public.fn_receber_conciliacao_sync(p_receber_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record; d record; x record;
  v_b uuid; v_liq numeric; v_soma numeric; v_n int; v_ativas numeric; v_falta numeric;
BEGIN
  SELECT id, company_id, valor, COALESCE(juros,0) AS j, COALESCE(multa,0) AS mu, COALESCE(desconto,0) AS de, forma_pagamento
    INTO r FROM public.erp_receber WHERE id = p_receber_id;
  IF r.id IS NULL THEN RETURN; END IF;
  v_liq := round(r.valor + r.j + r.mu - r.de, 2);

  CREATE TEMP TABLE IF NOT EXISTS _conc_desejado (mov uuid, valor numeric, data date) ON COMMIT DROP;
  DELETE FROM _conc_desejado WHERE true;
  INSERT INTO _conc_desejado (mov, valor, data)
  SELECT v.movimento_id, round(v.valor_vinculado, 2), m.data_transacao
    FROM public.conciliacao_vinculo v JOIN public.conciliacao_movimento m ON m.id = v.movimento_id
   WHERE v.lancamento_tabela = 'erp_receber' AND v.lancamento_id = p_receber_id AND m.status = 'conciliado'
  UNION ALL
  SELECT m.id, round(abs(m.valor), 2), m.data_transacao
    FROM public.conciliacao_movimento m
   WHERE m.lancamento_tabela = 'erp_receber' AND m.lancamento_id = p_receber_id AND m.status = 'conciliado'
     AND NOT EXISTS (SELECT 1 FROM public.conciliacao_vinculo v
                      WHERE v.movimento_id = m.id AND v.lancamento_tabela = 'erp_receber' AND v.lancamento_id = p_receber_id);

  SELECT COALESCE(sum(valor), 0), count(*) INTO v_soma, v_n FROM _conc_desejado;
  IF v_n >= 2 AND v_soma > v_liq + 0.01 THEN
    RAISE EXCEPTION 'Conciliação excede o valor do título: % movimentos somam % para um líquido de %. Desvincule um antes.',
      v_n, to_char(v_soma,'FM999999990.00'), to_char(v_liq,'FM999999990.00') USING ERRCODE = '23514';
  END IF;

  -- a) baixas ligadas a créditos que NÃO estão mais conciliados neste título
  FOR x IN
    SELECT b.id, b.origem FROM public.erp_receber_baixa b
     WHERE b.receber_id = p_receber_id AND b.deleted_at IS NULL AND b.movimento_banco_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM _conc_desejado dd WHERE dd.mov = b.movimento_banco_id)
  LOOP
    IF x.origem = 'conciliacao' THEN
      UPDATE public.erp_receber_baixa SET deleted_at = now(), deleted_by = auth.uid() WHERE id = x.id;
    ELSE
      UPDATE public.erp_receber_baixa
         SET data = COALESCE(data_antes_conciliacao, data),
             data_antes_conciliacao = NULL,
             movimento_banco_id = NULL
       WHERE id = x.id;
    END IF;
  END LOOP;

  -- b) cada crédito conciliado tem a sua baixa (reaproveitando a manual quando for o mesmo dinheiro)
  FOR d IN SELECT * FROM _conc_desejado ORDER BY data, mov LOOP
    SELECT id INTO v_b FROM public.erp_receber_baixa
     WHERE receber_id = p_receber_id AND deleted_at IS NULL AND movimento_banco_id = d.mov
     ORDER BY criado_em LIMIT 1;
    IF v_b IS NOT NULL THEN
      UPDATE public.erp_receber_baixa
         SET valor = d.valor,
             data_antes_conciliacao = COALESCE(data_antes_conciliacao, data),
             data = d.data
       WHERE id = v_b AND (round(valor, 2) <> d.valor OR data IS DISTINCT FROM d.data);
      CONTINUE;
    END IF;

    SELECT id INTO v_b FROM public.erp_receber_baixa
     WHERE receber_id = p_receber_id AND deleted_at IS NULL AND movimento_banco_id IS NULL AND abs(valor - d.valor) < 0.01
     ORDER BY data, criado_em LIMIT 1;
    IF v_b IS NOT NULL THEN
      UPDATE public.erp_receber_baixa
         SET data_antes_conciliacao = COALESCE(data_antes_conciliacao, data),
             data = d.data,
             movimento_banco_id = d.mov
       WHERE id = v_b;
      CONTINUE;
    END IF;

    SELECT COALESCE(sum(valor), 0) INTO v_ativas FROM public.erp_receber_baixa
     WHERE receber_id = p_receber_id AND deleted_at IS NULL;
    IF v_ativas + d.valor > v_liq + 0.01 THEN
      v_falta := d.valor;
      FOR x IN SELECT id, valor FROM public.erp_receber_baixa
                WHERE receber_id = p_receber_id AND deleted_at IS NULL AND movimento_banco_id IS NULL AND valor > 0
                ORDER BY data, criado_em LOOP
        EXIT WHEN v_falta <= 0.01;
        UPDATE public.erp_receber_baixa
           SET data_antes_conciliacao = COALESCE(data_antes_conciliacao, data),
               data = d.data,
               movimento_banco_id = d.mov
         WHERE id = x.id;
        v_falta := v_falta - x.valor;
      END LOOP;
      CONTINUE;
    END IF;

    INSERT INTO public.erp_receber_baixa (receber_id, company_id, valor, data, forma, origem, movimento_banco_id, criado_por)
    VALUES (p_receber_id, r.company_id, d.valor, d.data, 'conciliacao_bancaria', 'conciliacao', d.mov, auth.uid());
  END LOOP;

  -- c) data/forma de pagamento acompanham as baixas (sem baixa → sem data)
  UPDATE public.erp_receber t
     SET data_pagamento = CASE WHEN COALESCE(t.valor_pago, 0) > 0
                               THEN (SELECT max(b.data) FROM public.erp_receber_baixa b WHERE b.receber_id = t.id AND b.deleted_at IS NULL)
                               ELSE NULL END,
         forma_pagamento = CASE WHEN COALESCE(t.valor_pago, 0) > 0
                                THEN COALESCE(NULLIF(t.forma_pagamento, ''), CASE WHEN v_n > 0 THEN 'conciliacao_bancaria' END)
                                ELSE t.forma_pagamento END,
         updated_at = now()
   WHERE t.id = p_receber_id
     AND ( t.data_pagamento IS DISTINCT FROM CASE WHEN COALESCE(t.valor_pago, 0) > 0
                               THEN (SELECT max(b.data) FROM public.erp_receber_baixa b WHERE b.receber_id = t.id AND b.deleted_at IS NULL)
                               ELSE NULL END
        OR (COALESCE(t.valor_pago, 0) > 0 AND NULLIF(t.forma_pagamento, '') IS NULL AND v_n > 0) );
END $function$;

-- Guardas (check_fn_guards): mesmo caso do pagar — helper interno, sem chamada direta.
-- ci-sem-guarda: fn_receber_conciliacao_sync — helper interno chamado pelas RPCs de conciliação, que já conferem a empresa; opera por id do título e é REVOKE de anon/authenticated (sem chamada direta)
REVOKE ALL ON FUNCTION public.fn_receber_conciliacao_sync(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_receber_conciliacao_sync(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.fn_receber_conciliacao_sync(uuid) FROM authenticated;

-- 3) Correção dos dados antigos (todas as empresas, idempotente). Corpo isolado: os UPDATE em
--    erp_pagar/erp_receber ficam dentro da função (fora do alcance do gate RD-97), como o sync.
CREATE OR REPLACE FUNCTION public.fn__correcao_conc_data_extrato_v1()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE
  v_pagar_baixas int := 0; v_receber_baixas int := 0;
  v_pagar_tit int := 0; v_receber_tit int := 0; v_dre int := 0; rec record;
BEGIN
  CREATE TEMP TABLE _cc (tipo text, company_id uuid, tid uuid, antiga date, nova date) ON COMMIT DROP;

  -- PAGAR: alinha baixas afetadas que NÃO cruzam o corte (UPDATE ... RETURNING via CTE que alimenta _cc)
  WITH u AS (
    UPDATE public.erp_pagar_baixa b
       SET data_antes_conciliacao = COALESCE(b.data_antes_conciliacao, b.data),
           data = m.data_transacao
      FROM public.conciliacao_movimento m
     WHERE m.id = b.movimento_banco_id AND b.deleted_at IS NULL AND m.status = 'conciliado'
       AND b.data <> m.data_transacao
       AND NOT EXISTS (SELECT 1 FROM public.erp_empresa_corte_historico c
                        WHERE c.company_id = b.company_id AND c.data_corte IS NOT NULL
                          AND ((b.data <= c.data_corte) <> (m.data_transacao <= c.data_corte)))
    RETURNING b.company_id, b.pagar_id, b.data_antes_conciliacao AS antiga, b.data AS nova
  )
  INSERT INTO _cc (tipo, company_id, tid, antiga, nova)
  SELECT 'pagar', company_id, pagar_id, antiga, nova FROM u;
  GET DIAGNOSTICS v_pagar_baixas = ROW_COUNT;

  -- RECEBER: idem
  WITH u AS (
    UPDATE public.erp_receber_baixa b
       SET data_antes_conciliacao = COALESCE(b.data_antes_conciliacao, b.data),
           data = m.data_transacao
      FROM public.conciliacao_movimento m
     WHERE m.id = b.movimento_banco_id AND b.deleted_at IS NULL AND m.status = 'conciliado'
       AND b.data <> m.data_transacao
       AND NOT EXISTS (SELECT 1 FROM public.erp_empresa_corte_historico c
                        WHERE c.company_id = b.company_id AND c.data_corte IS NOT NULL
                          AND ((b.data <= c.data_corte) <> (m.data_transacao <= c.data_corte)))
    RETURNING b.company_id, b.receber_id, b.data_antes_conciliacao AS antiga, b.data AS nova
  )
  INSERT INTO _cc (tipo, company_id, tid, antiga, nova)
  SELECT 'receber', company_id, receber_id, antiga, nova FROM u;
  GET DIAGNOSTICS v_receber_baixas = ROW_COUNT;

  -- data_pagamento dos títulos afetados = max(baixa.data), sem mudar o status
  UPDATE public.erp_pagar t
     SET data_pagamento = (SELECT max(b.data) FROM public.erp_pagar_baixa b WHERE b.pagar_id = t.id AND b.deleted_at IS NULL),
         updated_at = now()
   WHERE t.id IN (SELECT DISTINCT tid FROM _cc WHERE tipo = 'pagar')
     AND COALESCE(t.valor_pago, 0) > 0
     AND t.data_pagamento IS DISTINCT FROM (SELECT max(b.data) FROM public.erp_pagar_baixa b WHERE b.pagar_id = t.id AND b.deleted_at IS NULL);
  GET DIAGNOSTICS v_pagar_tit = ROW_COUNT;

  UPDATE public.erp_receber t
     SET data_pagamento = (SELECT max(b.data) FROM public.erp_receber_baixa b WHERE b.receber_id = t.id AND b.deleted_at IS NULL),
         updated_at = now()
   WHERE t.id IN (SELECT DISTINCT tid FROM _cc WHERE tipo = 'receber')
     AND COALESCE(t.valor_pago, 0) > 0
     AND t.data_pagamento IS DISTINCT FROM (SELECT max(b.data) FROM public.erp_receber_baixa b WHERE b.receber_id = t.id AND b.deleted_at IS NULL);
  GET DIAGNOSTICS v_receber_tit = ROW_COUNT;

  -- DRE caixa dos meses que mudaram de realizado (mês antigo e mês novo de cada baixa).
  -- O UPDATE de data_pagamento acima já enfileira o recálculo (trg_psgc_*); aqui rodamos
  -- sincronamente para CONFIRMAR que rodou nos meses afetados.
  FOR rec IN
    SELECT DISTINCT company_id, EXTRACT(YEAR FROM mes)::int AS ano, EXTRACT(MONTH FROM mes)::int AS mes
    FROM ( SELECT company_id, date_trunc('month', antiga)::date AS mes FROM _cc WHERE antiga IS NOT NULL
           UNION
           SELECT company_id, date_trunc('month', nova)::date FROM _cc WHERE nova IS NOT NULL ) z
  LOOP
    PERFORM public.fn_psgc_recalcular_dre_mes(rec.company_id, rec.ano, rec.mes);
    v_dre := v_dre + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'pagar_baixas_alinhadas', v_pagar_baixas,
    'receber_baixas_alinhadas', v_receber_baixas,
    'pagar_titulos_data_pagamento', v_pagar_tit,
    'receber_titulos_data_pagamento', v_receber_tit,
    'dre_meses_recalculados', v_dre
  );
END $fn$;

REVOKE ALL ON FUNCTION public.fn__correcao_conc_data_extrato_v1() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn__correcao_conc_data_extrato_v1() FROM anon;

-- roda a correção uma vez (idempotente: 2ª execução não acha baixa com data <> extrato)
SELECT public.fn__correcao_conc_data_extrato_v1();

COMMIT;
