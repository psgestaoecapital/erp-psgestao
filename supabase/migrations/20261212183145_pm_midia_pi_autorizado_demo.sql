-- pm · tela 117 (Mídia/PI) · req cc482b87 — seed SÓ-DEMO: 1 PI autorizado com título a pagar (GE)
-- Objetivo (RD-38): a coluna "Título a pagar (GE)" da tela /dashboard/pm/midia mostra o título real
-- de um PI autorizado da DEMO P&M (hoje os 2 PIs da DEMO são rascunho, sem título → coluna "—").
-- Autoriza o PI-0001 (Rádio Cidade FM) pela RPC OFICIAL fn_pm_pi_autorizar, que gera o título PREVISTO
-- a pagar na GE (erp_pagar, categoria Mídia, status 'aberto') de forma idempotente e com guarda de empresa.
-- Nada é escrito à mão em erp_pagar: usa o mesmo caminho do botão da tela (fatia b · #6781).
-- Escrita guardada por company_id da DEMO (is_demo). Sem DDL, sem RLS/permissão, sem dado de cliente real.

DO $$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-000000000002';  -- Agência (P&M) - DEMO
  v_pi   uuid := 'b0d10000-0000-4000-a000-0000000000a1';  -- PI-0001 (Rádio Cidade FM) da DEMO
  v_res  jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_demo AND is_demo = true) THEN
    RAISE NOTICE 'DEMO P&M nao encontrada ou nao e is_demo; seed ignorado.';
    RETURN;
  END IF;

  -- Só autoriza se o PI é da DEMO e ainda é rascunho (idempotente: a própria RPC não duplica o título).
  IF EXISTS (
    SELECT 1 FROM public.agency_pi
     WHERE id = v_pi AND company_id = v_demo AND excluido_em IS NULL AND situacao = 'rascunho'
  ) THEN
    v_res := public.fn_pm_pi_autorizar(v_pi);
    RAISE NOTICE 'fn_pm_pi_autorizar(PI-0001) => %', v_res;
  END IF;
END $$;
