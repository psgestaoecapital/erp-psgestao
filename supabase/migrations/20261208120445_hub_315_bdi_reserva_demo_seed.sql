-- Hub · Obras · tela 315 (orçamento por EAP) · SÓ-DEMO · RD-38
-- Objetivo: tornar DEMONSTRÁVEIS na empresa Hub DEMO os cartões de indiretos do
-- orçamento recém-entregues — BDI (benefícios e despesas indiretas) e a reserva
-- de riscos/pós-obra. Hoje (06/12) nenhum dos 7 orçamentos da DEMO Hub tem BDI
-- nem reserva preenchidos, então o cliente/auditor abre a tela e vê os dois
-- cartões zerados, sem o preço de venda projetado.
--
-- Único orçamento da DEMO Hub com árvore EAP (projetos_orcamento_item_eap) é o
-- da obra "Piso industrial – câmara fria e expedição · Frigorífico Oeste"
-- (orcamento_id 5a13214a-21b3-43f8-bf5f-2b472cdffc36), base da EAP = R$ 237.437,50.
--   BDI 25%  -> preço de venda projetado = 237437,50 × 1,25 = R$ 296.796,88
--   Reserva  -> riscos 5% + pós-obra 3% do custo (cartão de reserva)
--
-- SEGURANÇA / SÓ-DEMO:
--   * escrita guardada pelo company_id da empresa Hub DEMO (b0700000-…-006) E pela
--     conferência de que o orçamento pertence a uma obra dessa mesma empresa DEMO;
--   * aditiva (só INSERT), idempotente (ON CONFLICT (orcamento_id) DO NOTHING — PK);
--   * não altera estrutura, nem dado de cliente real, nem RLS/grants.

INSERT INTO public.projetos_orcamento_bdi (orcamento_id, company_id, bdi_pct, observacao)
SELECT o.orcamento_id,
       o.company_id,
       25,
       'DEMO: BDI de referência do orçamento da obra (indiretos sobre o custo da EAP).'
FROM public.projetos_obras o
WHERE o.company_id = 'b0700000-0000-4000-a000-000000000006'::uuid
  AND o.orcamento_id = '5a13214a-21b3-43f8-bf5f-2b472cdffc36'::uuid
ON CONFLICT (orcamento_id) DO NOTHING;

INSERT INTO public.projetos_orcamento_reserva (orcamento_id, company_id, riscos_pct, pos_obra_pct, observacao)
SELECT o.orcamento_id,
       o.company_id,
       5,
       3,
       'DEMO: reserva de riscos/imprevistos e pós-obra do orçamento (indiretos).'
FROM public.projetos_obras o
WHERE o.company_id = 'b0700000-0000-4000-a000-000000000006'::uuid
  AND o.orcamento_id = '5a13214a-21b3-43f8-bf5f-2b472cdffc36'::uuid
ON CONFLICT (orcamento_id) DO NOTHING;
