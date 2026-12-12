-- P&M · tela 105 Painel · req 864fdedb: MRA (margem de rentabilidade da agência) POR CLIENTE.
-- Hoje o MRA é um número único da agência no BI (fn_pm_bi_indicadores). O gráfico "Margem por cliente"
-- usava agency_clientes.fee_mensal como receita — divergente da régua canônica do MRR (#6640), que
-- valoriza pelos agency_contratos ativos/recorrentes (erp_contratos.valor_atual quando vinculado, senão
-- fee_mensal). Esta migration recria fn_pm_bi_series para que o bloco margem_clientes:
--   1) use a MESMA receita canônica da #6640 (agency_contratos ativo+recorrente, por cliente);
--   2) exponha margem_pct = MRA por cliente = (receita − custo)/receita×100 (NULL quando receita = 0 — RD-38,
--      nunca 100% falso por falta de dado);
--   3) só liste clientes com sinal (receita canônica > 0 ou custo apontado > 0).
-- O custo por cliente segue a mesma fonte de antes (horas apontadas nos jobs do cliente). Aditiva:
-- só CREATE OR REPLACE da função + atualização da ajuda "?" da tela; nenhuma estrutura alterada.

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
  -- Margem por cliente: receita CANÔNICA (mesma régua do MRR/#6640) − custo apontado; MRA por cliente = margem/receita.
  SELECT COALESCE(jsonb_agg(y ORDER BY y.receita DESC), '[]'::jsonb) INTO v_margem FROM (
    SELECT COALESCE(cl.nome_fantasia, cl.nome) AS cliente,
      COALESCE(rev.receita,0) AS receita,
      COALESCE(ts.custo,0) AS custo,
      COALESCE(rev.receita,0) - COALESCE(ts.custo,0) AS margem,
      CASE WHEN COALESCE(rev.receita,0) > 0
           THEN round((COALESCE(rev.receita,0) - COALESCE(ts.custo,0)) / rev.receita * 100, 1)
           END AS margem_pct
    FROM agency_clientes cl
    LEFT JOIN (
      SELECT c.cliente_id,
             sum(CASE WHEN c.erp_contrato_id IS NOT NULL
                      THEN COALESCE(gc.valor_atual, c.fee_mensal, 0)
                      ELSE COALESCE(c.fee_mensal, 0) END) AS receita
        FROM agency_contratos c
        LEFT JOIN erp_contratos gc ON gc.id = c.erp_contrato_id
       WHERE c.company_id=ANY(p_company_ids) AND c.status='ativo' AND c.tipo='recorrente'
       GROUP BY c.cliente_id
    ) rev ON rev.cliente_id = cl.id
    LEFT JOIN (SELECT j.cliente_id, sum(t.custo_total) custo FROM agency_timesheet t
               JOIN agency_jobs j ON j.id=t.job_id
               WHERE t.company_id=ANY(p_company_ids) AND j.excluido_em IS NULL GROUP BY j.cliente_id) ts ON ts.cliente_id=cl.id
    WHERE cl.company_id=ANY(p_company_ids) AND COALESCE(cl.status,'ativo')='ativo'
      AND (COALESCE(rev.receita,0) > 0 OR COALESCE(ts.custo,0) > 0)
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

-- ACL explícita (check_fn_guards): espelha a concessão viva, sem anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_pm_bi_series(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_bi_series(uuid[]) TO authenticated, service_role;

-- Ajuda "?" (RD-95): o gráfico agora mostra também o MRA por cliente e usa a receita canônica.
UPDATE public.erp_ajuda_campo
   SET rotulo = 'Margem por cliente e MRA',
       para_que_serve = 'Receita canônica do cliente (fee dos contratos ativos recorrentes, a mesma régua do MRR) menos o custo das horas apontadas nos jobs dele. Mostra também o MRA por cliente (margem ÷ receita). Verde = lucro, vermelho = prejuízo.'
 WHERE chave = 'pm.painel.grafico_margem';
