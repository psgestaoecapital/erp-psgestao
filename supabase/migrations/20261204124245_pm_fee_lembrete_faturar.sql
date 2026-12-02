-- P&M · tela 113 (Fees · /dashboard/pm/fees) · requisito 79d9b0b6 "Controle de retainer com queima
-- (burn), rollover de saldo, alerta de estouro e lembrete de faturar" (status: parcial → fatia
-- LEMBRETE DE FATURAR, banco). Fecha o 79d9b0b6 no banco: queima + estouro (fn_pm_fee_queima) e
-- rollover (fn_pm_fee_rollover) já entregues; falta o lembrete de faturar.
--
-- Lembrete de faturar: todo fee recorrente ativo deve ter uma cobrança lançada por competência
-- (mês). Esta RPC devolve, por fee, se a competência ATUAL ainda NÃO tem cobrança válida
-- (não estornada) — ou seja, "falta faturar este mês" — com o valor do fee e a última competência
-- já faturada, para a tela lembrar quem precisa emitir a cobrança do retainer.
--
-- Aditiva (RD-55): função NOVA, nenhum consumidor existente alterado → zero regressão. SÓ LEITURA
-- (não lança, não altera nenhuma cobrança). O lançamento em si continua pela via própria da GE.
--
-- SECURITY DEFINER com guarda multitenant fail-closed (mesma régua de fn_pm_fee_queima /
-- fn_pm_fee_rollover: membro da empresa ou admin), search_path fixo, STABLE (só leitura),
-- REVOKE anon/PUBLIC.
--
-- RD-38 (prova no dado real, DEMO P&M b0700000-0000-4000-a000-000000000002, em 2026-12-02 →
-- competência atual 2026-12-01). 6 fees recorrentes ativos, NENHUM com cobrança de dez ainda →
-- todos precisa_faturar=true; última competência faturada por fee:
--   09e20559 2026-11-01 · 10596276 2026-11-01 · 1deb1c95 2026-09-01 (out estornada, nov em falta)
--   · 80e9acbc null (nunca faturado) · b05fae36 2026-10-01 · d76a87f4 2026-10-01.

CREATE OR REPLACE FUNCTION public.fn_pm_fee_lembrete_faturar(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ref   date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_comp  date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')::date)::date;
  v_fees  jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_fee_queima / fn_pm_fee_rollover (fail-closed)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH por_fee AS (
    SELECT
      ct.id AS fee_id,
      ct.fee_mensal,
      -- competência atual ainda sem cobrança válida (não estornada) → falta faturar
      NOT EXISTS (
        SELECT 1 FROM agency_cobranca_lancamento l
        WHERE l.contrato_id = ct.id
          AND l.estornado_em IS NULL
          AND l.competencia = v_comp
      ) AS precisa_faturar,
      (
        SELECT max(l2.competencia) FROM agency_cobranca_lancamento l2
        WHERE l2.contrato_id = ct.id AND l2.estornado_em IS NULL
      ) AS ult_comp_faturada
    FROM agency_contratos ct
    WHERE ct.company_id = p_company_id
      AND ct.tipo = 'recorrente'
      AND ct.status = 'ativo'
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'fee_id',            fee_id,
    'competencia_atual', v_comp,
    'fee_mensal',        fee_mensal,
    'precisa_faturar',   precisa_faturar,
    'ult_comp_faturada', ult_comp_faturada
  ) ORDER BY precisa_faturar DESC, fee_id), '[]'::jsonb) INTO v_fees
  FROM por_fee;

  RETURN jsonb_build_object('ok', true, 'periodo_ref', v_ref, 'competencia_atual', v_comp, 'fees', v_fees);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_fee_lembrete_faturar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_fee_lembrete_faturar(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_fee_lembrete_faturar(uuid) IS
  'P&M tela 113 (Fees): lembrete de faturar — por fee recorrente ativo, se a competência atual ainda não tem cobrança válida (não estornada), com o valor do fee e a última competência faturada. Só leitura; não lança cobrança. Guarda multitenant fail-closed.';

-- RD-95: "?" do indicador "Falta faturar" do retainer na tela de Fees (/dashboard/pm/fees).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
SELECT * FROM (VALUES
  ('pm.fees.lembrete_faturar', '/dashboard/pm/fees', 'Fees · Retainer', 'Falta faturar',
   'Indicador automático: não se preenche. Avisa quando o fee recorrente ainda NÃO tem a cobrança do mês atual lançada (ou a última foi estornada). Olha a competência do mês corrente.',
   'Lembra de emitir a cobrança do retainer no mês certo, para não esquecer de faturar um cliente ativo. Mostra também qual foi a última competência já faturada, para ver atrasos.',
   'Fee de R$ 3.500/mês com última cobrança em novembro: em dezembro aparece "Falta faturar" até lançar a cobrança de dezembro.',
   'Achar que uma cobrança estornada conta como faturada: o lembrete só considera cobrança válida (não estornada); estornar a do mês faz o lembrete voltar.',
   'pm', 41, 'publicado')
) AS v(chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
ON CONFLICT (chave) DO NOTHING;
