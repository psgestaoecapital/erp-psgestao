-- Conciliação · a baixa gerada no ajuste de valores não pode exceder o movimento do extrato
-- (NÚCLEO COMPARTILHADO · financeiro/conciliação · origem KGF AUTOCENTER/Auto Mecânica Gean, título SALÁRIO GEAN).
--
-- DEFEITO (RD-38, provado no dado): fn_conciliacao_ajustar_valores fazia
--   valor_pago := valor_final + juros + multa − desconto  (o líquido INTEIRO),
-- ignorando (a) o que o título já tinha pago e (b) o valor do movimento do extrato. Com um título de R$ 8.000 que
-- já tinha baixa de R$ 1.442,69, conciliar um movimento de R$ 5.000 punha valor_pago = 8.000 e o guarda de
-- valor_pago gerava uma baixa de 8.000 − 1.442,69 = R$ 6.557,31 ligada a um movimento de R$ 5.000 — R$ 1.557,31
-- a mais que o extrato. O saldo da conta no sistema (que usa o valor da baixa) ficava abaixo do banco.
--
-- CORREÇÃO (só quando p_movimento_id vier preenchido; SEM movimento o comportamento é inalterado, inclusive o
-- fechamento agrupado fn_conciliacao_fechar_agrupado*, que chama esta função com p_movimento_id = NULL):
--   valor_pago := LEAST(valor_pago_ANTES + valor_do_movimento, líquido)
-- Assim a baixa gerada é exatamente o valor do movimento e o título fica PARCIAL quando o movimento não cobre o
-- saldo. Duas travas defensivas: (a) o movimento não pode ser maior que o saldo em aberto do título; (b) a soma
-- das baixas já ligadas ao movimento + a nova baixa não pode passar do valor do movimento (cobre o agrupado).
--
-- Migração só de função (CREATE OR REPLACE). NÃO corrige dado de cliente (os casos existentes são tratados pelo
-- sócio na tela). Idempotente por natureza (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION public.fn_conciliacao_ajustar_valores(p_lancamento_id uuid, p_tipo text, p_valor_juros numeric DEFAULT 0, p_valor_desconto numeric DEFAULT 0, p_observacao text DEFAULT NULL::text, p_valor_novo numeric DEFAULT NULL::numeric, p_movimento_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_valor_atual numeric; v_valor_final numeric; v_company uuid; v_obs text := '';
        v_tabela text; v_match jsonb := NULL; v_match_status text;
        v_multa numeric; v_juros_antes numeric; v_desc_antes numeric; v_pago_antes numeric; v_net numeric;
        v_liquido numeric; v_mov_abs numeric; v_mov_company uuid; v_baixas_mov numeric; v_delta numeric;
BEGIN
  IF p_tipo = 'receber' THEN
    SELECT valor, company_id, COALESCE(multa,0), COALESCE(juros,0), COALESCE(desconto,0), COALESCE(valor_pago,0)
      INTO v_valor_atual, v_company, v_multa, v_juros_antes, v_desc_antes, v_pago_antes FROM erp_receber WHERE id = p_lancamento_id;
  ELSE
    SELECT valor, company_id, COALESCE(multa,0), COALESCE(juros,0), COALESCE(desconto,0), COALESCE(valor_pago,0)
      INTO v_valor_atual, v_company, v_multa, v_juros_antes, v_desc_antes, v_pago_antes FROM erp_pagar WHERE id = p_lancamento_id;
  END IF;
  IF v_valor_atual IS NULL THEN RETURN jsonb_build_object('sucesso', false, 'erro', 'nao_encontrado'); END IF;
  IF NOT (v_company IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'sem_acesso');
  END IF;

  v_valor_final := COALESCE(p_valor_novo, v_valor_atual);
  IF p_valor_novo IS NOT NULL AND round(p_valor_novo, 2) <> round(v_valor_atual, 2) THEN
    v_obs := v_obs || ' [VALOR AJUSTADO: R$' || to_char(v_valor_atual, 'FM999999990.00')
                   || ' → R$' || to_char(v_valor_final, 'FM999999990.00') || ' na conciliação]';
  END IF;
  IF p_observacao IS NOT NULL AND btrim(p_observacao) <> '' THEN
    v_obs := v_obs || ' [AJUSTE: ' || p_observacao || ']';
  END IF;

  -- líquido do título (valor + juros + multa − desconto): o TETO do valor_pago em qualquer caso.
  v_liquido := round(v_valor_final + COALESCE(p_valor_juros,0) + COALESCE(v_multa,0) - COALESCE(p_valor_desconto,0), 2);

  IF p_movimento_id IS NULL THEN
    -- SEM movimento: comportamento INALTERADO (valor_pago = líquido; o guarda de valor_pago gera a baixa da
    -- diferença; o trigger de status fecha 'pago'). Vale p/ conciliação simples sem movimento e p/ a agrupada
    -- (fn_conciliacao_fechar_agrupado*, que chama esta função com p_movimento_id = NULL).
    v_net := v_liquido;
  ELSE
    -- COM movimento: o valor_pago passa a ser o que JÁ estava pago + o que ESTE movimento do extrato paga,
    -- nunca o líquido inteiro. A baixa gerada (delta) fica igual ao valor do movimento; o título fica PARCIAL
    -- quando o movimento não cobre o saldo.
    SELECT round(abs(valor),2), company_id INTO v_mov_abs, v_mov_company
      FROM public.conciliacao_movimento WHERE id = p_movimento_id;
    IF v_mov_abs IS NULL THEN RETURN jsonb_build_object('sucesso', false, 'erro', 'movimento_nao_encontrado'); END IF;
    IF v_mov_company IS DISTINCT FROM v_company THEN
      RETURN jsonb_build_object('sucesso', false, 'erro', 'movimento_de_outra_empresa');
    END IF;
    -- TRAVA (a): o movimento não pode ser maior que o saldo em aberto do título (senão sobra dinheiro sem destino).
    IF round(v_mov_abs, 2) > round(v_liquido - v_pago_antes, 2) + 0.01 THEN
      RAISE EXCEPTION 'O movimento do extrato (R$ %) é maior que o saldo em aberto do título (R$ %). Vincule a vários títulos ou registre o troco antes de conciliar.',
        to_char(v_mov_abs,'FM999999990.00'), to_char(round(v_liquido - v_pago_antes,2),'FM999999990.00') USING ERRCODE = 'P0001';
    END IF;
    v_net := LEAST(round(v_pago_antes + v_mov_abs, 2), v_liquido);
    v_delta := round(v_net - v_pago_antes, 2);
    -- TRAVA (b) defensiva: a soma das baixas já ligadas a este movimento + a baixa nova não pode passar do
    -- movimento (cobre também o movimento AGRUPADO: várias baixas para um mesmo movimento do extrato).
    IF p_tipo = 'receber' THEN
      SELECT COALESCE(SUM(valor),0) INTO v_baixas_mov FROM public.erp_receber_baixa
        WHERE movimento_banco_id = p_movimento_id AND deleted_at IS NULL;
    ELSE
      SELECT COALESCE(SUM(valor),0) INTO v_baixas_mov FROM public.erp_pagar_baixa
        WHERE movimento_banco_id = p_movimento_id AND deleted_at IS NULL;
    END IF;
    IF round(v_baixas_mov + v_delta, 2) > round(v_mov_abs, 2) + 0.01 THEN
      RAISE EXCEPTION 'A baixa desta conciliação somada às baixas já ligadas a este movimento do extrato passaria do valor do movimento (R$ %). Desvincule antes de refazer.',
        to_char(v_mov_abs,'FM999999990.00') USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_tipo = 'receber' THEN
    UPDATE erp_receber SET valor = v_valor_final, juros = COALESCE(p_valor_juros,0),
      desconto = COALESCE(p_valor_desconto,0), valor_pago = v_net, observacoes = COALESCE(observacoes,'') || v_obs,
      updated_at = now() WHERE id = p_lancamento_id;
  ELSE
    UPDATE erp_pagar SET valor = v_valor_final, juros = COALESCE(p_valor_juros,0),
      desconto = COALESCE(p_valor_desconto,0), valor_pago = v_net, observacoes = COALESCE(observacoes,'') || v_obs,
      updated_at = now() WHERE id = p_lancamento_id;
  END IF;

  IF p_movimento_id IS NOT NULL THEN
    v_tabela := CASE WHEN p_tipo = 'receber' THEN 'erp_receber' ELSE 'erp_pagar' END;
    SELECT to_jsonb(t) INTO v_match
      FROM public.fn_conciliacao_aplicar_match(
             p_movimento_id, v_tabela, p_lancamento_id,
             auth.uid(), 'ajuste', 'Conciliado após ajuste de valores') t;
    v_match_status := COALESCE(v_match->>'status_resultado', 'erro');
    IF v_match_status <> 'conciliado' THEN
      RAISE EXCEPTION 'Conciliação não aplicada: %', COALESCE(v_match->>'mensagem', 'não foi possível vincular o movimento')
        USING ERRCODE = 'P0001';
    END IF;
    -- guarda o estado ANTES do ajuste no vínculo recém-criado (p/ desfazer restaurar)
    UPDATE public.conciliacao_vinculo
       SET ajuste_juros_antes = v_juros_antes, ajuste_desconto_antes = v_desc_antes, ajuste_valor_pago_antes = v_pago_antes
     WHERE movimento_id = p_movimento_id AND lancamento_tabela = v_tabela AND lancamento_id = p_lancamento_id;
  END IF;

  RETURN jsonb_build_object('sucesso', true,
    'valor_original', v_valor_atual, 'valor_novo', v_valor_final,
    'valor_ajustado', v_net, 'valor_pago', v_net,
    'juros', COALESCE(p_valor_juros,0), 'desconto', COALESCE(p_valor_desconto,0),
    'conciliado', (p_movimento_id IS NOT NULL AND v_match_status = 'conciliado'), 'match', v_match);
END $function$;

REVOKE ALL ON FUNCTION public.fn_conciliacao_ajustar_valores(uuid,text,numeric,numeric,text,numeric,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_conciliacao_ajustar_valores(uuid,text,numeric,numeric,text,numeric,uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_ajustar_valores(uuid,text,numeric,numeric,text,numeric,uuid) TO authenticated, service_role;
