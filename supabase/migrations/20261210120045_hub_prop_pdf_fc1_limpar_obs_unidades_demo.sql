-- Hub · PDF da proposta DEMO-ORC-FC1 — limpeza de DADOS da DEMO (auditoria do CEO 08/12).
-- (1) Tira o marcador técnico "seed-eap315:" das observações dos itens (vazava no PDF do cliente).
-- (2) Padroniza o símbolo da unidade: "m2" -> "m²", "ml" (metro linear) -> "m" (nunca "ml", que lê mililitro).
-- SÓ na empresa DEMO (companies.is_demo = true) e só no orçamento dela. Aditivo, idempotente, sem DDL.
-- Não toca dado de cliente real (guarda dura por is_demo + ids da DEMO).
-- Code: auditor_pdca_1
--
-- Prova RD-38 (antes): 3 itens com observacao 'seed-eap315:...'; unidades 'm2' (3) e 'ml' (2) no orçamento.
-- Prova RD-38 (depois): 0 observacao com prefixo 'seed-'; 0 unidade 'm2'/'ml'; mesma contagem de 8 itens, totais inalterados.

DO $$
DECLARE
  v_company uuid := 'b0700000-0000-4000-a000-000000000006';   -- Construtora Modelo · DEMO (FC Pisos)
  v_orc     uuid := '5a13214a-21b3-43f8-bf5f-2b472cdffc36';   -- orçamento DEMO-ORC-FC1
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_company AND c.is_demo = true) THEN
    RAISE NOTICE 'empresa % não é DEMO — limpeza pulada', v_company; RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.erp_orcamentos o WHERE o.id = v_orc AND o.company_id = v_company) THEN
    RAISE NOTICE 'orçamento % ausente na DEMO — limpeza pulada', v_orc; RETURN;
  END IF;

  -- (1) Remove o prefixo técnico de seed da observação (idempotente: só linhas que ainda têm o prefixo).
  UPDATE public.erp_orcamentos_itens
     SET observacoes = regexp_replace(observacoes, '^\s*seed-[a-z0-9_-]*:\s*', '')
   WHERE company_id = v_company
     AND orcamento_id = v_orc
     AND observacoes ~* '^\s*seed-[a-z0-9_-]*:';

  -- (2) Símbolo correto da unidade (texto livre -> símbolo do cadastro). Idempotente por igualdade exata.
  UPDATE public.erp_orcamentos_itens
     SET unidade = 'm²'
   WHERE company_id = v_company AND orcamento_id = v_orc AND unidade = 'm2';
  UPDATE public.erp_orcamentos_itens
     SET unidade = 'm'
   WHERE company_id = v_company AND orcamento_id = v_orc AND unidade = 'ml';
END $$;
