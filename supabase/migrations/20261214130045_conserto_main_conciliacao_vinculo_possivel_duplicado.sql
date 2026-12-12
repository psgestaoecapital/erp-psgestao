-- conserto-main · conciliação (núcleo financeiro de cliente) · RD-38 / RD-108
-- PROBLEMA (main vermelha, @pos e2e kgf-taxa-cartao-achado-a.spec.ts:92 [celular]):
--   Desde a classificação única de entrada (gatilho BEFORE em conciliacao_movimento,
--   fn_conciliacao_movimento_before → fn__conciliacao_classificar_entrada), um movimento
--   com mesma conta+data+valor+natureza e descrição diferente de outro já existente passa a
--   nascer com status 'possivel_duplicado' (motivo 'descricao_divergente'). Isso é só um AVISO.
--   Porém, ao conciliar esse movimento por VÍNCULO EXPLÍCITO (fn_conciliacao_vincular, a mesma
--   da tela/robô), a baixa NÃO era aplicada: o guarda só processava status IN ('pendente','divergente').
--   fn_conciliacao_vincular ainda devolvia ok=true, mas o título ficava valor_pago=0 / aberto.
--   Impacto do cliente real: duas entradas de cartão de mesmo valor no mesmo dia — a conciliação
--   explícita da 2ª não dá baixa no título (recebimento de cartão não baixa).
-- CAUSA PROVADA (DEMO Comércio b0700000-…04, BEGIN…ROLLBACK):
--   movimento 'pendente'        → valor_pago=100, pago, baixas=2, despesa_taxa=1  (OK)
--   movimento 'possivel_duplicado' → valor_pago=0, aberto, baixas=0               (BUG)
-- CONSERTO: o vínculo EXPLÍCITO (que carrega motivo) também fecha um movimento 'possivel_duplicado'.
--   A trava de duplicidade de fn_conciliacao_aplicar_match continua protegendo o caminho AUTOMÁTICO
--   (motivo vazio → exige confirmação); só muda a decisão deliberada do usuário/robô.
-- PROVA PÓS-CONSERTO (mesma transação): os dois títulos → valor_pago=100, pago, baixas=2, despesa_taxa=1.
-- Idempotente (CREATE OR REPLACE). Sem alteração de dado de cliente. Grants preservados.

CREATE OR REPLACE FUNCTION public.fn_conciliacao_vincular(p_movimento_id uuid, p_lancamento_tabela text, p_lancamento_id uuid, p_valor numeric DEFAULT NULL::numeric, p_operador_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_mov RECORD; v_comp uuid; v_valor numeric; v_saldo numeric;
  v_titulo_valor numeric; v_titulo_pago numeric; v_titulo_jur numeric; v_titulo_dsc numeric; v_liq numeric;
  v_ja_vinc numeric;
  v_soma numeric; v_qtd int; v_fecha boolean; v_match jsonb := NULL;
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
BEGIN
  SELECT * INTO v_mov FROM conciliacao_movimento WHERE id = p_movimento_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'erro','movimento nao encontrado'); END IF;
  v_comp := v_mov.company_id;
  IF NOT (v_interno OR auth.role()='service_role' OR v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode='42501';
  END IF;
  IF p_lancamento_tabela NOT IN ('erp_pagar','erp_receber') THEN
    RETURN jsonb_build_object('ok',false,'erro','tabela invalida'); END IF;

  IF p_lancamento_tabela = 'erp_pagar' THEN
    SELECT valor, COALESCE(valor_pago,0), COALESCE(juros,0), COALESCE(desconto,0)
      INTO v_titulo_valor, v_titulo_pago, v_titulo_jur, v_titulo_dsc
      FROM erp_pagar WHERE id = p_lancamento_id AND company_id = v_comp;
  ELSE
    SELECT valor, COALESCE(valor_pago,0), COALESCE(juros,0), COALESCE(desconto,0)
      INTO v_titulo_valor, v_titulo_pago, v_titulo_jur, v_titulo_dsc
      FROM erp_receber WHERE id = p_lancamento_id AND company_id = v_comp;
  END IF;
  IF v_titulo_valor IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','lancamento nao encontrado'); END IF;
  v_saldo := round(v_titulo_valor - v_titulo_pago, 2);
  v_liq := round(v_titulo_valor + v_titulo_jur - v_titulo_dsc, 2);

  IF p_valor IS NULL THEN
    v_valor := LEAST(round(abs(v_mov.valor),2), GREATEST(CASE WHEN v_saldo > 0.01 THEN v_saldo ELSE v_liq END, 0));
  ELSE
    v_valor := round(p_valor,2);
  END IF;
  IF v_valor <= 0 THEN
    RETURN jsonb_build_object('ok',false,'erro','valor deve ser positivo (título sem valor líquido?)'); END IF;

  SELECT COALESCE(sum(valor_vinculado),0) INTO v_ja_vinc
    FROM conciliacao_vinculo
   WHERE lancamento_tabela = p_lancamento_tabela AND lancamento_id = p_lancamento_id
     AND movimento_id <> p_movimento_id;
  IF round(v_ja_vinc + v_valor, 2) > v_liq + 0.01 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_ja_conciliado',
      'msg', 'Este título já foi conciliado (valor já coberto). Não vou duplicar a baixa.',
      'ja_vinculado', v_ja_vinc, 'titulo_liquido', v_liq, 'tentado', v_valor);
  END IF;

  INSERT INTO conciliacao_vinculo (movimento_id, company_id, lancamento_tabela, lancamento_id, valor_vinculado, criado_por)
  VALUES (p_movimento_id, v_comp, p_lancamento_tabela, p_lancamento_id, v_valor, p_operador_id)
  ON CONFLICT (movimento_id, lancamento_tabela, lancamento_id) DO UPDATE
    SET valor_vinculado = EXCLUDED.valor_vinculado;

  SELECT COALESCE(sum(valor_vinculado),0), count(*) INTO v_soma, v_qtd
    FROM conciliacao_vinculo WHERE movimento_id = p_movimento_id;
  v_fecha := (abs(abs(v_mov.valor) - v_soma) <= 0.05);

  -- conserto-main: o vínculo explícito também fecha movimento pré-marcado 'possivel_duplicado' (aviso, não impedimento)
  IF v_fecha AND v_qtd = 1 AND v_mov.status IN ('pendente','divergente','possivel_duplicado') THEN
    SELECT to_jsonb(t) INTO v_match
      FROM public.fn_conciliacao_aplicar_match(
             p_movimento_id, p_lancamento_tabela, p_lancamento_id,
             p_operador_id, 'vinculo', 'Conciliado por vínculo manual') t;
    IF COALESCE(v_match->>'status_resultado','') = 'conciliado' THEN
      IF p_lancamento_tabela = 'erp_pagar' THEN
        UPDATE erp_pagar SET conciliado = true, movimento_banco_id = p_movimento_id, updated_at = now() WHERE id = p_lancamento_id;
      ELSE
        UPDATE erp_receber SET conciliado = true, movimento_banco_id = p_movimento_id, updated_at = now() WHERE id = p_lancamento_id;
      END IF;
    ELSE
      DELETE FROM conciliacao_vinculo
       WHERE movimento_id = p_movimento_id AND lancamento_tabela = p_lancamento_tabela AND lancamento_id = p_lancamento_id;
      RETURN jsonb_build_object('ok', false, 'erro', 'match_falhou',
        'msg', COALESCE(v_match->>'mensagem', 'Não foi possível conciliar (match de baixa confiança). Informe o motivo para confirmar.'),
        'status_match', v_match->>'status_resultado');
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'valor_vinculado', v_valor, 'valor_movimento', abs(v_mov.valor),
    'soma_vinculada', v_soma, 'saldo_movimento', round(abs(v_mov.valor) - v_soma, 2), 'qtd_vinculos', v_qtd,
    'fecha', v_fecha, 'conciliado_1x1', (v_fecha AND v_qtd = 1),
    'split_pendente_fase2', (v_soma < abs(v_mov.valor) - 0.05), 'match', v_match);
END; $function$;

-- Guarda check_fn_guards (regra revoke_anon): SECURITY DEFINER nunca exposta a anon/PUBLIC.
-- Grants preservados conforme o banco vivo (authenticated, service_role; owner/postgres implícito).
REVOKE ALL ON FUNCTION public.fn_conciliacao_vincular(uuid, text, uuid, numeric, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_vincular(uuid, text, uuid, numeric, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_conciliacao_aplicar_match(p_movimento_id uuid, p_lancamento_tabela text, p_lancamento_id uuid, p_operador_id uuid, p_origem text DEFAULT 'manual'::text, p_motivo text DEFAULT NULL::text)
 RETURNS TABLE(movimento_id uuid, status_resultado text, mensagem text)
 LANGUAGE plpgsql
AS $function$
#variable_conflict use_column
DECLARE v_mov RECORD; v_score numeric; v_ja numeric; v_liq numeric; v_conta uuid; v_conta_nome text;
        v_cartao uuid; v_dup RECORD; v_obs text;
BEGIN
  SELECT * INTO v_mov FROM conciliacao_movimento WHERE id = p_movimento_id;
  IF NOT FOUND THEN RETURN QUERY SELECT p_movimento_id, 'erro', 'Movimento não encontrado'; RETURN; END IF;
  -- conserto-main: 'possivel_duplicado' é aviso de entrada; a decisão explícita (com motivo) pode conciliar.
  -- A trava de duplicidade abaixo continua exigindo motivo no caminho automático.
  IF v_mov.status NOT IN ('pendente','divergente','possivel_duplicado') THEN
    RETURN QUERY SELECT p_movimento_id, 'erro', 'Movimento já processado: ' || v_mov.status; RETURN;
  END IF;
  -- conta bancaria / cartao do lote do movimento
  SELECT conta_bancaria_id, cartao_id INTO v_conta, v_cartao FROM public.conciliacao_lote WHERE id = v_mov.lote_id;
  SELECT nome INTO v_conta_nome FROM public.erp_banco_contas WHERE id = v_conta;

  -- TRAVA (fix d): ja existe outro movimento CONCILIADO igual (mesma conta+data+valor+natureza)?
  SELECT cm2.id, cm2.data_transacao, cm2.match_aplicado_em, cm2.match_aplicado_por
    INTO v_dup
  FROM public.conciliacao_movimento cm2 JOIN public.conciliacao_lote l2 ON l2.id = cm2.lote_id
  WHERE cm2.company_id = v_mov.company_id AND cm2.id <> p_movimento_id
    AND cm2.status = 'conciliado'
    AND l2.conta_bancaria_id IS NOT DISTINCT FROM v_conta
    AND l2.cartao_id IS NOT DISTINCT FROM v_cartao
    AND cm2.data_transacao = v_mov.data_transacao
    AND round(cm2.valor,2) = round(v_mov.valor,2)
    AND cm2.natureza = v_mov.natureza
  ORDER BY cm2.match_aplicado_em NULLS LAST LIMIT 1;
  IF v_dup.id IS NOT NULL AND COALESCE(btrim(p_motivo),'') = '' THEN
    RETURN QUERY SELECT p_movimento_id, 'duplicidade',
      format('Possível duplicidade com o lançamento de %s (conciliado em %s por %s). Confirme com um motivo para prosseguir.',
        to_char(v_dup.data_transacao,'DD/MM'),
        COALESCE(to_char(v_dup.match_aplicado_em,'DD/MM'),'—'),
        COALESCE(public.fn_usuario_nome(v_dup.match_aplicado_por),'—'))::text;
    RETURN;
  END IF;

  SELECT COALESCE(SUM(valor),0) INTO v_ja FROM public.conciliacao_movimento
    WHERE lancamento_tabela = p_lancamento_tabela AND lancamento_id = p_lancamento_id AND status = 'conciliado' AND id <> p_movimento_id;
  IF p_lancamento_tabela = 'erp_pagar' THEN
    SELECT round(valor + COALESCE(juros,0) - COALESCE(desconto,0), 2) INTO v_liq FROM public.erp_pagar WHERE id = p_lancamento_id;
  ELSIF p_lancamento_tabela = 'erp_receber' THEN
    SELECT round(valor + COALESCE(juros,0) - COALESCE(desconto,0), 2) INTO v_liq FROM public.erp_receber WHERE id = p_lancamento_id;
  END IF;
  IF v_liq IS NOT NULL AND round(v_ja + v_mov.valor, 2) > v_liq + 0.01 THEN
    RETURN QUERY SELECT p_movimento_id, 'erro', 'Este título já foi conciliado (valor já coberto). Não vou duplicar a baixa.'::text; RETURN;
  END IF;
  IF p_lancamento_tabela = 'erp_pagar' THEN
    SELECT CASE WHEN abs(COALESCE(public.fn_pagar_valor_referencia(p.id, v_mov.valor), p.valor) - abs(v_mov.valor)) < 0.01 THEN 50 ELSE 25 END
         + CASE WHEN abs(EXTRACT(DAY FROM (p.data_vencimento::timestamp - v_mov.data_transacao::timestamp))) <= 1 THEN 30 ELSE 10 END + 20
      INTO v_score FROM erp_pagar p WHERE p.id = p_lancamento_id;
  ELSE
    SELECT CASE WHEN abs(COALESCE(public.fn_receber_valor_referencia(r.id, v_mov.valor), r.valor) - abs(v_mov.valor)) < 0.01 THEN 50 ELSE 25 END
         + CASE WHEN abs(EXTRACT(DAY FROM (r.data_vencimento::timestamp - v_mov.data_transacao::timestamp))) <= 1 THEN 30 ELSE 10 END + 20
      INTO v_score FROM erp_receber r WHERE r.id = p_lancamento_id;
  END IF;
  IF COALESCE(v_score,0) < 70 AND COALESCE(btrim(p_motivo),'') = '' THEN
    RETURN QUERY SELECT p_movimento_id, 'erro', 'Match de baixa confiança (score '||COALESCE(v_score,0)::text||'). Informe o motivo para confirmar.'; RETURN;
  END IF;

  v_obs := CASE
    WHEN v_dup.id IS NOT NULL AND COALESCE(btrim(p_motivo),'')<>'' THEN left('[duplicidade confirmada] '||p_motivo, 500)
    WHEN COALESCE(btrim(p_motivo),'')<>'' THEN left('[match '||COALESCE(v_score,0)::text||'] '||p_motivo, 500)
    ELSE v_mov.obs END;

  UPDATE conciliacao_movimento
     SET lancamento_tabela = p_lancamento_tabela, lancamento_id = p_lancamento_id,
         match_score = v_score, match_origem = p_origem, match_aplicado_em = now(),
         match_aplicado_por = p_operador_id, status = 'conciliado',
         obs = v_obs, updated_at = now()
   WHERE id = p_movimento_id;

  INSERT INTO conciliacao_vinculo (movimento_id, company_id, lancamento_tabela, lancamento_id, valor_vinculado, criado_por)
  VALUES (p_movimento_id, v_mov.company_id, p_lancamento_tabela, p_lancamento_id, round(abs(v_mov.valor),2), p_operador_id)
  ON CONFLICT (movimento_id, lancamento_tabela, lancamento_id) DO UPDATE SET valor_vinculado = EXCLUDED.valor_vinculado;

  IF p_lancamento_tabela = 'erp_pagar' THEN
    UPDATE erp_pagar SET conciliado = true, movimento_banco_id = p_movimento_id,
           conta_bancaria = COALESCE(NULLIF(btrim(conta_bancaria),''), v_conta_nome), updated_at = now() WHERE id = p_lancamento_id;
  ELSE
    UPDATE erp_receber SET conciliado = true, movimento_banco_id = p_movimento_id,
           conta_bancaria_id = COALESCE(conta_bancaria_id, v_conta), updated_at = now() WHERE id = p_lancamento_id;
  END IF;

  IF length(v_mov.descricao_normalizada) >= 5 THEN
    INSERT INTO conciliacao_regra (company_id, tipo_lote, padrao_descricao, padrao_tipo, sugestao_psgc, origem, hits_total, hits_aceitos, ultima_aplicacao)
    SELECT v_mov.company_id, cl.tipo, substring(v_mov.descricao_normalizada FROM 1 FOR LEAST(30, length(v_mov.descricao_normalizada))),
           'substring', v_mov.psgc_sugestao, 'aprendido', 1, 1, now()
    FROM conciliacao_lote cl WHERE cl.id = v_mov.lote_id
    ON CONFLICT (company_id, tipo_lote, padrao_descricao) DO UPDATE
      SET hits_total = conciliacao_regra.hits_total + 1, hits_aceitos = conciliacao_regra.hits_aceitos + 1, ultima_aplicacao = now(), updated_at = now();
  END IF;
  RETURN QUERY SELECT p_movimento_id, 'conciliado', 'Match aplicado com score ' || v_score::text;
END; $function$;

-- Grants preservados conforme o banco vivo (authenticated, service_role; owner/postgres implícito).
REVOKE ALL ON FUNCTION public.fn_conciliacao_aplicar_match(uuid, text, uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_aplicar_match(uuid, text, uuid, uuid, text, text) TO authenticated, service_role;
