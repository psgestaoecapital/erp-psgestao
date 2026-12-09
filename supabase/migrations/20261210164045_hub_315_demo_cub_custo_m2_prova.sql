-- Hub · Gestão de Obras · Orçamento por EAP (blueprint vivo tela 315) · req ecd5fc8b
-- "Custo por m² da obra e % sobre o CUB do mês de referência."
--
-- A tela e o banco (projetos_orcamento_cub + fn_projetos_orcamento_cub_salvar + o KPI "Custo/m² sobre o CUB"
-- e o card "CUB de referência", chaves de ajuda projetos.orcamento_eap.cub_referencia e .custo_m2_vs_cub)
-- JÁ ESTÃO na main. O indicador não aparecia na empresa DEMO porque a única obra DEMO com orçamento
-- estruturado por EAP não tinha área construída nem CUB de referência. Esta migration é SÓ-DEMO e aditiva:
-- deixa a jornada custo/m² × CUB provável (RD-38) na DEMO Construtora (b0700000-…-006).
--
-- Nada é apagado nem recalculado; nenhuma empresa de cliente é tocada (guarda por company_id + is_demo).

-- (a) Área construída da obra DEMO que tem o orçamento estruturado por EAP (só se ainda estiver vazia).
--     Obra: "Piso industrial – câmara fria e expedição · Frigorífico Oeste" (orçamento 5a13214a-…, total EAP R$ 237.437,50).
UPDATE public.projetos_obras o
   SET area_construida_m2 = 420.00
 WHERE o.id = '5a016907-af97-4736-bea4-8057380f3966'
   AND o.company_id = 'b0700000-0000-4000-a000-000000000006'
   AND o.company_id IN (SELECT id FROM public.companies WHERE is_demo = true)
   AND o.area_construida_m2 IS NULL;

-- (b) CUB de referência desse orçamento DEMO (idempotente: não sobrescreve se já houver).
--     CUB R8-N SC, nov/2026 ≈ R$ 2.600,00/m² → custo/m² 565,33 = 21,7% do CUB (serviço parcial de piso).
INSERT INTO public.projetos_orcamento_cub (orcamento_id, company_id, cub_m2, competencia, observacao)
SELECT '5a13214a-21b3-43f8-bf5f-2b472cdffc36', 'b0700000-0000-4000-a000-000000000006', 2600.00, DATE '2026-11-01', 'CUB R8-N SC · referência DEMO'
WHERE EXISTS (SELECT 1 FROM public.companies WHERE id = 'b0700000-0000-4000-a000-000000000006' AND is_demo = true)
ON CONFLICT (orcamento_id) DO NOTHING;
