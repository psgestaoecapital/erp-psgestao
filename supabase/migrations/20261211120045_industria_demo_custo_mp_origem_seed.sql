-- Auditoria diária 08/12 (Eng. Chefe), item 3 · DEMO Indústria incompleta.
-- /dashboard/produtividade/custo-produto mostrava "Matéria-prima R$/kg da origem: sem dado"
-- porque as 2 origens montadas da planta DEMO estavam com prod_montagem_origem.custo_mp_kg = NULL.
-- Aqui semeamos SÓ-DEMO um custo de matéria-prima (R$/kg) de referência de mercado para cada origem,
-- para o custo-produto da DEMO sair da cascata sem a linha "sem dado".
--
-- SÓ-DEMO: toda escrita é guardada pela empresa DEMO (companies.is_demo = true e o id b0700000-…0005).
-- Idempotente: só preenche onde ainda está NULL (não sobrescreve valor digitado depois).
-- Valores genéricos de referência de mercado (cortes bovinos) — nada de dado de cliente real.

UPDATE public.prod_montagem_origem AS mo
SET custo_mp_kg = v.valor,
    custo_mp_atualizado_em = now(),
    updated_at = now()
FROM (VALUES
  ('87560fa3-e1a1-4e8e-823c-8cfd4295c141'::uuid, 24.50::numeric),  -- 283 Bola sem alcatra
  ('e3f3e0b5-2800-45a5-8832-8584a3cb6804'::uuid, 26.80::numeric)   -- 284 Bola com alcatra
) AS v(origem_produto_id, valor)
WHERE mo.origem_produto_id = v.origem_produto_id
  AND mo.company_id = 'b0700000-0000-4000-a000-000000000005'::uuid
  AND mo.plant_id   = '49a0d5ae-c5f8-4969-a40e-46f800f1a2a1'::uuid
  AND mo.custo_mp_kg IS NULL
  AND EXISTS (
    SELECT 1 FROM public.companies c
    WHERE c.id = mo.company_id AND c.is_demo = true
  );
