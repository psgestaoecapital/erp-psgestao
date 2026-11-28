-- pm · tela 1 (BI) / tela 113 (Fees) / Cobrança · Z1 "UM SÓ MRR" (CEO 28/11) — função canônica única do MRR.
--
-- PROBLEMA (CEO 28/11, auditoria da agência piloto): o MRR aparece com números diferentes em cada tela —
--   • fn_pm_bi_kpis.mrr  = SUM(fee_mensal) de agency_contratos status='ativo' (inclui PROJETO/ÚNICA → inflado);
--   • fn_pm_bi_series.top_clientes = agency_clientes.fee_mensal (fonte DIFERENTE → "Top clientes por MRR" com 1 só);
--   • /dashboard/pm/contratos (Fees) e /dashboard/pm/cobranca = agency_contratos ATIVO + RECORRENTE.
--
-- REGRA CANÔNICA (CEO 25/11 go-live item 4 + CEO 28/11 Z1 "um só MRR"): o MRR é a soma dos contratos
--   ATIVOS e RECORRENTES (mensalidade); projeto/única ficam FORA do MRR (receita de projetos à parte, fora daqui).
--   O valor por contrato é o valor_atual do contrato da GE quando houver vínculo (erp_contrato_id), senão o
--   fee_mensal da agência — igual ao que /contratos (Fees) já faz. Esta função passa a ser a FONTE ÚNICA, usada
--   pelo BI (KPI MRR + Top clientes por MRR) e disponível para Fees/Cobrança, para os 4 números convergirem.
--
-- ## Base legal — não se aplica: métrica interna de gestão, sem efeito legal (RD-104).
--
-- RD-38 (provado no dado, agência piloto 36b69d77-b4ea-414b-8519-2ff6621c8de7, consulta read-only):
--   mrr_bi_atual = R$ 19.843,33 (11 contratos projeto/única + 1 recorrente)  ×  mrr_canonico = R$ 7.200,00
--   (bate com Fees e Cobrança; 1 recorrente ativo × 11 ativos não-recorrentes). PROPLAY (b2b96eef…) = 0 nos dois.
--   agency_contratos NÃO tem coluna excluido_em (nenhum filtro de soft-delete; alinhado às funções existentes).
--
-- Aditiva: cria fn_pm_mrr_canonico (nova) e rebliga fn_pm_bi_kpis/fn_pm_bi_series a ela (CREATE OR REPLACE do
-- corpo vivo lido com pg_get_functiondef). Guarda por empresa (get_user_company_ids), REVOKE anon.

CREATE OR REPLACE FUNCTION public.fn_pm_mrr_canonico(p_company_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  IF NOT is_admin() THEN
    p_company_ids := ARRAY(SELECT unnest(p_company_ids) INTERSECT SELECT get_user_company_ids());
  END IF;
  IF p_company_ids IS NULL OR array_length(p_company_ids,1) IS NULL THEN
    RETURN jsonb_build_object('mrr', 0, 'por_cliente', '[]'::jsonb, 'n_contratos', 0);
  END IF;

  WITH base AS (
    SELECT
      COALESCE(ac.nome_fantasia, ac.nome, ec.nome_fantasia, ec.razao_social, '—') AS cliente,
      CASE WHEN c.erp_contrato_id IS NOT NULL
           THEN COALESCE(gc.valor_atual, c.fee_mensal, 0)
           ELSE COALESCE(c.fee_mensal, 0) END AS valor
    FROM agency_contratos c
    LEFT JOIN agency_clientes ac ON ac.id = c.cliente_id
    LEFT JOIN erp_clientes   ec ON ec.id = c.erp_cliente_id
    LEFT JOIN erp_contratos  gc ON gc.id = c.erp_contrato_id
    WHERE c.company_id = ANY(p_company_ids)
      AND c.status = 'ativo'
      AND c.tipo   = 'recorrente'
  ), por_cli AS (
    SELECT cliente, sum(valor) AS mrr FROM base GROUP BY cliente HAVING sum(valor) > 0
  )
  SELECT jsonb_build_object(
    'mrr',         (SELECT COALESCE(sum(valor), 0) FROM base),
    'n_contratos', (SELECT count(*)::int FROM base),
    'por_cliente', (SELECT COALESCE(jsonb_agg(jsonb_build_object('cliente', cliente, 'mrr', mrr) ORDER BY mrr DESC), '[]'::jsonb)
                      FROM (SELECT cliente, mrr FROM por_cli ORDER BY mrr DESC LIMIT 5) t)
  ) INTO v;

  RETURN v;
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_mrr_canonico(uuid[]) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_mrr_canonico(uuid[]) TO authenticated, service_role;

-- BI · KPI MRR: passa a ler a fonte única (antes: SUM(fee_mensal) status='ativo', inflado por projeto/única).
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
  -- clientes_ativos: só ativos NÃO soft-deletados (excluido_em IS NULL) — alinhado à listagem.
  SELECT count(*) INTO v_cli FROM agency_clientes
    WHERE company_id = ANY(p_company_ids) AND COALESCE(status,'ativo')='ativo'
      AND excluido_em IS NULL;
  SELECT count(*) INTO v_jobs FROM agency_jobs
    WHERE company_id = ANY(p_company_ids)
      AND COALESCE(status,'') NOT IN
        ('concluido','concluida','entregue','entregues','publicado','publicada','cancelado','cancelada','arquivado','arquivada')
      AND excluido_em IS NULL;
  SELECT COALESCE(sum(horas),0) INTO v_horas FROM agency_timesheet
    WHERE company_id = ANY(p_company_ids) AND data >= date_trunc('month', current_date)::date;
  SELECT COALESCE(sum(valor_comissao),0) INTO v_com FROM agency_comissao
    WHERE company_id = ANY(p_company_ids) AND status IN ('prevista','a_pagar');
  SELECT COALESCE(sum(valor - COALESCE(valor_pago,0)),0) INTO v_venc FROM erp_receber
    WHERE company_id = ANY(p_company_ids) AND COALESCE(status,'') <> 'pago'
      AND data_vencimento < current_date AND deleted_at IS NULL;
  v := jsonb_build_object('empty_state', false,
    'mrr', v_mrr, 'clientes_ativos', v_cli, 'jobs_andamento', v_jobs,
    'horas_mes', v_horas, 'comissao_pagar', v_com, 'receber_vencido', v_venc);
  RETURN v;
END $function$;

-- Gate check-fn-guards (Regra 1): REVOKE/GRANT na MESMA migration para a SECURITY DEFINER recriada
-- (ACL viva já é authenticated=X, service_role=X; o CREATE OR REPLACE preserva, isto apenas torna explícito no arquivo).
REVOKE ALL ON FUNCTION public.fn_pm_bi_kpis(uuid[]) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_bi_kpis(uuid[]) TO authenticated, service_role;

-- BI · "Top clientes por MRR": passa a ler a fonte única (antes: agency_clientes.fee_mensal, fonte diferente).
CREATE OR REPLACE FUNCTION public.fn_pm_bi_series(p_company_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_12m jsonb; v_margem jsonb; v_top jsonb; v_alertas jsonb;
BEGIN
  IF NOT is_admin() THEN
    p_company_ids := ARRAY(SELECT unnest(p_company_ids) INTERSECT SELECT get_user_company_ids());
  END IF;
  IF p_company_ids IS NULL OR array_length(p_company_ids,1) IS NULL THEN
    RETURN jsonb_build_object('empty_state', true); END IF;
  SELECT COALESCE(jsonb_agg(x ORDER BY x.mes), '[]'::jsonb) INTO v_12m FROM (
    SELECT to_char(m.mes,'YYYY-MM') AS mes,
      COALESCE((SELECT sum(r.valor) FROM erp_receber r
        WHERE r.company_id=ANY(p_company_ids) AND r.deleted_at IS NULL
          AND date_trunc('month', COALESCE(r.data_competencia, r.data_vencimento)) = m.mes), 0) AS valor
    FROM generate_series(date_trunc('month', current_date) - interval '11 months', date_trunc('month', current_date), interval '1 month') AS m(mes)
  ) x;
  SELECT COALESCE(jsonb_agg(y ORDER BY y.receita DESC), '[]'::jsonb) INTO v_margem FROM (
    SELECT COALESCE(cl.nome_fantasia, cl.nome) AS cliente,
      COALESCE(cl.fee_mensal,0) AS receita,
      COALESCE(ts.custo,0) AS custo,
      COALESCE(cl.fee_mensal,0) - COALESCE(ts.custo,0) AS margem
    FROM agency_clientes cl
    LEFT JOIN (SELECT j.cliente_id, sum(t.custo_total) custo FROM agency_timesheet t
               JOIN agency_jobs j ON j.id=t.job_id
               WHERE t.company_id=ANY(p_company_ids) AND j.excluido_em IS NULL GROUP BY j.cliente_id) ts ON ts.cliente_id=cl.id
    WHERE cl.company_id=ANY(p_company_ids) AND COALESCE(cl.status,'ativo')='ativo'
    ORDER BY receita DESC LIMIT 8
  ) y;
  -- Top clientes por MRR = fonte única canônica (fn_pm_mrr_canonico.por_cliente): contratos ativos recorrentes
  -- (valor da GE quando houver) agrupados por cliente. Antes vinha de agency_clientes.fee_mensal (divergente).
  v_top := COALESCE(fn_pm_mrr_canonico(p_company_ids) -> 'por_cliente', '[]'::jsonb);
  SELECT jsonb_build_object(
    'jobs_atrasados', (SELECT count(*) FROM agency_jobs
      WHERE company_id=ANY(p_company_ids) AND data_prazo < current_date
        AND COALESCE(status,'') NOT IN
          ('concluido','concluida','entregue','entregues','publicado','publicada','cancelado','cancelada','arquivado','arquivada')
        AND excluido_em IS NULL),
    'contratos_renovar_60d', (SELECT count(*) FROM erp_contratos
      WHERE company_id=ANY(p_company_ids) AND status='ativo' AND excluido_em IS NULL
        AND data_fim IS NOT NULL AND data_fim BETWEEN current_date AND current_date + 60),
    'titulos_vencidos', (SELECT count(*) FROM erp_receber
      WHERE company_id=ANY(p_company_ids) AND COALESCE(status,'')<>'pago'
        AND data_vencimento < current_date AND deleted_at IS NULL)
  ) INTO v_alertas;
  RETURN jsonb_build_object('empty_state', false, 'receita_12m', v_12m,
    'margem_clientes', v_margem, 'top_clientes', v_top, 'alertas', v_alertas);
END $function$;

-- Gate check-fn-guards (Regra 1): REVOKE/GRANT na MESMA migration para a SECURITY DEFINER recriada
-- (ACL viva já é authenticated=X, service_role=X; o CREATE OR REPLACE preserva, isto apenas torna explícito no arquivo).
REVOKE ALL ON FUNCTION public.fn_pm_bi_series(uuid[]) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_bi_series(uuid[]) TO authenticated, service_role;
