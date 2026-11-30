-- PM · painel da agência (/dashboard/pm) · indicador MRA (Margem Real Acumulada)
-- GAP do auditor em /dashboard/pm: "MRA usa receita diferente do MRR (tela × banco)".
--
-- Causa (provado no dado, RD-38): a MRA dividia o custo do mês por `receita_mes`, que vinha de
-- SUM(erp_contratos.valor_mensal) WHERE status='ativo' — TABELA, COLUNA e FILTRO diferentes do MRR
-- que o MESMO painel mostra. O MRR canônico (fn_pm_mrr_canonico / fn_pm_bi_kpis) vem de agency_contratos
-- ATIVOS e RECORRENTES, valor da GE (erp_contratos.valor_atual) quando houver, senão fee_mensal.
-- Resultado na DEMO P&M (b0700000-…-0002): base da MRA = R$ 5.698 × MRR canônico = R$ 0, custo/mês = R$ 9.756,60
-- → MRA mostrava margem negativa falsa (~ -71%) enquanto o KPI de MRR ao lado mostrava R$ 0.
--
-- Conserto (cirúrgico): a MRA passa a usar a MESMA receita canônica do MRR. Sem MRR recorrente não há
-- margem recorrente a calcular → "em cálculo" (RD-51), nunca uma margem negativa falsa. O RHT (Receita por
-- Hora Trabalhada) NÃO foi sinalizado e segue com `receita_mes` inalterado — só a MRA muda.
--
-- Aditiva/sem dado: é CREATE OR REPLACE de função de LEITURA (SECURITY DEFINER, guarda is_admin + company_id
-- preservadas). NÃO escreve em nenhuma tabela, NÃO altera linha de cliente. Para a Pdois (36b69d77-…) e qualquer
-- empresa, só muda o número exibido do indicador MRA (tradução na leitura), nunca um valor gravado.

CREATE OR REPLACE FUNCTION public.fn_pm_bi_indicadores(p_company_ids uuid[])
 RETURNS TABLE(sigla text, nome text, meta_numerica numeric, meta_unidade text, direcao_boa text, valor_calculado numeric, status_semaforo text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT is_admin() THEN
    p_company_ids := ARRAY(SELECT unnest(p_company_ids) INTERSECT SELECT get_user_company_ids());
  END IF;
  IF p_company_ids IS NULL OR array_length(p_company_ids,1) IS NULL THEN RETURN; END IF;
  RETURN QUERY
  WITH met AS (
    SELECT
      (SELECT COALESCE(sum(valor_mensal),0) FROM erp_contratos
        WHERE company_id=ANY(p_company_ids) AND status='ativo' AND excluido_em IS NULL) AS receita_mes,
      -- Receita canônica do MRR (mesma fonte do KPI do painel): agency_contratos ativos e recorrentes,
      -- valor da GE quando houver, senão fee_mensal. É a base da MRA (margem coerente com o MRR).
      (SELECT COALESCE((fn_pm_mrr_canonico(p_company_ids)->>'mrr')::numeric,0)) AS mrr_canonico,
      (SELECT COALESCE(sum(horas),0) FROM agency_timesheet
        WHERE company_id=ANY(p_company_ids) AND data >= date_trunc('month',current_date)::date) AS horas_mes,
      (SELECT COALESCE(sum(custo_total),0) FROM agency_timesheet
        WHERE company_id=ANY(p_company_ids) AND data >= date_trunc('month',current_date)::date) AS custo_mes,
      (SELECT count(*) FROM agency_jobs
        WHERE company_id=ANY(p_company_ids) AND data_entrega IS NOT NULL
          AND excluido_em IS NULL) AS jobs_entregues,
      (SELECT count(*) FROM agency_jobs
        WHERE company_id=ANY(p_company_ids) AND data_entrega IS NOT NULL
          AND data_prazo IS NOT NULL AND data_entrega <= data_prazo
          AND excluido_em IS NULL) AS jobs_prazo,
      (SELECT AVG( GREATEST(0, (current_date - data_inicio)) / 30.0 ) FROM erp_contratos
        WHERE company_id=ANY(p_company_ids) AND status='ativo' AND excluido_em IS NULL AND data_inicio IS NOT NULL) AS vida_meses
  ),
  comp AS (
    -- RHT precisa de base de apontamento real (>= 1 h no mês); senão fica "em cálculo".
    SELECT 'RHT'::text AS sigla, CASE WHEN m.horas_mes >= 1 THEN round(m.receita_mes/m.horas_mes,2) END AS valor FROM met m
    -- MRA (margem) sobre a receita canônica do MRR; exige custo apontado real (horas >= 1 e custo > 0) e MRR > 0.
    -- Sem MRR recorrente → "em cálculo" (RD-51), nunca margem negativa falsa (custo 0 também não é margem 100%).
    UNION ALL SELECT 'MRA', CASE WHEN m.horas_mes >= 1 AND m.custo_mes > 0 AND m.mrr_canonico > 0 THEN round((m.mrr_canonico-m.custo_mes)/m.mrr_canonico*100,1) END FROM met m
    UNION ALL SELECT 'OTDR', CASE WHEN m.jobs_entregues>0 THEN round(m.jobs_prazo::numeric/m.jobs_entregues*100,1) END FROM met m
    UNION ALL SELECT 'VUCB', CASE WHEN m.vida_meses IS NOT NULL THEN round(m.vida_meses,1) END FROM met m
    UNION ALL SELECT 'HSC', NULL::numeric FROM met m
    UNION ALL SELECT 'TRI', NULL::numeric FROM met m
  )
  SELECT c.sigla, c.nome, c.meta_numerica, c.meta_unidade, COALESCE(c.direcao_boa,'maior'),
    comp.valor,
    CASE
      WHEN comp.valor IS NULL THEN 'em_calculo'
      WHEN (COALESCE(c.direcao_boa,'maior')='maior' AND comp.valor >= c.meta_numerica)
        OR (c.direcao_boa='menor' AND comp.valor <= c.meta_numerica) THEN 'verde'
      WHEN (COALESCE(c.direcao_boa,'maior')='maior' AND comp.valor >= c.meta_numerica*0.8)
        OR (c.direcao_boa='menor' AND comp.valor <= c.meta_numerica*1.2) THEN 'amarelo'
      ELSE 'vermelho'
    END AS status_semaforo
  FROM area_indicadores_mestres c
  JOIN comp ON comp.sigla = c.sigla
  WHERE c.area='pm' AND c.bloco='agencia'
  ORDER BY c.sigla;
END $function$;

-- Guardas da função de leitura SECURITY DEFINER (check_fn_guards): fecha anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_pm_bi_indicadores(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_bi_indicadores(uuid[]) TO authenticated, service_role;
