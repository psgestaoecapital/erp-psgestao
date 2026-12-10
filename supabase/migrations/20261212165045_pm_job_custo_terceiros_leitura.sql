-- P&M · Rentabilidade real (Z2) — CAMADA DE LEITURA dos custos de terceiros por job.
-- Continuação do #6590 (camada de dados: tabela agency_job_custo_vinculo + fn_pm_job_custo_vincular/_vinculos).
-- Decisão do Eng. Chefe (29/11, msg 0ad7fc28): o custo de terceiros do job vem por DUAS fontes, SEM mexer em
-- erp_pagar: (1) custo de evento pelo agency_eventos.lancamento_id (valor do título a pagar ligado ao evento do job);
-- (2) demais títulos a pagar pela tabela nova agency_job_custo_vinculo (valor rateado por job).
-- Esta PR entrega SÓ a função de leitura (aditiva); a soma com o custo/hora (fn_pm_job_custos) na margem e o
-- botão "vincular ao job" na tela vêm nas fatias seguintes.
--
-- ADITIVA: função NOVA de leitura, nada existente é alterado; nenhum título a pagar é tocado.
-- SECURITY DEFINER valida a empresa; REVOKE anon/PUBLIC; GRANT só a authenticated. Sem dado de cliente escrito.
-- RD-52: arquivo + PR, acima da última da main (20261212164145), faixa code-desenvolvedor-3 (segundos :45).

-- Custo de terceiros por job + total NÃO vinculado da empresa.
-- Retorna { ok, jobs:[{job_id, terceiros_evento, terceiros_vinculo, terceiros_total}], nao_vinculado_total }.
-- Só entram no array os jobs que têm algum custo de terceiros (evento ou vínculo); job sem terceiro fica de fora
-- (a margem continua lendo fn_pm_job_custos para horas/custo de mão de obra).
-- nao_vinculado_total = soma dos títulos a pagar da empresa que NÃO têm elo a job nenhum — nem como lançamento de um
-- evento com job, nem por vínculo de custo. É o custo que a empresa pagou mas ainda não foi atribuído a um trabalho
-- (transparência: "custo não vinculado visível"), para o usuário saber quanto falta ratear.
CREATE OR REPLACE FUNCTION public.fn_pm_job_custo_terceiros(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_jobs     jsonb;
  v_nao_vinc numeric;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH evento AS (
    -- (1) custo de evento: valor do título a pagar ligado ao evento do job
    SELECT e.job_id, sum(pg.valor) AS v
    FROM public.agency_eventos e
    JOIN public.erp_pagar pg
      ON pg.id = e.lancamento_id
     AND pg.company_id = p_company_id
     AND pg.deleted_at IS NULL
    WHERE e.company_id = p_company_id
      AND e.job_id IS NOT NULL
      AND e.excluido_em IS NULL
    GROUP BY e.job_id
  ),
  vinc AS (
    -- (2) demais títulos a pagar rateados ao job
    SELECT v.job_id, sum(v.valor_rateado) AS v
    FROM public.agency_job_custo_vinculo v
    WHERE v.company_id = p_company_id
    GROUP BY v.job_id
  ),
  por_job AS (
    SELECT
      j.id AS job_id,
      COALESCE(ev.v, 0) AS terceiros_evento,
      COALESCE(vi.v, 0) AS terceiros_vinculo,
      COALESCE(ev.v, 0) + COALESCE(vi.v, 0) AS terceiros_total
    FROM public.agency_jobs j
    LEFT JOIN evento ev ON ev.job_id = j.id
    LEFT JOIN vinc   vi ON vi.job_id = j.id
    WHERE j.company_id = p_company_id
      AND j.excluido_em IS NULL
      AND (ev.v IS NOT NULL OR vi.v IS NOT NULL)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'job_id',            job_id,
           'terceiros_evento',  terceiros_evento,
           'terceiros_vinculo', terceiros_vinculo,
           'terceiros_total',   terceiros_total)
           ORDER BY terceiros_total DESC), '[]'::jsonb)
    INTO v_jobs
  FROM por_job;

  SELECT COALESCE(sum(pg.valor), 0) INTO v_nao_vinc
  FROM public.erp_pagar pg
  WHERE pg.company_id = p_company_id
    AND pg.deleted_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.agency_job_custo_vinculo v WHERE v.pagar_id = pg.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.agency_eventos e
       WHERE e.lancamento_id = pg.id
         AND e.company_id = p_company_id
         AND e.job_id IS NOT NULL
         AND e.excluido_em IS NULL
    );

  RETURN jsonb_build_object(
    'ok', true,
    'jobs', v_jobs,
    'nao_vinculado_total', v_nao_vinc
  );
END $function$;

REVOKE EXECUTE ON FUNCTION public.fn_pm_job_custo_terceiros(uuid) FROM anon, public;
GRANT  EXECUTE ON FUNCTION public.fn_pm_job_custo_terceiros(uuid) TO authenticated;
