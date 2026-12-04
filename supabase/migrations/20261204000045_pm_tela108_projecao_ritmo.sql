-- P&M · tela 108 (IA preditiva) · requisito db94c1ef
-- "Projeção pelo ritmo atual de horas e entregas × contratado: no prazo / risco / vai estourar,
--  com data prevista e margem."
--
-- Função de LEITURA PURA (RD-38) que, por job ATIVO com prazo e horas estimadas, projeta a data de
-- conclusão a partir do ritmo atual de horas (horas realizadas ÷ dias decorridos desde o início) e
-- classifica em no_prazo / risco / vai_estourar, trazendo também a margem prevista.
-- 100% aditiva: cria uma função nova, não toca tabela nem linha existente. Escopo por company_id.
-- Fronteira financeira preservada: só LÊ custo/valor do job (fn_pm_job_custos), não grava financeiro.
-- Code: aud8claudeps.

CREATE OR REPLACE FUNCTION public.fn_pm_projecao_ritmo(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_lista jsonb; v_resumo jsonb;
BEGIN
  -- Guarda de empresa (mesmo padrão de fn_pm_previsoes): usuário logado só vê a própria empresa.
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH j AS (
    SELECT jb.id, jb.titulo, jb.status, jb.data_inicio, jb.data_prazo, jb.responsavel_nome,
           COALESCE(jb.horas_estimadas, 0) AS he, COALESCE(jb.horas_realizadas, 0) AS hr,
           COALESCE(jb.valor_job, 0) AS vj, COALESCE(jb.custo_estimado, 0) AS ce
      FROM public.agency_jobs jb
     WHERE jb.company_id = p_company_id
       AND jb.excluido_em IS NULL
       AND jb.status NOT IN ('concluida','publicado','entregue','finalizado','cancelado','arquivado')
       AND jb.data_prazo IS NOT NULL
       AND jb.horas_estimadas > 0
  ), custos AS (
    SELECT c.job_id, sum(c.custo_total) AS custo_real
      FROM public.fn_pm_job_custos(p_company_id) c
      JOIN j ON j.id = c.job_id
     GROUP BY c.job_id
  ), calc AS (
    SELECT j.*,
           COALESCE(cu.custo_real, 0) AS custo_real,
           GREATEST(j.he - j.hr, 0) AS horas_restantes,
           CASE WHEN j.data_inicio IS NOT NULL AND j.data_inicio <= current_date
                THEN GREATEST((current_date - j.data_inicio), 1) ELSE NULL END AS dias_decorridos
      FROM j LEFT JOIN custos cu ON cu.job_id = j.id
  ), proj AS (
    SELECT c.*,
           CASE WHEN c.dias_decorridos IS NOT NULL AND c.hr > 0
                THEN round(c.hr::numeric / c.dias_decorridos, 2) ELSE NULL END AS ritmo_dia,
           round(c.hr / c.he * 100) AS progresso_pct,
           CASE WHEN c.vj > 0
                THEN round((c.vj - GREATEST(c.ce, c.custo_real)) / c.vj * 100) ELSE NULL END AS margem_pct
      FROM calc c
  ), fim AS (
    SELECT p.*,
           CASE
             WHEN p.horas_restantes = 0 THEN current_date                       -- horas já cumpridas
             WHEN p.ritmo_dia IS NULL OR p.ritmo_dia = 0 THEN NULL               -- sem ritmo: não projeta
             ELSE current_date + CEIL(p.horas_restantes / p.ritmo_dia)::int
           END AS data_prevista
      FROM proj p
  ), classif AS (
    SELECT f.*,
           CASE
             WHEN f.data_prevista IS NULL THEN 'sem_ritmo'
             WHEN f.data_prevista <= f.data_prazo THEN 'no_prazo'
             WHEN f.data_prevista <= f.data_prazo
                  + GREATEST(2, round(COALESCE(NULLIF(f.data_prazo - f.data_inicio, 0), 10) * 0.15))::int
               THEN 'risco'
             ELSE 'vai_estourar'
           END AS situacao,
           CASE WHEN f.data_prevista IS NOT NULL THEN (f.data_prevista - f.data_prazo) END AS dias_vs_prazo
      FROM fim f
  )
  SELECT jsonb_agg(jsonb_build_object(
           'job_id', id,
           'titulo', COALESCE(titulo, '(sem título)'),
           'status', status,
           'responsavel', responsavel_nome,
           'data_inicio', data_inicio,
           'data_prazo', data_prazo,
           'data_prevista', data_prevista,
           'dias_vs_prazo', dias_vs_prazo,
           'horas_estimadas', he,
           'horas_realizadas', hr,
           'horas_restantes', horas_restantes,
           'ritmo_dia', ritmo_dia,
           'progresso_pct', progresso_pct,
           'margem_pct', margem_pct,
           'situacao', situacao,
           'rota', '/dashboard/pm/painel-jobs')
           ORDER BY CASE situacao WHEN 'vai_estourar' THEN 1 WHEN 'risco' THEN 2
                                  WHEN 'no_prazo' THEN 3 ELSE 4 END,
                    dias_vs_prazo DESC NULLS LAST)
    INTO v_lista
    FROM classif;

  v_lista := COALESCE(v_lista, '[]'::jsonb);

  SELECT jsonb_build_object(
           'total',        jsonb_array_length(v_lista),
           'vai_estourar', (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'vai_estourar'),
           'risco',        (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'risco'),
           'no_prazo',     (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'no_prazo'),
           'sem_ritmo',    (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'sem_ritmo'))
    INTO v_resumo;

  RETURN jsonb_build_object('ok', true, 'gerado_em', now(), 'resumo', v_resumo, 'jobs', v_lista);
END $function$;

-- Guarda estática (check-fn-guards): SECURITY DEFINER exige REVOKE explícito de anon/PUBLIC no ledger.
REVOKE ALL ON FUNCTION public.fn_pm_projecao_ritmo(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_projecao_ritmo(uuid) TO authenticated, service_role;
