-- P&M · Painel 5× (06/07, fatia 1 · BASE) · produtividade por pessoa — leitura, aditiva.
-- Dá, por pessoa e no período, as MÉTRICAS BASE da produtividade (sem custo/salário):
--   • entregas_concluidas  — jobs que a pessoa é responsável, concluídos/publicados com data de entrega no período;
--   • horas_confirmadas     — horas apontadas pela pessoa (origem manual/confirmada — hora de verdade, não sugestão);
--   • horas_faturavel       — parte dessas horas em job ligado a cliente/contrato/proposta (mesma regra da tela 121);
--   • pct_faturavel         — % faturável sobre o total;
--   • entregas_por_hora     — entregas_concluidas / horas_confirmadas (base do índice vs. tempo padrão).
-- O custo/hora real da folha (#6568) e o índice contra o tempo padrão (fn_pm_tempo_padrao_entrega) entram em fatias
-- SEGUINTES, com a trava de coluna de custo (LGPD #6582/#6583) — esta fatia NÃO expõe custo nem salário.
--
-- LGPD/RLS (CEO): a pessoa vê SÓ os próprios números; o gestor (fn__mao_obra_pode_ver_individual) vê todos.
-- Guarda de empresa idêntica ao padrão PM (fn_pm_utilizacao_heatmap). SECURITY DEFINER + search_path fixo,
-- STABLE (só leitura). Nada é alterado em dado existente (RD-52/Pdois: função nova, zero escrita).

CREATE OR REPLACE FUNCTION public.fn_pm_produtividade_pessoa(
  p_company_id uuid,
  p_desde      date DEFAULT NULL,
  p_ate        date DEFAULT NULL
)
RETURNS TABLE(
  user_id             uuid,
  pessoa              text,
  cargo               text,
  setor               text,
  entregas_concluidas integer,
  horas_confirmadas   numeric,
  horas_faturavel     numeric,
  pct_faturavel       numeric,
  entregas_por_hora   numeric
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  v_ate     date := coalesce(p_ate, current_date);
  v_de      date := coalesce(p_desde, (coalesce(p_ate, current_date) - 27));  -- padrão: últimas ~4 semanas
  v_gestor  boolean;
  v_eu      uuid := auth.uid();
BEGIN
  -- guarda de empresa (service role / rotina: auth.uid() IS NULL pula a checagem, como no padrão PM)
  IF v_eu IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  IF v_de > v_ate THEN
    RETURN;
  END IF;

  -- LGPD: gestor vê todos; colaborador comum vê só a si. Rotina (auth.uid() IS NULL) vê todos.
  v_gestor := public.fn__mao_obra_pode_ver_individual(p_company_id);

  RETURN QUERY
  WITH membros AS (
    SELECT e.user_id, e.nome AS pessoa, e.cargo, e.setor
      FROM public.agency_equipe e
     WHERE e.company_id = p_company_id
       AND e.excluido_em IS NULL
       AND e.ativo IS DISTINCT FROM false
       AND e.user_id IS NOT NULL
       -- trava LGPD por linha: sem permissão de ver individual, só a própria pessoa
       AND (v_gestor OR v_eu IS NULL OR e.user_id = v_eu)
  ),
  horas AS (
    SELECT t.user_id,
           coalesce(sum(t.horas), 0) AS h_total,
           coalesce(sum(t.horas) FILTER (
             WHERE j.cliente_id IS NOT NULL OR j.contrato_id IS NOT NULL OR j.proposta_id IS NOT NULL
           ), 0) AS h_fat
      FROM public.agency_timesheet t
      JOIN public.agency_jobs j ON j.id = t.job_id
     WHERE t.company_id = p_company_id
       AND t.excluido_em IS NULL
       AND t.origem IN ('manual', 'confirmada')   -- hora de verdade; sugestão (origem sistema) não conta
       AND t.data BETWEEN v_de AND v_ate
     GROUP BY t.user_id
  ),
  entregas AS (
    SELECT j.responsavel_id AS user_id, count(*)::int AS n
      FROM public.agency_jobs j
     WHERE j.company_id = p_company_id
       AND j.excluido_em IS NULL
       AND j.responsavel_id IS NOT NULL
       AND j.status IN ('concluida', 'publicado')
       AND j.data_entrega IS NOT NULL
       AND j.data_entrega BETWEEN v_de AND v_ate
     GROUP BY j.responsavel_id
  )
  SELECT m.user_id,
         m.pessoa,
         m.cargo,
         m.setor,
         coalesce(e.n, 0)                                   AS entregas_concluidas,
         round(coalesce(h.h_total, 0), 2)                   AS horas_confirmadas,
         round(coalesce(h.h_fat, 0), 2)                     AS horas_faturavel,
         round(100 * coalesce(h.h_fat, 0)
               / nullif(coalesce(h.h_total, 0), 0), 1)      AS pct_faturavel,
         round(coalesce(e.n, 0)
               / nullif(coalesce(h.h_total, 0), 0), 3)      AS entregas_por_hora
    FROM membros m
    LEFT JOIN horas    h ON h.user_id = m.user_id
    LEFT JOIN entregas e ON e.user_id = m.user_id
   ORDER BY m.pessoa;
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_produtividade_pessoa(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_produtividade_pessoa(uuid, date, date) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_produtividade_pessoa(uuid, date, date) IS
  'P&M Painel 5× (06/07): produtividade base por pessoa (entregas, horas, faturável). LGPD: colaborador vê só a si, gestor vê todos. Sem custo/salário (fatia seguinte, gated).';
