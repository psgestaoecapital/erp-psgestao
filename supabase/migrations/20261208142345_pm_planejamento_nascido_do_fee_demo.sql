-- pm · tela 113 (Fees) · req e65d58a6 — seed SÓ-DEMO: planejamento nascido de um fee
-- Objetivo (RD-38): a tela /dashboard/pm/planejamento mostra o selo "Do fee" num planejamento
-- real da DEMO P&M, ligado ao fee recorrente do mesmo cliente do cadastro.
-- Hoje os 6 planejamentos da DEMO têm fee_id nulo (nenhum nasce do fee).
-- Liga o planejamento de dezembro da Clínica Sorriso Vale ao fee recorrente ativo do mesmo cliente
-- (agency_contratos.erp_cliente_id = planejamento.cliente_id). Aditiva e idempotente.
-- Escrita guardada por company_id da DEMO (is_demo). Sem DDL, sem RLS/permissão, sem dado de cliente real.

DO $$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-000000000002';  -- Agência (P&M) - DEMO
  v_plan uuid := '0f7508e2-04d3-43b9-b147-8c36bdcce0dc';  -- planejamento dez · Clínica Sorriso Vale (cliente_id 12e2bf12)
  v_fee  uuid := '09e20559-f938-4c13-82af-52dd034c8171';  -- fee recorrente ATIVO do mesmo cliente (erp_cliente_id 12e2bf12)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_demo AND is_demo = true) THEN
    RAISE NOTICE 'DEMO P&M nao encontrada ou nao e is_demo; seed ignorado.';
    RETURN;
  END IF;

  -- Só liga se o fee pertence à DEMO, está ativo e é do MESMO cliente do planejamento (coerência).
  UPDATE public.agency_planejamentos p
     SET fee_id = v_fee
   WHERE p.company_id = v_demo
     AND p.id = v_plan
     AND p.excluido_em IS NULL
     AND EXISTS (
       SELECT 1 FROM public.agency_contratos k
        WHERE k.id = v_fee
          AND k.company_id = v_demo
          AND k.status = 'ativo'
          AND k.erp_cliente_id = p.cliente_id
     );
END $$;
