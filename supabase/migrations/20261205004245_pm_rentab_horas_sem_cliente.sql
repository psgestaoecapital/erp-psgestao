-- P&M · tela 114 (Rentabilidade) · Z2 "custo não vinculado visível" (doc V32 · PM-R)
-- Problema (RD-38): fn_pm_rentabilidade_cliente agrega a margem SÓ das horas com cliente_id
-- preenchido (cliente_id IS NOT NULL). As horas da equipe apontadas SEM cliente ficam de fora
-- de toda margem — custo pago que não aparece em lugar nenhum. Na DEMO P&M isso é
-- R$ 17.714,55 (2963 linhas / 248,52 h) de R$ 18.262,85 de custo total: hoje invisível.
--
-- Esta função, SOMENTE LEITURA e ADITIVA, devolve esse custo "sem cliente" do período para a
-- tela de Rentabilidade exibir o vazamento (a LISTA/edição fica para a fatia de front).
-- Distinta de fn_pm_custo_nao_vinculado_lista (#6703), que trata TÍTULOS de terceiros a pagar
-- sem job; aqui é CUSTO DE HORAS da própria equipe sem cliente.
--
-- Sensibilidade: custo é derivado de folha/salário → mesma guarda do fn_pm_rentabilidade_cliente
-- (fn_pm_pode_ver_margem, fail-closed). Mesma régua de "custo medido" da função de rentabilidade:
-- excluido_em IS NULL e confianca <> 'baixa'.

CREATE OR REPLACE FUNCTION public.fn_pm_rentab_horas_sem_cliente(
  p_company_id uuid,
  p_ini date,
  p_fim date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_custo   numeric := 0;
  v_linhas  integer := 0;
  v_horas   numeric := 0;
  v_pessoas integer := 0;
BEGIN
  -- margem/custo é sensível (folha). Fail-closed, igual ao fn_pm_rentabilidade_cliente.
  IF NOT public.fn_pm_pode_ver_margem(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  IF p_company_id IS NULL OR p_ini IS NULL OR p_fim IS NULL OR p_fim < p_ini THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido');
  END IF;

  SELECT COALESCE(SUM(t.custo_total), 0)::numeric,
         count(*)::integer,
         COALESCE(SUM(t.horas), 0)::numeric,
         count(DISTINCT t.user_id)::integer
    INTO v_custo, v_linhas, v_horas, v_pessoas
    FROM public.agency_timesheet t
   WHERE t.company_id = p_company_id
     AND t.excluido_em IS NULL
     AND t.confianca <> 'baixa'     -- mesma régua de custo medido da rentabilidade
     AND t.cliente_id IS NULL       -- ponto cego da rentabilidade por cliente
     AND t.data BETWEEN p_ini AND p_fim;

  RETURN jsonb_build_object(
    'ok',                  true,
    'company_id',          p_company_id,
    'periodo',             jsonb_build_object('ini', p_ini, 'fim', p_fim),
    'custo_sem_cliente',   round(v_custo, 2),
    'linhas',              v_linhas,
    'horas',               round(v_horas, 2),
    'pessoas',             v_pessoas
  );
END
$function$;

-- ACL explícita (check_fn_guards): espelha a concessão viva das funções fn_pm_*, sem anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_pm_rentab_horas_sem_cliente(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_rentab_horas_sem_cliente(uuid, date, date) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_rentab_horas_sem_cliente(uuid, date, date) IS
  'P&M Z2: custo de horas da equipe apontadas SEM cliente no período (fora da margem por cliente). Somente leitura, guarda fn_pm_pode_ver_margem.';
