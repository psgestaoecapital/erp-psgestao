-- PM-D (tela 124 · Cobrança / Fee) — req 04dafa47, fatia: a fatura do fee puxa as HORAS APONTADAS do período.
-- Até aqui a "Queima do fee" media só as ENTREGAS (jobs criados) contra o contratado. A cobrança recorrente
-- também precisa enxergar as HORAS apontadas no mês por contrato recorrente (agency_timesheet), para o gestor
-- saber o esforço real do período — sinal do excedente de horas a cobrar além da mensalidade.
--
-- Função de LEITURA nova (aditiva), SECURITY DEFINER com a MESMA régua de acesso de fn_pm_fee_queima
-- (membro da empresa ou admin, fail-closed). Soma agency_timesheet.horas dos jobs de cada contrato
-- recorrente ativo, na janela do mês corrente (America/Sao_Paulo), ignorando apontamentos/jobs excluídos.
-- Não expõe custo (só horas e nº de apontamentos). A P&M NÃO grava título aqui — o dinheiro vai para a GE
-- por evento (fronteira financeira). Idempotente: CREATE OR REPLACE da função NOVA + ajuda ON CONFLICT.

CREATE OR REPLACE FUNCTION public.fn_pm_fee_horas_periodo(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ref  date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_ini  date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')::date)::date;
  v_fim  date := (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')::date) + interval '1 month')::date;
  v_fees jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_fee_queima: membro da empresa ou admin (fail-closed)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH por_fee AS (
    SELECT ct.id AS contrato_id,
           COALESCE(sum(t.horas), 0)::numeric(12,2) AS horas,
           count(t.id)                               AS n_apont
    FROM agency_contratos ct
    LEFT JOIN agency_jobs j
      ON j.contrato_id = ct.id AND j.excluido_em IS NULL
    LEFT JOIN agency_timesheet t
      ON t.job_id = j.id AND t.excluido_em IS NULL
     AND t.data >= v_ini AND t.data < v_fim
    WHERE ct.company_id = p_company_id
      AND ct.tipo = 'recorrente'
      AND ct.status = 'ativo'
    GROUP BY ct.id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'fee_id',         contrato_id,
    'horas',          horas,
    'n_apontamentos', n_apont
  ) ORDER BY horas DESC), '[]'::jsonb) INTO v_fees
  FROM por_fee;

  RETURN jsonb_build_object('ok', true, 'periodo_ref', v_ref, 'inicio', v_ini, 'fim', v_fim, 'fees', v_fees);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_fee_horas_periodo(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_fee_horas_periodo(uuid) TO authenticated;

-- Ajuda RD-95 do novo indicador "Horas no mês" da Queima do fee.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/cobranca', 'pm', 'publicado'
FROM (VALUES
 ('pm.cobranca.queima_horas', 'Cobrança · Queima do fee', 'Horas no mês',
  'Soma das horas apontadas no mês corrente nos jobs de cada contrato recorrente (apontamentos de horas da equipe). É indicador — não se edita aqui.',
  'Mostra o esforço real do período por fee, ao lado das entregas, para o gestor enxergar o excedente de horas a cobrar além da mensalidade.',
  'Um fee com 11,94 h apontadas no mês aparece como "11,94 h" na linha do contrato.',
  'Confundir as horas apontadas com as horas contratadas: aqui é o esforço realizado no período, não a cota do contrato.',
  13)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
