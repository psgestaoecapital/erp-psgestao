-- P&M · tela 135 "Tempo medido SEM clique" (CEO 25/11) · item (2)
-- Requisito (blueprint_tela_requisito, tela 135): "Esforço medido pelas ações da pessoa no
-- sistema … ações próximas viram blocos de trabalho no job e na etapa, LIMITADOS PELA JORNADA
-- ou pelo ponto e distribuídos entre os jobs do dia." [decisão CEO 25/11 · tempo sem clique · A]
--
-- GAP (status_baseline = parcial): o teto do dia era SEMPRE o parâmetro genérico
-- `p_jornada_horas` (a tela passa 8 fixo). A regra pede o teto "pela jornada" da PESSOA —
-- e a jornada real de cada pessoa da agência já está em `agency_equipe.jornada_horas_dia`.
-- Esta fatia faz o teto usar a jornada da própria pessoa quando configurada (> 0), caindo
-- no parâmetro só quando a pessoa não tem jornada cadastrada. (O "ou pelo ponto" é o relógio
-- de ponto industrial por CPF, que não se aplica à equipe de agência — fica fora desta fatia.)
--
-- RD-26 (reúso): NÃO cria tabela, coluna, evento nem gatilho; só lê agency_equipe (já existente).
-- RD-94.1: ADITIVA no comportamento — CREATE OR REPLACE da MESMA função (mesma assinatura),
-- sem tocar RLS, grant de outra função, read-model financeiro nem dado de cliente. Quando a
-- pessoa não tem jornada cadastrada o resultado é idêntico ao de hoje (sem regressão).
-- SECURITY DEFINER + guarda de empresa (fn_agency_assert) + LGPD (só o próprio dia) mantidos.
-- REVOKE anon/PUBLIC + GRANT authenticated/service_role mantidos.
--
-- RD-38 (prova no PR): DEMO P&M b0700000-…-002, BEGIN/ROLLBACK (nada persistido). Mesmos 2
-- eventos (2 blocos = 30 min bruto) numa pessoa com jornada 0,25 h → teto aplicado, total
-- 0,25 h, jornada_origem='equipe'; a MESMA pessoa sem jornada cadastrada → sem teto, total
-- 0,5 h, jornada_origem='parametro'.
-- Code: desenvolvedor_4_g

CREATE OR REPLACE FUNCTION public.fn_pm_dia_esforco_inferido(
  p_company_id    uuid,
  p_user_id       uuid    DEFAULT NULL,      -- NULL = o próprio usuário logado
  p_data          date    DEFAULT NULL,      -- NULL = hoje (America/Sao_Paulo)
  p_janela_min    integer DEFAULT 15,        -- gap máximo entre ações do mesmo bloco
  p_jornada_horas numeric DEFAULT 8          -- teto do dia (horas) quando a pessoa não tem jornada cadastrada
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_user    uuid := COALESCE(p_user_id, auth.uid());
  v_data    date := COALESCE(p_data, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_janela  int  := GREATEST(COALESCE(p_janela_min, 15), 1);
  v_jornada_pessoa  numeric;      -- jornada cadastrada da própria pessoa (agency_equipe)
  v_jornada_efetiva numeric;      -- jornada usada no teto (pessoa > 0, senão o parâmetro)
  v_jornada_origem  text;         -- 'equipe' | 'parametro' (de onde veio o teto)
  v_teto    numeric := 0;         -- teto do dia em minutos (0 = sem teto)
  v_jobs    jsonb;
  v_total   numeric := 0;
  v_bruto   numeric := 0;
  v_teto_ok boolean := false;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  -- LGPD: só o próprio dia, exceto admin
  IF v_user IS DISTINCT FROM auth.uid() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'esforco_inferido_so_proprio_dia';
  END IF;

  -- TETO PELA JORNADA DA PRÓPRIA PESSOA (item 2): a jornada real da pessoa (agency_equipe)
  -- manda sobre o parâmetro genérico; sem jornada cadastrada, cai no parâmetro (comportamento antigo).
  SELECT e.jornada_horas_dia INTO v_jornada_pessoa
    FROM public.agency_equipe e
   WHERE e.company_id = p_company_id AND e.user_id = v_user
   LIMIT 1;
  IF COALESCE(v_jornada_pessoa, 0) > 0 THEN
    v_jornada_efetiva := v_jornada_pessoa;  v_jornada_origem := 'equipe';
  ELSE
    v_jornada_efetiva := GREATEST(COALESCE(p_jornada_horas, 8), 0);  v_jornada_origem := 'parametro';
  END IF;
  v_teto := v_jornada_efetiva * 60.0;  -- em minutos (0 = sem teto)

  WITH ev AS (
    -- comentário escrito pela pessoa no job
    SELECT c.job_id, c.criado_em AS ts
      FROM public.agency_job_comentarios c
     WHERE c.company_id = p_company_id AND c.autor_id = v_user
       AND c.excluido_em IS NULL AND c.job_id IS NOT NULL
       AND (c.criado_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data
    UNION ALL
    -- mudança de etapa/status do job feita pela pessoa
    SELECT h.job_id, h.mudou_em
      FROM public.agency_job_status_hist h
     WHERE h.company_id = p_company_id AND h.mudou_por = v_user
       AND h.job_id IS NOT NULL
       AND (h.mudou_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data
    UNION ALL
    -- início de cronômetro (ação explícita de trabalho no job)
    SELECT t.job_id, t.inicio_em
      FROM public.agency_timesheet t
     WHERE t.company_id = p_company_id AND t.user_id = v_user
       AND t.excluido_em IS NULL AND t.job_id IS NOT NULL AND t.inicio_em IS NOT NULL
       AND (t.inicio_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data
  ),
  ord AS (
    SELECT job_id, ts,
           CASE WHEN LAG(ts) OVER (PARTITION BY job_id ORDER BY ts) IS NULL
                 OR EXTRACT(EPOCH FROM (ts - LAG(ts) OVER (PARTITION BY job_id ORDER BY ts)))/60.0 > v_janela
                THEN 1 ELSE 0 END AS novo_bloco
      FROM ev
  ),
  grp AS (
    SELECT job_id, ts, SUM(novo_bloco) OVER (PARTITION BY job_id ORDER BY ts) AS bloco
      FROM ord
  ),
  blocos AS (
    -- minutos do bloco = tempo de calendário entre a 1ª e a última ação + uma janela de trabalho
    SELECT job_id, bloco,
           EXTRACT(EPOCH FROM (MAX(ts) - MIN(ts)))/60.0 + v_janela AS min_bloco,
           COUNT(*) AS eventos
      FROM grp GROUP BY job_id, bloco
  ),
  por_job AS (
    SELECT job_id, COUNT(*) AS blocos, SUM(eventos) AS eventos, SUM(min_bloco) AS min_bruto
      FROM blocos GROUP BY job_id
  )
  SELECT COALESCE(SUM(min_bruto),0) INTO v_bruto FROM por_job;

  -- teto por jornada: se o bruto passa da jornada, distribui proporcionalmente até o teto
  v_teto_ok := (v_teto > 0 AND v_bruto > v_teto);

  WITH ev AS (
    SELECT c.job_id, c.criado_em AS ts
      FROM public.agency_job_comentarios c
     WHERE c.company_id = p_company_id AND c.autor_id = v_user
       AND c.excluido_em IS NULL AND c.job_id IS NOT NULL
       AND (c.criado_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data
    UNION ALL
    SELECT h.job_id, h.mudou_em
      FROM public.agency_job_status_hist h
     WHERE h.company_id = p_company_id AND h.mudou_por = v_user
       AND h.job_id IS NOT NULL
       AND (h.mudou_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data
    UNION ALL
    SELECT t.job_id, t.inicio_em
      FROM public.agency_timesheet t
     WHERE t.company_id = p_company_id AND t.user_id = v_user
       AND t.excluido_em IS NULL AND t.job_id IS NOT NULL AND t.inicio_em IS NOT NULL
       AND (t.inicio_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data
  ),
  ord AS (
    SELECT job_id, ts,
           CASE WHEN LAG(ts) OVER (PARTITION BY job_id ORDER BY ts) IS NULL
                 OR EXTRACT(EPOCH FROM (ts - LAG(ts) OVER (PARTITION BY job_id ORDER BY ts)))/60.0 > v_janela
                THEN 1 ELSE 0 END AS novo_bloco
      FROM ev
  ),
  grp AS (
    SELECT job_id, ts, SUM(novo_bloco) OVER (PARTITION BY job_id ORDER BY ts) AS bloco FROM ord
  ),
  blocos AS (
    SELECT job_id, bloco,
           EXTRACT(EPOCH FROM (MAX(ts) - MIN(ts)))/60.0 + v_janela AS min_bloco,
           COUNT(*) AS eventos
      FROM grp GROUP BY job_id, bloco
  ),
  por_job AS (
    SELECT job_id, COUNT(*) AS blocos, SUM(eventos) AS eventos, SUM(min_bloco) AS min_bruto
      FROM blocos GROUP BY job_id
  ),
  final AS (
    SELECT pj.job_id, pj.blocos, pj.eventos,
           CASE WHEN v_teto_ok THEN pj.min_bruto * v_teto / NULLIF(v_bruto,0) ELSE pj.min_bruto END AS min_final,
           -- confiança/origem da hora (base do slice 4): timer = alta; muitos eventos = média
           CASE
             WHEN EXISTS (SELECT 1 FROM public.agency_timesheet t
                           WHERE t.company_id = p_company_id AND t.user_id = v_user
                             AND t.job_id = pj.job_id AND t.excluido_em IS NULL
                             AND (t.inicio_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data)
                  THEN 'alta'
             WHEN pj.eventos >= 3 THEN 'media'
             ELSE 'baixa'
           END AS confianca
      FROM por_job pj
  )
  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'job_id',   f.job_id,
             'numero',   j.numero,
             'titulo',   j.titulo,
             'blocos',   f.blocos,
             'eventos',  f.eventos,
             'minutos',  round(f.min_final, 1),
             'horas',    round(f.min_final/60.0, 2),
             'origem',   'inferida',
             'confianca', f.confianca
           ) ORDER BY f.min_final DESC
         ), '[]'::jsonb),
         COALESCE(SUM(f.min_final), 0)
    INTO v_jobs, v_total
    FROM final f
    JOIN public.agency_jobs j ON j.id = f.job_id AND j.company_id = p_company_id;

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', v_user,
    'data', v_data,
    'janela_min', v_janela,
    'jornada_horas', v_jornada_efetiva,   -- jornada efetivamente usada no teto
    'jornada_origem', v_jornada_origem,   -- 'equipe' (jornada da pessoa) | 'parametro'
    'teto_aplicado', v_teto_ok,
    'total_horas_inferidas', round(COALESCE(v_total,0)/60.0, 2),
    'jobs', COALESCE(v_jobs, '[]'::jsonb)
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_dia_esforco_inferido(uuid, uuid, date, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_dia_esforco_inferido(uuid, uuid, date, integer, numeric) TO authenticated, service_role;
