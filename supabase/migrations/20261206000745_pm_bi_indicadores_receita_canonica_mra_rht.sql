-- Z2 · PRIORIDADE 05b — MRA/RHT do BI da Agência usavam receita ERRADA
--
-- Causa-raiz (RD-38, conferido tela × banco na DEMO P&M b0700000-…0002):
--   fn_pm_bi_indicadores calculava receita_mes = sum(erp_contratos.valor_mensal ativo) = R$ 5.698,
--   mas o MRR canônico da MESMA tela (fn_pm_mrr_canonico, sobre agency_contratos ativo/recorrente) = R$ 17.300.
--   => MRA = (5.698 − 9.006,75)/5.698 = −58,1% (impossível: "Margem por cliente" positiva em 7/8),
--      RHT = 5.698/127,65 = 44,6.
--
-- Fix (aditivo de comportamento, assinatura intacta — CREATE OR REPLACE):
--   1) receita de MRA e RHT passa a vir da MESMA fonte canônica do MRR (agency_contratos ativo/recorrente,
--      valorado por erp_contratos.valor_atual > agency_contratos.fee_mensal), igual a fn_pm_mrr_canonico.
--   2) custo/horas só de horas CONFIRMADAS = medidas e não excluídas, consistente com fn_pm_job_custos
--      (excluido_em IS NULL + régua `medir`: cliente > agência > padrão true). Soft-deletado/não-medido não conta.
--
-- Prova (RD-38) na DEMO P&M b0700000-0000-4000-a000-000000000002:
--   receita canônica = 17.300 (6 contratos) · horas medidas = 127,65 · custo medido = 9.006,75
--   RHT = 17.300/127,65 = 135,53 · MRA = (17.300 − 9.006,75)/17.300×100 = +47,9% (coerente com margem/cliente positiva)
--
-- Sensível (núcleo P&M, CREATE OR REPLACE de função viva, indicador financeiro) → revisao-eng-chefe.
-- Assinatura e ACL preservadas (SECURITY DEFINER, search_path=public, EXECUTE já concedido).
--
-- Reconciliação com #6595 (revisor 29/11): esta versão é o SUPERSET combinado de fn_pm_bi_indicadores —
--   receita canônica + régua `medir`/`excluido_em` (desta PR) E o filtro aditivo da #6595
--   `confianca <> 'baixa'` em horas_mes/custo_mes (sugestão de relógio não confirmada não conta no custo/margem).
--   Uso COALESCE(confianca,'manual') p/ não excluir apontamento legado/manual sem confiança (NULL-safe).
--   Prova RD-38 (DEMO P&M …0002, mês corrente): 1661 linhas medidas, todas confianca='alta' ⇒ o filtro
--   não muda o número hoje (horas 127,68 · custo 9.008,10 · RHT 135,5 · MRA +47,9%); protege quando surgirem 'baixa'.
-- check_fn_guards: REVOKE/GRANT explícitos ao fim (espelha a ACL viva: authenticated/service_role, sem anon).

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
      -- receita canônica (mesma régua de fn_pm_mrr_canonico): agency_contratos ativo/recorrente,
      -- valorado por erp_contratos.valor_atual quando vinculado, senão fee_mensal.
      (SELECT COALESCE(sum(
                CASE WHEN c.erp_contrato_id IS NOT NULL
                     THEN COALESCE(gc.valor_atual, c.fee_mensal, 0)
                     ELSE COALESCE(c.fee_mensal, 0) END
              ),0)
         FROM agency_contratos c
         LEFT JOIN erp_contratos gc ON gc.id = c.erp_contrato_id
        WHERE c.company_id = ANY(p_company_ids)
          AND c.status = 'ativo' AND c.tipo = 'recorrente') AS receita_mes,
      -- horas confirmadas = medidas e não excluídas (consistente com fn_pm_job_custos)
      (SELECT COALESCE(sum(t.horas),0)
         FROM agency_timesheet t
         LEFT JOIN agency_etapa_medicao_config ag
           ON ag.company_id = t.company_id AND ag.cliente_id IS NULL AND ag.etapa_tipo = t.etapa_tipo
         LEFT JOIN agency_etapa_medicao_config cli
           ON cli.company_id = t.company_id AND cli.cliente_id = t.cliente_id AND cli.etapa_tipo = t.etapa_tipo
        WHERE t.company_id = ANY(p_company_ids)
          AND t.excluido_em IS NULL
          AND t.data >= date_trunc('month',current_date)::date
          AND COALESCE(cli.medir, ag.medir, true)
          AND COALESCE(t.confianca,'manual') <> 'baixa') AS horas_mes,
      (SELECT COALESCE(sum(t.custo_total),0)
         FROM agency_timesheet t
         LEFT JOIN agency_etapa_medicao_config ag
           ON ag.company_id = t.company_id AND ag.cliente_id IS NULL AND ag.etapa_tipo = t.etapa_tipo
         LEFT JOIN agency_etapa_medicao_config cli
           ON cli.company_id = t.company_id AND cli.cliente_id = t.cliente_id AND cli.etapa_tipo = t.etapa_tipo
        WHERE t.company_id = ANY(p_company_ids)
          AND t.excluido_em IS NULL
          AND t.data >= date_trunc('month',current_date)::date
          AND COALESCE(cli.medir, ag.medir, true)
          AND COALESCE(t.confianca,'manual') <> 'baixa') AS custo_mes,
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
    -- MRA (margem) exige custo apontado real (horas >= 1 e custo > 0); custo 0 não é margem 100%, é falta de dado.
    UNION ALL SELECT 'MRA', CASE WHEN m.horas_mes >= 1 AND m.custo_mes > 0 AND m.receita_mes > 0 THEN round((m.receita_mes-m.custo_mes)/m.receita_mes*100,1) END FROM met m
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

-- ACL explícita (check_fn_guards): espelha a concessão viva, sem anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_pm_bi_indicadores(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_bi_indicadores(uuid[]) TO authenticated, service_role;
