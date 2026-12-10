-- P&M · tela 105/114 · req 94c1ffa1 — "Margem por cliente e por serviço"
-- Fecha a metade "por SERVIÇO" da margem. A tela /dashboard/pm/rentabilidade já consome
-- fn_pm_custo_por_servico e, enquanto a função não existe, esconde a seção "Margem por serviço"
-- silenciosamente. Esta migration cria a função (SÓ LEITURA — a P&M não grava financeiro).
--
-- Custo direto das etapas MEDIDAS, agrupado pelo SERVIÇO do job, no mês de p_periodo_ref:
--   custo da linha = custo_total gravado no apontamento; sem ele, horas × custo/hora da equipe (estimado).
-- Mesma régua de medição de fn_pm_rentabilidade_cliente/fn_pm_job_margem (excluido_em, confianca<>'baixa',
-- agency_etapa_medicao_config). O nome do serviço casa com o lado da receita (fn_pm_receita_por_entrega),
-- que usa COALESCE(agency_servico.nome, tipo). Honesto (RD-38): serviço com horas mas SEM custo/hora
-- (nem no apontamento, nem na equipe) entra com situacao='sem_hora' e custo "—" — nunca zero falso.
-- Guarda: fn_pm_pode_ver_margem (custo/folha é sensível) — fail-closed.

CREATE OR REPLACE FUNCTION public.fn_pm_custo_por_servico(
  p_company_id uuid,
  p_periodo_ref date DEFAULT (date_trunc('month', (CURRENT_DATE)::timestamp with time zone))::date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_mes_ini date := date_trunc('month', p_periodo_ref)::date;
  v_mes_fim date := (date_trunc('month', p_periodo_ref) + interval '1 month')::date;
  v_linhas  jsonb;
  v_custo   numeric;
  v_horas   numeric;
  v_n       integer;
BEGIN
  -- Mesma guarda de visibilidade de margem das demais telas de rentabilidade (fail-closed).
  IF NOT public.fn_pm_pode_ver_margem(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  IF p_company_id IS NULL OR p_periodo_ref IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido');
  END IF;

  WITH equipe_ch AS (
    -- custo/hora configurado da pessoa (pode vir da sugestão da folha, LGPD) — por user_id
    SELECT e.user_id, max(e.custo_hora) AS custo_hora
      FROM public.agency_equipe e
     WHERE e.company_id = p_company_id AND e.excluido_em IS NULL
       AND e.user_id IS NOT NULL AND COALESCE(e.custo_hora, 0) > 0
     GROUP BY e.user_id
  ),
  linhas AS (
    SELECT COALESCE(sv.nome, NULLIF(btrim(j.tipo), ''), '(sem serviço)') AS servico,
           j.servico_id,
           t.horas,
           CASE WHEN COALESCE(t.custo_hora, 0) > 0 THEN COALESCE(t.custo_total, 0)
                ELSE COALESCE(t.horas, 0) * COALESCE(ec.custo_hora, 0) END          AS custo_efetivo,
           (COALESCE(t.custo_hora, 0) > 0)                                           AS tem_real,
           (COALESCE(t.custo_hora, 0) = 0 AND COALESCE(ec.custo_hora, 0) > 0)        AS tem_estimado
      FROM public.agency_timesheet t
      JOIN public.agency_jobs j
        ON j.id = t.job_id AND j.company_id = p_company_id AND j.excluido_em IS NULL
      LEFT JOIN public.agency_servico sv
        ON sv.id = j.servico_id
      LEFT JOIN public.agency_etapa_medicao_config ag
        ON ag.company_id = t.company_id AND ag.cliente_id IS NULL AND ag.etapa_tipo = t.etapa_tipo
      LEFT JOIN public.agency_etapa_medicao_config cli
        ON cli.company_id = t.company_id AND cli.cliente_id = t.cliente_id AND cli.etapa_tipo = t.etapa_tipo
      LEFT JOIN equipe_ch ec
        ON ec.user_id = t.user_id
     WHERE t.company_id = p_company_id
       AND t.excluido_em IS NULL
       AND t.confianca <> 'baixa'
       AND t.data >= v_mes_ini AND t.data < v_mes_fim
       AND COALESCE(cli.medir, ag.medir, true)
  ),
  por_servico AS (
    SELECT servico,
           (array_agg(servico_id) FILTER (WHERE servico_id IS NOT NULL))[1] AS servico_id,
           round(sum(horas), 2)              AS horas,
           round(sum(custo_efetivo), 2)      AS custo,
           bool_or(tem_real)                 AS tem_real,
           bool_or(tem_estimado)             AS tem_estimado
      FROM linhas
     GROUP BY servico
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'servico_id',      servico_id,
      'servico',         servico,
      'horas',           horas,
      'custo',           custo,
      'custo_hora_medio', CASE WHEN horas > 0 THEN round(custo / horas, 2) ELSE NULL END,
      'origem_hora',     CASE WHEN tem_real AND tem_estimado THEN 'mista'
                              WHEN tem_real                   THEN 'medida'
                              WHEN tem_estimado               THEN 'manual'
                              ELSE 'indefinida' END,
      -- 'ok' quando há custo medido de verdade; sem custo/hora (custo 0) = 'sem_hora' (RD-38, nunca zero falso)
      'situacao',        CASE WHEN custo > 0 THEN 'ok' ELSE 'sem_hora' END
    ) ORDER BY custo DESC, servico), '[]'::jsonb),
    COALESCE(sum(custo) FILTER (WHERE custo > 0), 0),
    COALESCE(sum(horas), 0),
    count(*)
  INTO v_linhas, v_custo, v_horas, v_n
  FROM por_servico;

  RETURN jsonb_build_object(
    'ok',          true,
    'company_id',  p_company_id,
    'periodo_ref', v_mes_ini,
    'custo_total', round(v_custo, 2),
    'horas_total', round(v_horas, 2),
    'n_servicos',  v_n,
    'linhas',      v_linhas
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_custo_por_servico(uuid, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_custo_por_servico(uuid, date) TO authenticated;
