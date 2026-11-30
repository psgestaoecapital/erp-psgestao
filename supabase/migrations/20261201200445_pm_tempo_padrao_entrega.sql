-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11) — PRIORIDADE 05/07: TEMPO PADRÃO POR TIPO DE ENTREGA.
-- Eng. Chefe (caixa desenvolvimento, 29/11): "Para cada tipo de entrega/serviço da empresa: mediana e
-- faixa (P25–P75) das horas confirmadas por entrega concluída nas últimas 4 semanas. Mínimo de 5 entregas;
-- abaixo disso, 'dados insuficientes'. Mostrar no cartão do job 'padrão 3h10 (2h40–3h50)' e alerta quando o
-- job passa de 80% do padrão; na proposta/fee, sugestão de horas por item. Só leitura, função STABLE."
--
-- O QUE ENTREGA (ADITIVO): função NOVA de LEITURA fn_pm_tempo_padrao_entrega. Nenhuma função/coluna existente
-- muda. O fio no cartão do job e na proposta/fee (front) vem em PR de tela separada (regra CEO 29/11: banco
-- numa PR, tela em outra) — esta PR entrega só o número.
--
-- DEFINIÇÕES (RD-38, levantadas no banco):
--   • "tipo de entrega/serviço" = agency_jobs.servico_id → agency_servico.nome (na DEMO, 67/67 jobs têm
--     servico_id e só 15 têm o texto livre j.tipo); fallback para NULLIF(j.tipo,'') e, por fim, '(sem tipo)'.
--   • "entrega concluída" = job com data_entrega preenchida (entregue).
--   • "últimas 4 semanas" = data_entrega >= current_date − p_semanas*7 (padrão 4 semanas).
--   • "horas confirmadas por entrega" = soma por job das horas de agency_timesheet CONFIRMADAS, isto é
--     origem IN ('manual','confirmada') — exclui as sugestões não confirmadas do relógio
--     (origem 'sistema'/confiança 'baixa' e 'conector'/'media'), conforme a guarda do relógio.
--   • só entram entregas com horas confirmadas > 0; a mediana e a faixa (P25–P75) são por servico/tipo.
--   • "Mínimo de 5 entregas": com n < 5, as estatísticas voltam NULL e suficiente = false (dados insuficientes).
--
-- SEGURANÇA: STABLE SECURITY DEFINER, guarda de empresa (membro ou admin) idêntica à fn_pm_job_custo_base_resumo.
-- Agregado por tipo de entrega (não é dado individual de pessoa). REVOKE anon/public, GRANT authenticated.
-- Code: auditor_pdca_2

CREATE OR REPLACE FUNCTION public.fn_pm_tempo_padrao_entrega(
  p_company_id uuid,
  p_servico_id uuid DEFAULT NULL::uuid,
  p_semanas    int  DEFAULT 4
)
RETURNS TABLE(
  servico_id    uuid,
  tipo          text,
  n_entregas    integer,
  mediana_horas numeric,
  p25_horas     numeric,
  p75_horas     numeric,
  suficiente    boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH guard AS (
    -- só libera a empresa se o chamador for membro dela (ou admin)
    SELECT 1 WHERE (p_company_id IN (SELECT get_user_company_ids())) OR is_admin()
  ),
  entregas AS (
    SELECT j.id,
           j.servico_id,
           COALESCE(s.nome, NULLIF(j.tipo, ''), '(sem tipo)') AS tipo,
           COALESCE(SUM(t.horas) FILTER (
             WHERE t.origem IN ('manual','confirmada') AND t.excluido_em IS NULL
           ), 0) AS horas
      FROM public.agency_jobs j
      LEFT JOIN public.agency_servico  s ON s.id = j.servico_id
      LEFT JOIN public.agency_timesheet t ON t.job_id = j.id AND t.company_id = j.company_id
     WHERE EXISTS (SELECT 1 FROM guard)
       AND j.company_id = p_company_id
       AND j.excluido_em IS NULL
       AND j.data_entrega IS NOT NULL
       AND j.data_entrega >= (current_date - (GREATEST(COALESCE(p_semanas, 4), 1) * 7) * interval '1 day')::date
       AND (p_servico_id IS NULL OR j.servico_id = p_servico_id)
     GROUP BY j.id, j.servico_id, COALESCE(s.nome, NULLIF(j.tipo, ''), '(sem tipo)')
    HAVING COALESCE(SUM(t.horas) FILTER (
             WHERE t.origem IN ('manual','confirmada') AND t.excluido_em IS NULL
           ), 0) > 0   -- só entrega com hora confirmada vira amostra
  )
  SELECT e.servico_id,
         e.tipo,
         COUNT(*)::int AS n_entregas,
         CASE WHEN COUNT(*) >= 5
              THEN round((percentile_cont(0.5)  WITHIN GROUP (ORDER BY e.horas))::numeric, 2) END AS mediana_horas,
         CASE WHEN COUNT(*) >= 5
              THEN round((percentile_cont(0.25) WITHIN GROUP (ORDER BY e.horas))::numeric, 2) END AS p25_horas,
         CASE WHEN COUNT(*) >= 5
              THEN round((percentile_cont(0.75) WITHIN GROUP (ORDER BY e.horas))::numeric, 2) END AS p75_horas,
         (COUNT(*) >= 5) AS suficiente
    FROM entregas e
   GROUP BY e.servico_id, e.tipo
   ORDER BY e.tipo;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_tempo_padrao_entrega(uuid, uuid, int) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_tempo_padrao_entrega(uuid, uuid, int) TO authenticated;

COMMENT ON FUNCTION public.fn_pm_tempo_padrao_entrega(uuid, uuid, int) IS
  'P&M tempo padrão por tipo de entrega: para cada servico/tipo, mediana e faixa (P25–P75) das horas CONFIRMADAS (origem manual/confirmada) por entrega concluída (data_entrega preenchida) nas últimas p_semanas semanas (padrão 4). Mínimo de 5 entregas; abaixo disso as estatísticas voltam NULL e suficiente=false. STABLE, guarda de empresa.';
