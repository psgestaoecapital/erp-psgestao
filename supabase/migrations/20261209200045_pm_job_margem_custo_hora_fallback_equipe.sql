-- P&M · tela 114 (Margem por job) · Z2 req 2db24f09 — custo/hora REAL (fatia: fallback equipe)
--
-- PROBLEMA (RD-38, DEMO P&M b0700000-0000-4000-a000-000000000002):
--   238 apontamentos de agency_timesheet estao SEM custo_hora gravado (custo_total = 0), entao as horas
--   daquelas pessoas entram na margem do job custando R$ 0 — a margem fica SUPERESTIMADA (lucro ilusorio).
--   Prova: sum(custo_total) = 22.519,55 ; com o fallback = 22.626,65 (+107,10 das 238 linhas).
--
-- CORRECAO: quando o apontamento NAO tem custo_hora proprio, o custo da hora cai para o custo/hora
--   configurado da pessoa na equipe (agency_equipe.custo_hora, mesma empresa, por user_id). Esse custo/hora
--   da equipe ja e alimentado "sem digitar" pela sugestao da folha (fn_pm_equipe_folha_sugestao, LGPD) quem
--   ve salario aceita com 1 clique. Assim nenhuma hora medida fica custando zero quando ja existe a tarifa.
--
--   custo da hora efetivo do apontamento = COALESCE(custo gravado no apontamento, custo/hora da equipe, 0)
--
-- Aditivo ao JSON (sem quebrar consumidores): por job, 'custo_horas_estimado' (parcela vinda do fallback)
--   e 'custo_horas_tem_estimativa'. 'tem_custo_hora' segue significando "tem custo gravado no apontamento".
--
-- SENSIVEL: CREATE OR REPLACE de funcao financeira existente -> label revisao-eng-chefe + MERGE AUTORIZADO.
--   NAO toca salario diretamente (agency_equipe.custo_hora e config operacional, nao folha): sem LGPD nova,
--   funcao permanece STABLE SECURITY DEFINER, mesma guarda de empresa.
-- PROXIMA FATIA (nao nesta PR): ultimo fallback = custo/hora derivado da folha direto no calculo
--   (precisa do desenho de registro de acesso LGPD + seed de folha_competencia na DEMO P&M para provar).

CREATE OR REPLACE FUNCTION public.fn_pm_job_margem(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_jobs       jsonb := '[]'::jsonb;
  v_nv_n       integer := 0;
  v_nv_valor   numeric := 0;
  v_midia_tot  numeric := 0;
  v_mes_ini    date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo'))::date;
  v_mes_fim    date := (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')) + interval '1 month' - interval '1 day')::date;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH equipe_ch AS (
    -- custo/hora configurado da pessoa na equipe (ja pode vir da sugestao da folha, LGPD) — por user_id
    SELECT e.user_id, max(e.custo_hora) AS custo_hora
      FROM public.agency_equipe e
     WHERE e.company_id = p_company_id AND e.excluido_em IS NULL
       AND e.user_id IS NOT NULL AND COALESCE(e.custo_hora, 0) > 0
     GROUP BY e.user_id
  ),
  medido AS (
    SELECT t.job_id, t.horas, t.custo_hora, t.custo_total,
           COALESCE(cli.medir, ag.medir, true) AS medir,
           -- custo efetivo da linha: usa o gravado; sem ele, estima pelo custo/hora da equipe
           CASE WHEN COALESCE(t.custo_hora, 0) > 0 THEN COALESCE(t.custo_total, 0)
                ELSE COALESCE(t.horas, 0) * COALESCE(ec.custo_hora, 0) END AS custo_efetivo,
           CASE WHEN COALESCE(t.custo_hora, 0) > 0 THEN 0
                ELSE COALESCE(t.horas, 0) * COALESCE(ec.custo_hora, 0) END AS custo_estimado
      FROM public.agency_timesheet t
      LEFT JOIN public.agency_etapa_medicao_config ag
        ON ag.company_id = t.company_id AND ag.cliente_id IS NULL AND ag.etapa_tipo = t.etapa_tipo
      LEFT JOIN public.agency_etapa_medicao_config cli
        ON cli.company_id = t.company_id AND cli.cliente_id = t.cliente_id AND cli.etapa_tipo = t.etapa_tipo
      LEFT JOIN equipe_ch ec
        ON ec.user_id = t.user_id
     WHERE t.company_id = p_company_id AND t.excluido_em IS NULL
  ),
  horas AS (
    SELECT m.job_id,
           sum(m.horas)                             AS horas,
           sum(m.custo_efetivo)                     AS custo_horas,
           sum(m.custo_estimado)                    AS custo_horas_estimado,
           bool_or(COALESCE(m.custo_hora, 0) > 0)   AS tem_custo_hora,
           bool_or(m.custo_estimado > 0)            AS tem_estimativa
      FROM medido m
     WHERE m.medir
     GROUP BY m.job_id
  ),
  evt AS (
    SELECT e.job_id, sum(COALESCE(p.valor, p.valor_pago, 0)) AS terceiros_evento
      FROM public.agency_eventos e
      JOIN public.agency_evento_pagar ep ON ep.evento_id = e.id AND ep.company_id = e.company_id
      JOIN public.erp_pagar p            ON p.id = ep.lancamento_id AND p.deleted_at IS NULL
     WHERE e.company_id = p_company_id AND e.excluido_em IS NULL AND e.job_id IS NOT NULL
     GROUP BY e.job_id
  ),
  vinc AS (
    SELECT v.job_id, sum(v.valor_rateado) AS terceiros_vinculados
      FROM public.agency_job_custo_vinculo v
     WHERE v.company_id = p_company_id
     GROUP BY v.job_id
  ),
  -- mídia: títulos de PI autorizado, por job
  midia AS (
    SELECT pi.job_id, sum(p.valor) AS midia
      FROM public.agency_pi pi
      JOIN public.erp_pagar p ON p.id = pi.pagar_id AND p.deleted_at IS NULL AND p.status <> 'cancelado'
     WHERE pi.company_id = p_company_id AND pi.job_id IS NOT NULL
       AND pi.situacao = 'autorizado' AND pi.excluido_em IS NULL
     GROUP BY pi.job_id
  ),
  jobs AS (
    SELECT j.id AS job_id,
           COALESCE(h.horas, 0)                 AS horas,
           COALESCE(h.custo_horas, 0)           AS custo_horas,
           COALESCE(h.custo_horas_estimado, 0)  AS custo_horas_estimado,
           COALESCE(h.tem_custo_hora, false)    AS tem_custo_hora,
           COALESCE(h.tem_estimativa, false)    AS tem_estimativa,
           COALESCE(e.terceiros_evento, 0)      AS terceiros_evento,
           COALESCE(vc.terceiros_vinculados, 0) AS terceiros_vinculados,
           COALESCE(md.midia, 0)                AS midia
      FROM public.agency_jobs j
      LEFT JOIN horas h  ON h.job_id  = j.id
      LEFT JOIN evt   e  ON e.job_id  = j.id
      LEFT JOIN vinc  vc ON vc.job_id = j.id
      LEFT JOIN midia md ON md.job_id = j.id
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND (h.job_id IS NOT NULL OR e.job_id IS NOT NULL OR vc.job_id IS NOT NULL OR md.job_id IS NOT NULL)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'job_id',                     job_id,
           'horas',                      round(horas, 2),
           'custo_horas',                round(custo_horas, 2),
           'custo_horas_estimado',       round(custo_horas_estimado, 2),
           'custo_horas_tem_estimativa', tem_estimativa,
           'tem_custo_hora',             tem_custo_hora,
           'terceiros_evento',           round(terceiros_evento, 2),
           'terceiros_vinculados',       round(terceiros_vinculados, 2),
           'midia',                      round(midia, 2),
           'custo_total',                round(custo_horas + terceiros_evento + terceiros_vinculados + midia, 2)
         ) ORDER BY (custo_horas + terceiros_evento + terceiros_vinculados + midia) DESC, job_id), '[]'::jsonb)
    INTO v_jobs
    FROM jobs;

  -- mídia total da empresa (PIs autorizados, com ou sem job)
  SELECT COALESCE(sum(p.valor), 0) INTO v_midia_tot
    FROM public.agency_pi pi
    JOIN public.erp_pagar p ON p.id = pi.pagar_id AND p.deleted_at IS NULL AND p.status <> 'cancelado'
   WHERE pi.company_id = p_company_id AND pi.situacao = 'autorizado' AND pi.excluido_em IS NULL;

  -- "custo de terceiros NÃO vinculado no mês": exclui o que já é mídia de PI com job (evita contagem dupla)
  SELECT count(*), COALESCE(sum(COALESCE(p.valor, p.valor_pago, 0)), 0)
    INTO v_nv_n, v_nv_valor
    FROM public.erp_pagar p
   WHERE p.company_id = p_company_id
     AND p.deleted_at IS NULL
     AND COALESCE(p.data_competencia, p.data_vencimento, p.data_emissao) BETWEEN v_mes_ini AND v_mes_fim
     AND NOT EXISTS (SELECT 1 FROM public.agency_job_custo_vinculo v WHERE v.pagar_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.agency_evento_pagar ep WHERE ep.lancamento_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.agency_pi pi
                      WHERE pi.pagar_id = p.id AND pi.job_id IS NOT NULL
                        AND pi.situacao = 'autorizado' AND pi.excluido_em IS NULL);

  RETURN jsonb_build_object(
    'ok',                true,
    'company_id',        p_company_id,
    'midia',             jsonb_build_object('disponivel', true, 'valor', round(v_midia_tot, 2)),
    'nao_vinculado_mes', jsonb_build_object('n', v_nv_n, 'valor', round(v_nv_valor, 2),
                                            'periodo', jsonb_build_object('ini', v_mes_ini, 'fim', v_mes_fim)),
    'jobs',              v_jobs
  );
END
$function$;

-- Guarda de função (check_fn_guards): CREATE OR REPLACE de função SECURITY DEFINER exige REVOKE anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_pm_job_margem(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_margem(uuid) TO authenticated, service_role;
