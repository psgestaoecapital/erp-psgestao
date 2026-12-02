-- P&M · tela 113 (Fees · /dashboard/pm/fees) · requisito 79d9b0b6 "Controle de retainer com
-- queima (burn), rollover de saldo, alerta de estouro e lembrete de faturar" (status: parcial →
-- fatia ROLLOVER, banco). A queima e o alerta de estouro já estão na main (fn_pm_fee_queima);
-- esta fatia entrega o ROLLOVER DE SALDO: quanto do contratado NÃO foi usado no período anterior
-- e, por isso, "sobra" para o período atual do retainer.
--
-- Rollover: num retainer, se a agência contratou N entregas/mês e usou menos, o saldo não usado do
-- MÊS ANTERIOR rola para o mês atual. Esta RPC devolve, por fee recorrente ativo, o saldo que rolou
-- (contratado do período anterior − usado no período anterior, nunca negativo), consolidado por fee.
--
-- Aditiva (RD-55): função NOVA, nenhum consumidor existente alterado → zero regressão. Reusa a MESMA
-- régua de janela de período (fn_agency_item_janela) e a MESMA régua de acesso de fn_pm_fee_queima /
-- fn_pm_fee_sinal (membro da empresa ou admin, fail-closed). O WIRING da tela vem na fatia de front.
--
-- SECURITY DEFINER com guarda multitenant fail-closed, search_path fixo, STABLE (só leitura),
-- REVOKE anon/PUBLIC.
--
-- RD-38 (prova no dado real, DEMO P&M b0700000-0000-4000-a000-000000000002, em 2026-12-02 → período
-- atual dez/2026, anterior nov/2026 [2026-11-01, 2026-12-01)):
--   • fee 09e20559-...: contratado_anterior 7, usado_anterior 0 → saldo_rollover 7.
--   • fee 80e9acbc-...: contratado_anterior 12, usado_anterior 2 → saldo_rollover 10.

CREATE OR REPLACE FUNCTION public.fn_pm_fee_rollover(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ref  date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_fees jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_fee_queima / fn_pm_fee_sinal: membro da empresa ou admin (fail-closed)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH itens AS (
    SELECT
      ci.contrato_id,
      ci.quantidade_contratada AS contratado,
      pw.ini AS prev_ini,
      pw.fim AS prev_fim,
      -- entregas criadas no PERÍODO ANTERIOR que consomem este item (mesma correspondência da queima)
      (
        SELECT count(*)
        FROM agency_jobs j
        WHERE j.contrato_id = ci.contrato_id
          AND j.excluido_em IS NULL
          AND j.status NOT IN ('cancelado','cancelada')
          AND (
            (ci.servico_id IS NOT NULL AND j.servico_id = ci.servico_id)
            OR (ci.servico_id IS NULL AND lower(btrim(j.tipo)) = lower(btrim(ci.tipo_servico)))
          )
          AND j.created_at::date >= pw.ini
          AND j.created_at::date <  pw.fim
      ) AS usado_ant
    FROM agency_contratos ct
    JOIN agency_contrato_itens ci
      ON ci.contrato_id = ct.id AND ci.deleted_at IS NULL
    CROSS JOIN LATERAL fn_agency_item_janela(ci.periodicidade, v_ref)         cur
    CROSS JOIN LATERAL fn_agency_item_janela(ci.periodicidade, (cur.ini - 1)) pw
    WHERE ct.company_id = p_company_id
      AND ct.tipo = 'recorrente'
      AND ct.status = 'ativo'
      -- rollover só existe em item com limite (quantidade contratada) e período fechado
      AND ci.quantidade_contratada IS NOT NULL
      AND cur.ini IS NOT NULL
  ),
  por_fee AS (
    SELECT
      contrato_id,
      max(prev_ini)                                       AS prev_ini,
      max(prev_fim)                                       AS prev_fim,
      COALESCE(sum(contratado), 0)                        AS contratado_ant,
      COALESCE(sum(usado_ant), 0)                         AS usado_ant,
      COALESCE(sum(GREATEST(contratado - usado_ant, 0)),0) AS saldo_rollover
    FROM itens
    GROUP BY contrato_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'fee_id',          contrato_id,
    'periodo_ini',     prev_ini,
    'periodo_fim',     prev_fim,
    'contratado_ant',  contratado_ant,
    'usado_ant',       usado_ant,
    'saldo_rollover',  saldo_rollover,
    'tem_rollover',    (saldo_rollover > 0)
  ) ORDER BY contrato_id), '[]'::jsonb) INTO v_fees
  FROM por_fee;

  RETURN jsonb_build_object('ok', true, 'periodo_ref', v_ref, 'fees', v_fees);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_fee_rollover(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_fee_rollover(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_fee_rollover(uuid) IS
  'P&M tela 113 (Fees): rollover de saldo do retainer — por fee recorrente ativo, o saldo não usado do período anterior (contratado − usado, nunca negativo) que rola para o período atual. Leitura agregada (uma chamada por empresa). Guarda multitenant fail-closed.';

-- RD-95: "?" do indicador "Saldo que rolou" do retainer na tela de Fees (/dashboard/pm/fees).
-- Texto no banco; a UI (fatia de front) reusa esta chave.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
SELECT * FROM (VALUES
  ('pm.fees.rollover_saldo', '/dashboard/pm/fees', 'Fees · Retainer', 'Saldo que rolou',
   'Indicador automático: não se preenche. É quanto do contratado do fee NÃO foi usado no período anterior (mês ou trimestre) e, por isso, sobra para o período atual. Conta só itens com quantidade contratada; item sem limite não tem saldo.',
   'Mostra o saldo do retainer que o cliente ainda tem direito a usar neste período, além do contratado do período. Evita cobrar de novo o que já foi pago e não entregue, e ajuda a planejar o mês com o que sobrou.',
   'Fee com 12 entregas/mês contratadas e 2 usadas no mês anterior: rolam 10 entregas para este mês.',
   'Achar que o saldo acumula para sempre: o rollover olha o período ANTERIOR; a regra de validade do saldo é definida no contrato, não some sozinha aqui.',
   'pm', 40, 'publicado')
) AS v(chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
ON CONFLICT (chave) DO NOTHING;
