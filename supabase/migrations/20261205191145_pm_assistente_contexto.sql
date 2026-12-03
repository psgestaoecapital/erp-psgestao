-- P&M · tela 125 (/dashboard/pm/bot) · req 660e89e8 (ausente) — ASSISTENTE em linguagem natural sobre os dados da
-- operação (jobs, horas, margem). Esta é a PRIMEIRA fatia: o CONTEXTO operacional honesto que o assistente lê para
-- responder. Sem contexto do dado, qualquer assistente inventa; aqui o número que o assistente usa é EXATAMENTE o da
-- operação (RD-38).
--
-- O que a função devolve (somente leitura, agregado, sem dado pessoa a pessoa):
--   • jobs: total (não excluídos), em aberto (fora de concluída/publicado/cancelado), atrasados (prazo vencido e ainda
--     em aberto) e a contagem por status;
--   • horas: estimadas e realizadas dos jobs + horas medidas no timesheet (mesma régua do custo);
--   • financeiro: SÓ quando o usuário pode ver margem (fn_pm_pode_ver_margem — a MESMA guarda da tela de margem).
--     receita_prevista = Σ valor_job; custo_apurado = Σ custo_total de fn_pm_job_margem (reconciliável com a tela de
--     margem, RD-38); margem_valor e margem_pct derivados. Sem permissão → financeiro.visivel = false, sem número.
--
-- RD-38 (prova na DEMO P&M b0700000-…-002, 03/12): jobs_total=76, jobs_abertos=63, jobs_atrasados=23,
--   por_status={nao_iniciada:31, em_producao:19, em_aprovacao:8, concluida:8, publicado:5, aguardando:5},
--   horas_estimadas=334.00, horas_realizadas=270.75, horas_timesheet=297.68,
--   receita_prevista=35265.30, custo_apurado=19228.25 → margem_valor=16037.05 (45.5%).
--
-- SEGURANÇA: SECURITY DEFINER, STABLE, search_path fixo. Guarda de empresa fail-closed (membro da empresa ou admin),
-- a MESMA régua de fn_pm_job_margem/fn_pm_job_custos. Margem/custo só sob fn_pm_pode_ver_margem (GRANT por papel).
-- REVOKE anon/PUBLIC (LGPD: expõe receita/custo de cliente). ADITIVA e IDEMPOTENTE: cria função NOVA, nada é alterado
-- em dado de cliente, financeiro, permissão nem fn_demo_reset. Code: auditor_pdca_2.

CREATE OR REPLACE FUNCTION public.fn_pm_assistente_contexto(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_hoje            date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_fechados        text[] := ARRAY['concluida', 'concluido', 'publicado', 'cancelado'];
  v_jobs_total      integer := 0;
  v_jobs_abertos    integer := 0;
  v_jobs_atrasados  integer := 0;
  v_por_status      jsonb := '{}'::jsonb;
  v_horas_est       numeric := 0;
  v_horas_real      numeric := 0;
  v_horas_ts        numeric := 0;
  v_pode_margem     boolean := false;
  v_financeiro      jsonb;
  v_receita         numeric := 0;
  v_custo           numeric := 0;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_job_margem/fn_pm_job_custos: membro da empresa ou admin (fail-closed)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- (1) jobs: total, em aberto, atrasados e contagem por status (unaccent dispensável: status é vocabulário fixo)
  SELECT
    count(*),
    count(*) FILTER (WHERE lower(coalesce(j.status, '')) <> ALL (v_fechados)),
    count(*) FILTER (WHERE j.data_prazo IS NOT NULL AND j.data_prazo < v_hoje
                       AND lower(coalesce(j.status, '')) <> ALL (v_fechados)),
    coalesce(round(sum(j.horas_estimadas), 2), 0),
    coalesce(round(sum(j.horas_realizadas), 2), 0)
    INTO v_jobs_total, v_jobs_abertos, v_jobs_atrasados, v_horas_est, v_horas_real
    FROM public.agency_jobs j
   WHERE j.company_id = p_company_id AND j.excluido_em IS NULL;

  SELECT coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) INTO v_por_status
    FROM (
      SELECT coalesce(nullif(trim(status), ''), '(sem status)') AS status, count(*) AS n
        FROM public.agency_jobs
       WHERE company_id = p_company_id AND excluido_em IS NULL
       GROUP BY 1
    ) s;

  -- (2) horas medidas no timesheet (mesma régua de custo da tela de margem)
  SELECT coalesce(round(sum(horas), 2), 0) INTO v_horas_ts
    FROM public.agency_timesheet
   WHERE company_id = p_company_id AND excluido_em IS NULL;

  -- (3) financeiro: só quem pode ver margem (fn_pm_pode_ver_margem — guarda da tela de margem)
  v_pode_margem := public.fn_pm_pode_ver_margem(p_company_id);
  IF v_pode_margem THEN
    SELECT coalesce(round(sum(valor_job), 2), 0) INTO v_receita
      FROM public.agency_jobs
     WHERE company_id = p_company_id AND excluido_em IS NULL;

    -- custo apurado = Σ custo_total de fn_pm_job_margem (reconciliável com a tela de margem, RD-38)
    SELECT coalesce(round(sum((x->>'custo_total')::numeric), 2), 0) INTO v_custo
      FROM jsonb_array_elements(public.fn_pm_job_margem(p_company_id)->'jobs') x;

    v_financeiro := jsonb_build_object(
      'visivel',          true,
      'receita_prevista', v_receita,
      'custo_apurado',    v_custo,
      'margem_valor',     round(v_receita - v_custo, 2),
      'margem_pct',       CASE WHEN v_receita > 0 THEN round((v_receita - v_custo) / v_receita * 100, 1) ELSE NULL END
    );
  ELSE
    v_financeiro := jsonb_build_object('visivel', false);
  END IF;

  RETURN jsonb_build_object(
    'ok',         true,
    'company_id', p_company_id,
    'gerado_em',  now(),
    'jobs', jsonb_build_object(
      'total',      v_jobs_total,
      'abertos',    v_jobs_abertos,
      'atrasados',  v_jobs_atrasados,
      'por_status', v_por_status
    ),
    'horas', jsonb_build_object(
      'estimadas',  v_horas_est,
      'realizadas', v_horas_real,
      'timesheet',  v_horas_ts
    ),
    'financeiro', v_financeiro
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_assistente_contexto(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_assistente_contexto(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_assistente_contexto(uuid) IS
  'P&M tela 125 req 660e89e8: contexto operacional honesto (jobs/horas/margem) que o assistente lê para responder. '
  'Somente leitura; guarda de empresa fail-closed; margem só sob fn_pm_pode_ver_margem.';
