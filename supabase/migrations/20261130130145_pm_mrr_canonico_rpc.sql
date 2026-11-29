-- P&M · Z1 núcleo (CEO 28/11, req 62a5bdc7) — UM SÓ MRR: RPC canônica do MRR da agência.
-- Hoje há 3 cálculos divergentes do mesmo número:
--   • BI (fn_pm_bi_kpis): sum(fee_mensal) de TODO contrato ativo (sem filtrar tipo, sem valor da GE)  → R$ 19.843,33 (Pdois)
--   • Cobrança (/pm/cobranca): sum(fee_mensal) de contrato recorrente ativo                            → R$ 7.200,00
--   • Fees (/pm/contratos):    sum(valor da GE quando há contrato GE, senão fee_mensal) recorrente ativo → R$ 7.200,00
-- A definição canônica (CEO): "fee recorrente ATIVO, valor da GE quando houver contrato GE" = a conta das telas Fees/Cobrança.
-- Esta função passa a ser a FONTE ÚNICA; o wiring de BI, Fees e Cobrança para ela vem nas PRs seguintes da Z1.
--
-- Aditiva (RD-55): função NOVA, nenhum consumidor alterado aqui → zero regressão. SECURITY DEFINER com guarda
-- multitenant (igual fn_pm_bi_kpis: is_admin() OU interseção com get_user_company_ids()), search_path fixo, REVOKE anon.
-- RD-38 (prova no dado, Pdois 36b69d77): total=7200, n_fees=1, por_cliente=[{"Nova terra tintas",7200}] — bate com Fees/Cobrança
-- e corrige o BI (19.843,33 incluía contrato não-recorrente/projeto e ignorava o valor da GE).

CREATE OR REPLACE FUNCTION public.fn_pm_mrr(p_company_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_total numeric;
  v_n int;
  v_por_cliente jsonb;
BEGIN
  -- Guarda multitenant: sem admin, só as empresas do próprio usuário (mesma guarda do fn_pm_bi_kpis).
  IF NOT is_admin() THEN
    p_company_ids := ARRAY(SELECT unnest(p_company_ids) INTERSECT SELECT get_user_company_ids());
  END IF;
  IF p_company_ids IS NULL OR array_length(p_company_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('total', 0, 'n_fees', 0, 'por_cliente', '[]'::jsonb);
  END IF;

  WITH fees AS (
    SELECT
      COALESCE(ac.nome_fantasia, ac.nome, ec.nome_fantasia, ec.razao_social, '—') AS cliente_nome,
      COALESCE(c.cliente_id, c.erp_cliente_id) AS cliente_ref,
      -- valor mensal canônico: valor atual do contrato da GE quando houver (erp_contrato_id), senão o fee da agência
      COALESCE(CASE WHEN c.erp_contrato_id IS NOT NULL THEN gc.valor_atual ELSE c.fee_mensal END, 0) AS valor_mensal
    FROM agency_contratos c
    LEFT JOIN agency_clientes ac ON ac.id = c.cliente_id
    LEFT JOIN erp_clientes   ec ON ec.id = c.erp_cliente_id
    LEFT JOIN erp_contratos  gc ON gc.id = c.erp_contrato_id
    WHERE c.company_id = ANY(p_company_ids)
      AND c.tipo = 'recorrente'
      AND c.status = 'ativo'
  )
  SELECT COALESCE(sum(valor_mensal), 0), count(*) INTO v_total, v_n FROM fees;

  SELECT COALESCE(jsonb_agg(x ORDER BY x.mrr DESC), '[]'::jsonb) INTO v_por_cliente
  FROM (
    SELECT cliente_nome AS cliente, cliente_ref, sum(valor_mensal) AS mrr
    FROM fees
    GROUP BY cliente_nome, cliente_ref
  ) x;

  RETURN jsonb_build_object('total', v_total, 'n_fees', v_n, 'por_cliente', COALESCE(v_por_cliente, '[]'::jsonb));
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_mrr(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_mrr(uuid[]) TO authenticated;

COMMENT ON FUNCTION public.fn_pm_mrr(uuid[]) IS
  'P&M Z1 (CEO 28/11): MRR canônico da agência — fee recorrente ATIVO, valor da GE quando houver contrato GE. Fonte única de BI, Fees e Cobrança. Retorna { total, n_fees, por_cliente[] }.';
