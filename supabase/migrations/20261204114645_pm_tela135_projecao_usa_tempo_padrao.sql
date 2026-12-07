-- pm · tela 135 · item 5 (de05cacd) — o tempo padrão aprendido em 4 semanas
-- usado DE FATO na previsão de estouro (fn_pm_projecao_ritmo).
--
-- Antes: a previsão de estouro só considerava jobs com horas_estimadas > 0.
-- Um job sem estimativa manual SUMIA da previsão — exatamente os jobs novos,
-- que mais precisam do alerta. Agora, quando o job não tem estimativa manual,
-- a função usa o tempo padrão aprendido do serviço (mediana das etapas maduras,
-- >= 4 amostras, concluídas nas últimas 4 semanas — a mesma regra de
-- fn_pm_servico_etapa_tempo_padrao). Cada job passa a dizer de onde veio a
-- estimativa (estimativa_fonte: 'informada' | 'tempo_padrao').
--
-- Aditiva: CREATE OR REPLACE a partir do corpo vivo; só acrescenta a CTE `tp`,
-- o fallback da estimativa e o campo estimativa_fonte. Nenhuma coluna/tabela nova,
-- nenhum dado alterado. Leitura (STABLE): não grava nada, não move dinheiro.
-- Guarda de empresa e REVOKE anon/PUBLIC reafirmados.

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

  WITH tp AS (
    -- tempo padrão aprendido por serviço: soma das medianas das etapas MADURAS
    -- (>= 4 amostras) concluídas nas últimas 4 semanas. Mesma regra de
    -- fn_pm_servico_etapa_tempo_padrao, inlined para manter a guarda desta função
    -- (a outra usa fn_agency_assert, que recusa a conexão de serviço/admin).
    SELECT pe.servico_id,
           round(sum(pe.mediana) FILTER (WHERE pe.amostras >= 4), 2) AS horas_padrao
      FROM (
        SELECT m.servico_id,
               e.servico_etapa_id,
               count(*) AS amostras,
               (percentile_cont(0.5) WITHIN GROUP (
                 ORDER BY EXTRACT(EPOCH FROM (e.concluida_em - e.iniciada_em)) / 3600.0
               ))::numeric AS mediana
          FROM public.agency_job_etapa e
          JOIN public.agency_servico_etapa m ON m.id = e.servico_etapa_id
         WHERE e.company_id = p_company_id
           AND e.iniciada_em IS NOT NULL
           AND e.concluida_em IS NOT NULL
           AND e.concluida_em >= now() - make_interval(weeks => 4)
           AND e.concluida_em > e.iniciada_em
         GROUP BY m.servico_id, e.servico_etapa_id
      ) pe
     GROUP BY pe.servico_id
  ), j AS (
    SELECT jb.id, jb.titulo, jb.status, jb.data_inicio, jb.data_prazo, jb.responsavel_nome,
           -- estimativa efetiva: a informada manualmente > o tempo padrão aprendido do serviço
           COALESCE(NULLIF(jb.horas_estimadas, 0), tp.horas_padrao, 0) AS he,
           CASE WHEN COALESCE(jb.horas_estimadas, 0) > 0 THEN 'informada'
                WHEN COALESCE(tp.horas_padrao, 0) > 0 THEN 'tempo_padrao'
                ELSE 'sem_estimativa' END AS estimativa_fonte,
           COALESCE(jb.horas_realizadas, 0) AS hr,
           COALESCE(jb.valor_job, 0) AS vj, COALESCE(jb.custo_estimado, 0) AS ce
      FROM public.agency_jobs jb
      LEFT JOIN tp ON tp.servico_id = jb.servico_id
     WHERE jb.company_id = p_company_id
       AND jb.excluido_em IS NULL
       AND jb.status NOT IN ('concluida','publicado','entregue','finalizado','cancelado','arquivado')
       AND jb.data_prazo IS NOT NULL
       AND COALESCE(NULLIF(jb.horas_estimadas, 0), tp.horas_padrao, 0) > 0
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
           'estimativa_fonte', estimativa_fonte,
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
           'sem_ritmo',    (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'sem_ritmo'),
           'por_tempo_padrao', (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'estimativa_fonte' = 'tempo_padrao'))
    INTO v_resumo;

  RETURN jsonb_build_object('ok', true, 'gerado_em', now(), 'resumo', v_resumo, 'jobs', v_lista);
END $function$;

-- guarda de exposição: nunca anon/PUBLIC; só usuário logado (a função checa a empresa dele)
REVOKE ALL ON FUNCTION public.fn_pm_projecao_ritmo(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_projecao_ritmo(uuid) TO authenticated;
