-- SPEC (Jordana · Code: jordana-manual) — Estornar pagamento ESCOLHENDO QUAL (inclusive em título PARCIAL).
--
-- NÚCLEO COMPARTILHADO (financeiro · contas a pagar): vale para TODAS as empresas. Vai com `revisao-eng-chefe`
-- e MERGE AUTORIZADO do Gilberto — não publico sozinho.
--
-- Hoje o único caminho de estorno em Despesas a pagar é fn_pagar_cancelar_pagamento, que:
--   • só aparece quando o título está QUITADO;
--   • cancela TODOS os pagamentos de uma vez (não deixa escolher qual);
--   • recusa com `bloqueado_conciliado` se houver QUALQUER vínculo de conciliação no título.
-- Jordana precisa estornar UMA baixa específica (ex.: a de 16/11 do Salário Gean) mesmo que o título tenha
-- OUTRA baixa já conciliada (ex.: a de 04/12), e também em título PARCIAL.
--
-- Esta migration é ADITIVA (RD-97): acrescenta a coluna de motivo na baixa, cria a função de estorno por baixa
-- e semeia os textos de ajuda ("?", RD-95). NÃO altera fn_pagar_cancelar_pagamento (o "Estornar todos" segue igual)
-- e NÃO toca em dado de cliente — os 4 pagamentos da Gean serão estornados pela Jordana, pela tela, após o merge.
--
-- Mecânica provada no banco (RD-38): marcar a baixa como deleted_at dispara trg_pagar_baixa_recompute, que recalcula
-- erp_pagar.valor_pago = SOMA das baixas vivas; como valor_pago fica EXATAMENTE igual à soma, o trg_pagar_valor_pago_guard
-- vê delta 0 e NÃO cria baixa compensatória; e o trg_status_pagar deriva pago/parcial/aberto a partir do novo valor_pago.
-- A função só acrescenta o que os gatilhos não fazem: valida (motivo, acesso, bloqueio, conciliação), grava trilha e
-- ajusta data_pagamento = data da última baixa viva restante.

-- 1) Motivo do estorno na própria baixa (aditivo, idempotente) — aparece no Histórico e evita join com o log.
ALTER TABLE public.erp_pagar_baixa
  ADD COLUMN IF NOT EXISTS estorno_motivo text;

COMMENT ON COLUMN public.erp_pagar_baixa.estorno_motivo IS
  'Motivo informado ao estornar esta baixa (fn_pagar_estornar_baixa). NULL enquanto a baixa está ativa.';

-- 2) Estornar UMA baixa específica de uma despesa a pagar.
CREATE OR REPLACE FUNCTION public.fn_pagar_estornar_baixa(p_baixa_id uuid, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_b             public.erp_pagar_baixa%ROWTYPE;
  v_company       uuid;
  v_tit_del       timestamptz;
  v_bloqueado     boolean;
  v_valor_antes   numeric;
  v_liquido       numeric;
  v_valor_baixa   numeric;
  v_nova_data     date;
  v_valor_depois  numeric;
  v_status_depois text;
  v_email         text := public.fn_user_email_atual();
BEGIN
  -- Motivo é obrigatório (estorno sempre com justificativa).
  IF p_motivo IS NULL OR btrim(p_motivo) = '' THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'motivo_obrigatorio',
      'orientacao', 'Informe o motivo do estorno.');
  END IF;

  -- Trava a baixa escolhida.
  SELECT * INTO v_b FROM public.erp_pagar_baixa WHERE id = p_baixa_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'nao_encontrado',
      'orientacao', 'Pagamento não encontrado.');
  END IF;

  v_company := v_b.company_id;
  -- Mesma permissão de quem dá baixa: acesso à empresa do título (RAISE 42501 se não tiver).
  PERFORM public.fn__guarda_empresa(v_company);

  -- Idempotente: baixa já estornada → não faz nada e não dá erro.
  IF v_b.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('sucesso', true, 'ja_estornado', true,
      'id', p_baixa_id, 'pagar_id', v_b.pagar_id,
      'orientacao', 'Este pagamento já estava estornado.');
  END IF;

  -- Baixa ligada ao extrato (conciliada) → recusa; desvincular na conciliação antes.
  -- Uma baixa conciliada de OUTRO movimento do mesmo título NÃO impede estornar esta.
  IF v_b.movimento_banco_id IS NOT NULL THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'bloqueado_conciliado',
      'orientacao', 'Este pagamento está conciliado com o banco. Desvincule na conciliação antes de estornar.');
  END IF;

  -- Título (trava e lê o estado atual).
  SELECT p.deleted_at, p.bloqueado, COALESCE(p.valor_pago,0),
         round(COALESCE(p.valor,0) + COALESCE(p.juros,0) + COALESCE(p.multa,0) - COALESCE(p.desconto,0), 2)
    INTO v_tit_del, v_bloqueado, v_valor_antes, v_liquido
    FROM public.erp_pagar p WHERE p.id = v_b.pagar_id FOR UPDATE;

  IF v_tit_del IS NOT NULL THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'excluido',
      'orientacao', 'Este título foi excluído.');
  END IF;
  IF COALESCE(v_bloqueado, false) THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'bloqueado',
      'orientacao', 'Conta bloqueada para pagamento. Desbloqueie o título antes de estornar.');
  END IF;

  v_valor_baixa := COALESCE(v_b.valor, 0);

  -- Trilha no log do financeiro (mesmo caminho do cancelamento).
  INSERT INTO public.erp_lancamento_log (lancamento_id, user_email, acao, campos_alterados, tabela_origem)
  VALUES (v_b.pagar_id, v_email, 'ESTORNOU_PAGAMENTO',
          jsonb_build_object(
            'motivo', p_motivo, 'baixa_id', p_baixa_id, 'valor_estornado', v_valor_baixa,
            'data_baixa', v_b.data, 'saldo_antes', v_valor_antes, 'registro_baixa', to_jsonb(v_b)),
          'erp_pagar');

  -- Auditoria global (quem/quando/o quê) — padrão já usado no núcleo.
  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_company, auth.uid(), v_email, 'erp_pagar_baixa', p_baixa_id::text, 'ESTORNOU_PAGAMENTO',
          to_jsonb(v_b),
          jsonb_build_object('motivo', p_motivo, 'valor_estornado', v_valor_baixa, 'pagar_id', v_b.pagar_id));

  -- Estorna SÓ esta baixa. O gatilho trg_pagar_baixa_recompute recalcula valor_pago = soma das baixas vivas,
  -- o trg_pagar_valor_pago_guard vê delta 0 (nenhuma baixa compensatória nasce) e o trg_status_pagar
  -- deriva pago/parcial/aberto.
  UPDATE public.erp_pagar_baixa
     SET deleted_at = now(), deleted_by = auth.uid(), estorno_motivo = p_motivo
   WHERE id = p_baixa_id AND deleted_at IS NULL;

  -- data_pagamento = data da ÚLTIMA baixa viva que sobrou (NULL se não sobrou nenhuma).
  SELECT max(b.data) INTO v_nova_data
    FROM public.erp_pagar_baixa b
   WHERE b.pagar_id = v_b.pagar_id AND b.deleted_at IS NULL;
  UPDATE public.erp_pagar SET data_pagamento = v_nova_data, updated_at = now() WHERE id = v_b.pagar_id;

  SELECT COALESCE(valor_pago,0), status INTO v_valor_depois, v_status_depois
    FROM public.erp_pagar WHERE id = v_b.pagar_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'id', p_baixa_id,
    'pagar_id', v_b.pagar_id,
    'valor_estornado', v_valor_baixa,
    'saldo_antes', v_valor_antes,
    'valor_pago', v_valor_depois,
    'saldo', round(v_liquido - v_valor_depois, 2),
    'status', v_status_depois,
    'motivo', p_motivo
  );
END
$function$;

-- SECURITY DEFINER: fecha a anon/PUBLIC e abre só a usuário logado (mesma régua do núcleo).
REVOKE ALL ON FUNCTION public.fn_pagar_estornar_baixa(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pagar_estornar_baixa(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_pagar_estornar_baixa(uuid, text) TO authenticated;

-- 3) Ajuda "?" (RD-95) dos novos elementos da tela Histórico de pagamentos. Idempotente por chave única.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('financeiro.historico_pagamentos.estornar',
   '/dashboard/financeiro/historico-pagamentos', 'Histórico de pagamentos', 'Estornar pagamento',
   'Nada a preencher aqui: use o botão Estornar na linha do pagamento que deseja desfazer e, na janela que abre, informe o motivo.',
   'Desfaz UM pagamento específico do título, devolvendo o valor ao saldo em aberto. Serve também quando o título está parcialmente pago — você escolhe qual pagamento sai.',
   'O título tem dois pagamentos (16/11 e 04/12); clicando Estornar na linha de 16/11, só esse valor volta ao saldo e o título fica parcial.',
   'Tentar estornar um pagamento já conciliado com o banco: o botão fica desabilitado. Desvincule primeiro na conciliação.',
   'financeiro', 11),
  ('financeiro.historico_pagamentos.estornar_todos',
   '/dashboard/financeiro/historico-pagamentos', 'Histórico de pagamentos', 'Estornar todos',
   'Nada a preencher aqui: use quando quiser desfazer TODOS os pagamentos do título de uma vez; informe o motivo na janela.',
   'Cancela de uma só vez todos os pagamentos do título e devolve o valor cheio ao saldo em aberto.',
   'Um título quitado com dois pagamentos manuais: Estornar todos devolve o título inteiro para em aberto.',
   'Usar com título que tem pagamento conciliado no banco: a ação é recusada. Cancele a conciliação antes, ou estorne pagamento a pagamento.',
   'financeiro', 12),
  ('financeiro.historico_pagamentos.estorno_motivo',
   '/dashboard/financeiro/historico-pagamentos', 'Histórico de pagamentos', 'Motivo do estorno',
   'Escreva por que está desfazendo o pagamento (ex.: lançado em duplicidade, valor errado, pago no título errado).',
   'Fica registrado junto do estorno, aparece no histórico do título e na auditoria — é a prova de quem desfez e por quê.',
   'Pagamento lançado em duplicidade em 16/11.',
   'Deixar o motivo em branco: o estorno é recusado enquanto não houver justificativa.',
   'financeiro', 13)
ON CONFLICT (chave) DO NOTHING;
