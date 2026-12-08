-- P&M · tela 135 item 5 (req de05cacd) · tela 107 (ia-preco)
-- Usa o TEMPO PADRÃO APRENDIDO nas últimas 4 semanas (mediana por etapa madura do serviço)
-- no preço sugerido: quando NÃO há horas de jobs semelhantes, o tempo padrão vira a base de
-- horas do rateio do indireto. Mudança ADITIVA e não-regressiva:
--   - horas_media (horas médias de jobs) continua intacta;
--   - quando já existem horas de jobs (>0), o preço fica EXATAMENTE igual (fonte_horas='jobs');
--   - só muda o resultado para serviços SEM horas de jobs porém COM tempo padrão aprendido,
--     passando a absorver o indireto que antes ficava de fora (fonte_horas='tempo_padrao').
-- Novos campos no retorno: horas_padrao (horas aprendidas) e fonte_horas (jobs|tempo_padrao|sem_dado).
-- Função advisory/STABLE: não grava nada; SECURITY DEFINER com guarda de empresa preservada.

CREATE OR REPLACE FUNCTION public.fn_pm_preco_sugerido(p_company_id uuid, p_servico_id uuid DEFAULT NULL::uuid, p_tipo text DEFAULT NULL::text, p_margem_pct numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_margem numeric; v_fonte_margem text;
  v_custo_real numeric; v_n_real int; v_custo_est numeric; v_n_est int;
  v_horas numeric; v_valor numeric; v_n_valor int;
  v_custo_base numeric; v_fonte_custo text; v_preco numeric;
  -- tempo padrão aprendido e horas usadas no rateio
  v_horas_padrao numeric := 0; v_horas_rateio numeric; v_fonte_horas text;
  -- rateio do indireto
  v_ini date; v_fim date;
  v_ind_total numeric := 0; v_horas_tot numeric := 0;
  v_custo_ind_hora numeric; v_custo_ind_job numeric := 0; v_custo_direto numeric;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- margem-alvo: parâmetro informado > margem do serviço > margem geral da empresa > 30% (padrão)
  IF p_margem_pct IS NOT NULL THEN
    v_margem := p_margem_pct; v_fonte_margem := 'parametro';
  ELSIF p_servico_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.agency_margem_alvo
         WHERE company_id = p_company_id AND servico_id = p_servico_id AND deleted_at IS NULL) THEN
    SELECT margem_pct INTO v_margem FROM public.agency_margem_alvo
      WHERE company_id = p_company_id AND servico_id = p_servico_id AND deleted_at IS NULL;
    v_fonte_margem := 'servico';
  ELSIF EXISTS (SELECT 1 FROM public.agency_margem_alvo
                 WHERE company_id = p_company_id AND servico_id IS NULL AND deleted_at IS NULL) THEN
    SELECT margem_pct INTO v_margem FROM public.agency_margem_alvo
      WHERE company_id = p_company_id AND servico_id IS NULL AND deleted_at IS NULL;
    v_fonte_margem := 'geral';
  ELSE
    v_margem := 30; v_fonte_margem := 'padrao';
  END IF;
  IF v_margem < 0  THEN v_margem := 0;  END IF;
  IF v_margem > 95 THEN v_margem := 95; END IF;   -- trava para a divisão não explodir

  -- jobs semelhantes: mesmo serviço; sem serviço, mesmo tipo; sem ambos, toda a carteira da empresa
  WITH base AS (
    SELECT j.id, j.valor_job, j.custo_estimado
      FROM public.agency_jobs j
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND ( (p_servico_id IS NOT NULL AND j.servico_id = p_servico_id)
          OR (p_servico_id IS NULL AND p_tipo IS NOT NULL AND j.tipo = p_tipo)
          OR (p_servico_id IS NULL AND p_tipo IS NULL) )
  ), custos AS (
    SELECT c.job_id, sum(c.horas) AS horas, bool_or(c.tem_custo) AS tem_custo, sum(c.custo_total) AS custo_total
      FROM public.fn_pm_job_custos(p_company_id) c
      JOIN base b ON b.id = c.job_id
     GROUP BY c.job_id
  )
  SELECT
    avg(cu.custo_total) FILTER (WHERE cu.tem_custo AND cu.custo_total > 0),
    count(*)            FILTER (WHERE cu.tem_custo AND cu.custo_total > 0),
    avg(b.custo_estimado) FILTER (WHERE COALESCE(b.custo_estimado, 0) > 0),
    count(*)              FILTER (WHERE COALESCE(b.custo_estimado, 0) > 0),
    avg(cu.horas)       FILTER (WHERE COALESCE(cu.horas, 0) > 0),
    avg(b.valor_job)    FILTER (WHERE COALESCE(b.valor_job, 0) > 0),
    count(*)            FILTER (WHERE COALESCE(b.valor_job, 0) > 0)
  INTO v_custo_real, v_n_real, v_custo_est, v_n_est, v_horas, v_valor, v_n_valor
  FROM base b LEFT JOIN custos cu ON cu.job_id = b.id;

  -- TEMPO PADRÃO APRENDIDO (req de05cacd): mediana por etapa madura (>=4 amostras) nas últimas 4 semanas.
  -- Só faz sentido com um serviço específico (etapas são do serviço).
  IF p_servico_id IS NOT NULL THEN
    SELECT COALESCE(SUM(pe.mediana_h) FILTER (WHERE pe.amostras >= 4), 0)
      INTO v_horas_padrao
      FROM (
        SELECT e.servico_etapa_id,
               count(*) AS amostras,
               percentile_cont(0.5) WITHIN GROUP (
                 ORDER BY EXTRACT(EPOCH FROM (e.concluida_em - e.iniciada_em))/3600.0) AS mediana_h
          FROM public.agency_job_etapa e
          JOIN public.agency_servico_etapa se
            ON se.id = e.servico_etapa_id AND se.servico_id = p_servico_id
         WHERE e.company_id = p_company_id
           AND e.iniciada_em IS NOT NULL
           AND e.concluida_em IS NOT NULL
           AND e.concluida_em > e.iniciada_em
           AND e.concluida_em >= now() - interval '4 weeks'
         GROUP BY e.servico_etapa_id
      ) pe;
  END IF;

  -- Base de horas do rateio: horas de jobs quando existem; senão o tempo padrão aprendido (fallback).
  IF COALESCE(v_horas, 0) > 0 THEN
    v_horas_rateio := v_horas; v_fonte_horas := 'jobs';
  ELSIF COALESCE(v_horas_padrao, 0) > 0 THEN
    v_horas_rateio := v_horas_padrao; v_fonte_horas := 'tempo_padrao';
  ELSE
    v_horas_rateio := NULL; v_fonte_horas := 'sem_dado';
  END IF;

  IF COALESCE(v_custo_real, 0) > 0 THEN
    v_custo_base := v_custo_real; v_fonte_custo := 'real';
  ELSIF COALESCE(v_custo_est, 0) > 0 THEN
    v_custo_base := v_custo_est; v_fonte_custo := 'estimado';
  ELSE
    v_custo_base := NULL; v_fonte_custo := 'sem_custo';
  END IF;

  -- RATEIO DO INDIRETO (despesa da GE) no custo/hora do preço mínimo.
  -- Custo indireto por hora = despesas indiretas / horas apontadas válidas dos últimos 3 meses;
  -- absorvido pelo job na proporção das horas (de jobs, ou do tempo padrão aprendido no fallback).
  v_custo_direto := v_custo_base;
  v_fim := current_date;
  v_ini := (current_date - interval '3 months')::date;

  SELECT COALESCE(SUM(COALESCE(pg.valor, pg.valor_pago, 0)), 0)
    INTO v_ind_total
    FROM public.erp_pagar pg
    JOIN public.erp_plano_contas pc
      ON pc.company_id = pg.company_id AND pc.codigo = pg.categoria
   WHERE pg.company_id = p_company_id
     AND pg.deleted_at IS NULL
     AND pg.contrato_id IS NULL
     AND pc.tipo = 'despesa'
     AND COALESCE(pg.data_competencia, pg.data_vencimento, pg.data_emissao) BETWEEN v_ini AND v_fim;

  SELECT COALESCE(SUM(t.horas), 0)
    INTO v_horas_tot
    FROM public.agency_timesheet t
   WHERE t.company_id = p_company_id
     AND t.excluido_em IS NULL
     AND COALESCE(t.confianca, '') <> 'baixa'   -- apontamento sugerido não confirmado não vira base
     AND t.data BETWEEN v_ini AND v_fim;

  IF v_horas_tot > 0 AND v_ind_total > 0 THEN
    v_custo_ind_hora := round(v_ind_total / v_horas_tot, 2);
  ELSE
    v_custo_ind_hora := NULL;
  END IF;

  IF v_custo_base IS NOT NULL AND v_custo_ind_hora IS NOT NULL AND COALESCE(v_horas_rateio, 0) > 0 THEN
    v_custo_ind_job := round(v_custo_ind_hora * v_horas_rateio, 2);
    v_custo_base    := round(v_custo_base + v_custo_ind_job, 2);   -- custo/hora do preço mínimo agora inclui o rateio
  ELSE
    v_custo_ind_job := 0;
  END IF;

  IF v_custo_base IS NOT NULL THEN
    v_preco := round(v_custo_base / (1 - v_margem / 100.0), 2);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'margem_pct', round(v_margem, 2), 'fonte_margem', v_fonte_margem,
    'custo_base', CASE WHEN v_custo_base IS NULL THEN NULL ELSE round(v_custo_base, 2) END,
    'fonte_custo', v_fonte_custo,
    'custo_direto', CASE WHEN v_custo_direto IS NULL THEN NULL ELSE round(v_custo_direto, 2) END,
    'custo_indireto', CASE WHEN v_custo_direto IS NULL THEN NULL ELSE round(COALESCE(v_custo_ind_job, 0), 2) END,
    'custo_indireto_hora', v_custo_ind_hora,
    'indiretas_periodo', round(v_ind_total, 2),
    'horas_periodo', round(v_horas_tot, 1),
    'n_jobs_real', COALESCE(v_n_real, 0), 'n_jobs_estimado', COALESCE(v_n_est, 0),
    'horas_media', CASE WHEN v_horas IS NULL THEN NULL ELSE round(v_horas, 1) END,
    'horas_padrao', CASE WHEN COALESCE(v_horas_padrao, 0) = 0 THEN NULL ELSE round(v_horas_padrao, 1) END,
    'fonte_horas', v_fonte_horas,
    'valor_medio_praticado', CASE WHEN v_valor IS NULL THEN NULL ELSE round(v_valor, 2) END,
    'n_jobs_valor', COALESCE(v_n_valor, 0),
    'preco_sugerido', v_preco,
    'lucro_estimado', CASE WHEN v_preco IS NULL THEN NULL ELSE round(v_preco - v_custo_base, 2) END,
    'markup_pct', CASE WHEN COALESCE(v_custo_base, 0) = 0 THEN NULL ELSE round((v_preco / v_custo_base - 1) * 100, 1) END
  );
END $function$;

-- Guarda de função (REVOKE anon + autoria por auth.uid): SECURITY DEFINER advisory/STABLE, nunca grava.
-- A guarda de empresa já é feita no corpo (auth.uid() + get_user_company_ids()); só expõe para logado/serviço.
REVOKE ALL ON FUNCTION public.fn_pm_preco_sugerido(uuid, uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_preco_sugerido(uuid, uuid, text, numeric) TO authenticated, service_role;
