-- P&M · Z2 · sinal por fee (task 06): o fee está dando lucro este mês?
-- Aditiva: cria a RPC de núcleo fn_pm_fee_sinal(p_company_id) que as telas de Fees
-- (/dashboard/pm/contratos) e o BI da Agência ("fees no vermelho") vão consumir.
--
-- RD-38 (provar no dado, nunca supor): "horas contratadas por fee" NÃO existe no
-- modelo (agency_contrato_itens guarda QUANTIDADE por serviço em unidades de entrega
-- — post, reels, vídeo —, não horas; agency_planejamentos não tem horas). Portanto a
-- DIMENSÃO DE HORAS do sinal fica honestamente indisponível, no mesmo padrão já usado
-- por fn_pm_job_margem (midia: {disponivel:false, motivo}): devolvemos horas_consumidas
-- (do apontamento, que existe) e horas_contratada = null + motivo, e o sinal é calculado
-- só pela MARGEM até o Eng. Chefe decidir a fonte das horas contratadas.
--
-- Margem do fee = receita do fee (fee_mensal) − custo real dos jobs do fee no mês.
-- Custo real reutiliza a função canônica fn_pm_job_margem (horas medidas + terceiros de
-- evento + terceiros vinculados), chamada UMA vez (nunca por linha). "Jobs do fee no mês"
-- segue a convenção da tela de contratos: jobs com contrato_id = fee criados no mês corrente.

CREATE OR REPLACE FUNCTION public.fn_pm_fee_sinal(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_meta      numeric := 0.30;  -- meta de margem padrão (sem configuração por empresa ainda)
  v_mes_ini   date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo'))::date;
  v_mes_prox  date := (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')) + interval '1 month')::date;
  v_custo     jsonb;
  v_fees      jsonb := '[]'::jsonb;
  v_n         integer := 0;
  v_verde     integer := 0;
  v_amarelo   integer := 0;
  v_vermelho  integer := 0;
  v_sem_rec   integer := 0;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_job_margem: membro da empresa ou admin (fail-closed)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- custo real canônico por job (chamada única; função já valida a empresa)
  v_custo := public.fn_pm_job_margem(p_company_id);

  WITH custo AS (
    SELECT (j->>'job_id')::uuid AS job_id,
           COALESCE((j->>'horas')::numeric, 0)       AS horas,
           COALESCE((j->>'custo_total')::numeric, 0)  AS custo_total
      FROM jsonb_array_elements(COALESCE(v_custo->'jobs', '[]'::jsonb)) j
  ),
  -- jobs do fee no mês corrente (convenção da tela de contratos: por created_at)
  jobs_mes AS (
    SELECT g.contrato_id, c.horas, c.custo_total
      FROM public.agency_jobs g
      JOIN custo c ON c.job_id = g.id
     WHERE g.company_id = p_company_id
       AND g.contrato_id IS NOT NULL
       AND g.excluido_em IS NULL
       AND g.status NOT IN ('cancelado','cancelada')
       AND g.created_at::date >= v_mes_ini
       AND g.created_at::date <  v_mes_prox
  ),
  por_fee AS (
    SELECT contrato_id,
           round(sum(horas), 2)       AS horas_consumidas,
           round(sum(custo_total), 2) AS custo_real,
           count(*)                   AS n_jobs
      FROM jobs_mes
     GROUP BY contrato_id
  ),
  fees AS (
    SELECT ct.id AS fee_id,
           ct.cliente_id,
           COALESCE(ct.fee_mensal, 0)              AS receita,
           COALESCE(pf.horas_consumidas, 0)        AS horas_consumidas,
           COALESCE(pf.custo_real, 0)              AS custo_real,
           COALESCE(pf.n_jobs, 0)                  AS n_jobs
      FROM public.agency_contratos ct
      LEFT JOIN por_fee pf ON pf.contrato_id = ct.id
     WHERE ct.company_id = p_company_id
       AND ct.tipo = 'recorrente'
       AND ct.status = 'ativo'
  ),
  calc AS (
    SELECT f.*,
           round(f.receita - f.custo_real, 2) AS margem,
           CASE WHEN f.receita > 0
                THEN round((f.receita - f.custo_real) / f.receita, 4)
                ELSE NULL END AS margem_pct
      FROM fees f
  ),
  sinais AS (
    SELECT c.*,
           CASE
             WHEN c.receita <= 0           THEN 'sem_receita'
             WHEN c.margem_pct >= v_meta   THEN 'verde'
             WHEN c.margem_pct >= v_meta - 0.10 THEN 'amarelo'
             ELSE 'vermelho'
           END AS sinal
      FROM calc c
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'fee_id',           s.fee_id,
      'cliente_id',       s.cliente_id,
      'receita',          s.receita,
      'custo_real',       s.custo_real,
      'margem',           s.margem,
      'margem_pct',       s.margem_pct,
      'meta_margem',      v_meta,
      'n_jobs',           s.n_jobs,
      -- dimensão de horas: consumida existe; contratada ainda não tem fonte no modelo (RD-38)
      'horas',            jsonb_build_object(
                            'consumida',   s.horas_consumidas,
                            'contratada',  null,
                            'disponivel',  false,
                            'motivo',      'fonte de horas contratadas por fee ainda não definida'
                          ),
      -- sinal calculado só pela margem enquanto a fonte de horas não é decidida
      'sinal',            s.sinal,
      'sinal_base',       'margem'
    ) ORDER BY s.margem ASC), '[]'::jsonb),
    count(*),
    count(*) FILTER (WHERE s.sinal = 'verde'),
    count(*) FILTER (WHERE s.sinal = 'amarelo'),
    count(*) FILTER (WHERE s.sinal = 'vermelho'),
    count(*) FILTER (WHERE s.sinal = 'sem_receita')
  INTO v_fees, v_n, v_verde, v_amarelo, v_vermelho, v_sem_rec
  FROM sinais s;

  RETURN jsonb_build_object(
    'ok',          true,
    'company_id',  p_company_id,
    'periodo',     jsonb_build_object('ini', v_mes_ini, 'fim', (v_mes_prox - 1)),
    'meta_margem', v_meta,
    'horas_contratadas_disponivel', false,
    'resumo',      jsonb_build_object(
                     'n_fees',     v_n,
                     'verde',      v_verde,
                     'amarelo',    v_amarelo,
                     'vermelho',   v_vermelho,
                     'sem_receita', v_sem_rec
                   ),
    'fees',        v_fees
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_fee_sinal(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_fee_sinal(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_fee_sinal(uuid) IS
  'P&M Z2: sinal de lucro por fee no mês (margem = fee_mensal − custo real dos jobs do fee via fn_pm_job_margem). Horas contratadas indisponíveis no modelo (RD-38): sinal calculado pela margem; horas consumidas devolvidas.';
