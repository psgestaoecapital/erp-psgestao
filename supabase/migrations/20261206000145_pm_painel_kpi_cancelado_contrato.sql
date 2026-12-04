-- P&M · Painel (/dashboard/pm) · correção de 2 KPIs (auditoria 03/12 19:30, lacunas 1 e 2)
--
-- Lacuna 1 — "A receber vencido" NÃO pode somar títulos CANCELADOS.
--   Antes: filtrava só status <> 'pago', então 'cancelado'/'cancelada' entravam no vencido.
--   Agora: exclui também 'cancelado' e 'cancelada'.
--
-- Lacuna 2 — "Clientes ativos" = clientes COM CONTRATO ATIVO (não o status do cadastro do cliente).
--   Antes: contava agency_clientes com status='ativo' (cadastro ativo, mesmo sem contrato).
--   Agora: conta clientes DISTINTOS que possuem contrato ativo em agency_contratos
--          (alinhado a fn_pm_mrr_canonico, que usa agency_contratos.status='ativo').
--
-- CREATE OR REPLACE aditivo: mesma assinatura, SECURITY DEFINER, search_path e grants preservados.
-- Nenhuma outra expressão do corpo muda (MRR, jobs, horas, comissão seguem idênticas).
--
-- PROVA RD-38 na DEMO P&M (b0700000-0000-4000-a000-000000000002):
--   receber_vencido: 12391.00 antes == 12391.00 depois (DEMO não tem cancelado vencido; sem regressão).
--   clientes_ativos: 9 (status do cadastro) -> 5 (com contrato ativo); 6 contratos ativos, 5 clientes distintos.

CREATE OR REPLACE FUNCTION public.fn_pm_bi_kpis(p_company_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v jsonb; v_mrr numeric; v_cli int; v_jobs int; v_horas numeric; v_com numeric; v_venc numeric;
BEGIN
  IF NOT is_admin() THEN
    p_company_ids := ARRAY(SELECT unnest(p_company_ids) INTERSECT SELECT get_user_company_ids());
  END IF;
  IF p_company_ids IS NULL OR array_length(p_company_ids,1) IS NULL THEN
    RETURN jsonb_build_object('empty_state', true); END IF;
  -- MRR = fonte única canônica (fn_pm_mrr_canonico): contratos ATIVOS e RECORRENTES, valor da GE quando houver,
  -- senão fee_mensal. Alinhado a fn_pm_bi_series (top_clientes) e às telas /contratos (Fees) e /cobranca.
  v_mrr := COALESCE((fn_pm_mrr_canonico(p_company_ids) ->> 'mrr')::numeric, 0);
  -- clientes_ativos: clientes DISTINTOS COM CONTRATO ATIVO (lacuna 2). Alinhado a fn_pm_mrr_canonico
  -- (agency_contratos.status='ativo'); COALESCE cobre contrato ligado por cliente_id ou por erp_cliente_id.
  SELECT count(DISTINCT COALESCE(c.cliente_id::text, c.erp_cliente_id::text)) INTO v_cli
    FROM agency_contratos c
    WHERE c.company_id = ANY(p_company_ids) AND c.status = 'ativo';
  SELECT count(*) INTO v_jobs FROM agency_jobs
    WHERE company_id = ANY(p_company_ids)
      AND COALESCE(status,'') NOT IN
        ('concluido','concluida','entregue','entregues','publicado','publicada','cancelado','cancelada','arquivado','arquivada')
      AND excluido_em IS NULL;
  SELECT COALESCE(sum(horas),0) INTO v_horas FROM agency_timesheet
    WHERE company_id = ANY(p_company_ids) AND data >= date_trunc('month', current_date)::date
      AND confianca <> 'baixa';  -- (4) sugestão não confirmada não conta nas horas do mês
  SELECT COALESCE(sum(valor_comissao),0) INTO v_com FROM agency_comissao
    WHERE company_id = ANY(p_company_ids) AND status IN ('prevista','a_pagar');
  -- receber_vencido: NÃO soma títulos cancelados (lacuna 1).
  SELECT COALESCE(sum(valor - COALESCE(valor_pago,0)),0) INTO v_venc FROM erp_receber
    WHERE company_id = ANY(p_company_ids)
      AND COALESCE(status,'') NOT IN ('pago','cancelado','cancelada')
      AND data_vencimento < current_date AND deleted_at IS NULL;
  v := jsonb_build_object('empty_state', false,
    'mrr', v_mrr, 'clientes_ativos', v_cli, 'jobs_andamento', v_jobs,
    'horas_mes', v_horas, 'comissao_pagar', v_com, 'receber_vencido', v_venc);
  RETURN v;
END $function$;

-- Guarda da função (check-fn-guards · RD-52): CREATE OR REPLACE preserva os grants, mas a régua exige o
-- REVOKE explícito na própria migration. Mantém o estado vivo (authenticated + service_role; anon nunca teve).
REVOKE ALL ON FUNCTION public.fn_pm_bi_kpis(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_bi_kpis(uuid[]) TO authenticated, service_role;
