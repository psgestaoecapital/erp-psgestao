-- SÓ-DEMO · Indústria Modelo (b0700000-...0005): semear o custo da matéria-prima por kg
-- (custo_mp_kg) das origens já montadas, para a tela /dashboard/produtividade/custo-produto
-- deixar de mostrar "Matéria-prima R$/kg da origem: sem dado".
-- Auditoria diária 08/12 (Eng. Chefe), part3.
--
-- Natureza: ADITIVA e IDEMPOTENTE (UPDATE só onde custo_mp_kg IS NULL; re-rodar não muda nada e
-- nunca sobrescreve valor já informado pelo usuário). GUARDADA por companies.is_demo = true.
-- Não há DDL, RLS, grant nem toque em dado de empresa real.
--
-- A conta da tela (fn__prod_custo_cascata) usa este valor assim:
--   mp_rs_kg = custo_mp_kg / (rendimento_da_origem / 100)
-- Ex.: Coxão duro ← Bola sem alcatra (rend. 22%): 22,90 / 0,22 = R$ 104,0909/kg.

DO $$
DECLARE
  c_demo constant uuid := 'b0700000-0000-4000-a000-000000000005';  -- Indústria Modelo - DEMO
  p_demo constant uuid := '49a0d5ae-c5f8-4969-a40e-46f800f1a2a1';  -- planta da DEMO Indústria
BEGIN
  -- Trava de segurança: só aplica se a empresa for mesmo DEMO.
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = c_demo AND is_demo = true) THEN
    RAISE NOTICE 'Empresa % não é DEMO; seed de custo_mp_kg ignorado.', c_demo;
    RETURN;
  END IF;

  -- Origem 283 · Bola sem alcatra (coxão/knuckle): R$ 22,90/kg
  UPDATE public.prod_montagem_origem
     SET custo_mp_kg = 22.90, custo_mp_atualizado_em = now(), updated_at = now()
   WHERE company_id = c_demo
     AND plant_id   = p_demo
     AND origem_produto_id = '87560fa3-e1a1-4e8e-823c-8cfd4295c141'
     AND custo_mp_kg IS NULL;

  -- Origem 284 · Bola com alcatra: R$ 24,50/kg
  UPDATE public.prod_montagem_origem
     SET custo_mp_kg = 24.50, custo_mp_atualizado_em = now(), updated_at = now()
   WHERE company_id = c_demo
     AND plant_id   = p_demo
     AND origem_produto_id = 'e3f3e0b5-2800-45a5-8832-8584a3cb6804'
     AND custo_mp_kg IS NULL;
END $$;
