-- SÓ-DEMO · Indústria/frigorífico · DEMO Construtora/Indústria Modelo (b0700000-…0005)
-- Auditoria diária 10/12 (Eng. Chefe), tela 79 /dashboard/produtividade/custo-produto:
-- a matéria-prima aparecia como "sem dado" porque prod_montagem_origem.custo_mp_kg = NULL
-- nas 2 origens da DEMO ("Bola sem alcatra" e "Bola com alcatra"). Com o custo da MP ausente
-- a cascata de custo do produto fica incompleta (pendência "sem_custo_mp" em src/lib/producao/montar.ts).
--
-- Esta migration é ADITIVA e SÓ-DEMO: toda escrita é guardada pelo id da empresa DEMO
-- (b0700000-0000-4000-a000-000000000005) e só preenche quando o campo ainda está NULL
-- (idempotente — não sobrescreve valor informado depois). Não altera estrutura, não toca
-- dado de cliente real, não mexe em RLS/permissão.
--
-- Valores demonstrativos de R$/kg da origem (carcaça/porção de entrada do frigorífico),
-- escolhidos só para a DEMO mostrar a conta fechando — não são preço de nenhum cliente.

DO $$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-000000000005';
BEGIN
  -- Bola sem alcatra (origem 87560fa3): R$ 23,00/kg
  UPDATE public.prod_montagem_origem
     SET custo_mp_kg = 23.00,
         custo_mp_atualizado_em = now()
   WHERE company_id = v_demo
     AND origem_produto_id = '87560fa3-e1a1-4e8e-823c-8cfd4295c141'
     AND custo_mp_kg IS NULL;

  -- Bola com alcatra (origem e3f3e0b5): R$ 25,50/kg (inclui porção nobre da alcatra)
  UPDATE public.prod_montagem_origem
     SET custo_mp_kg = 25.50,
         custo_mp_atualizado_em = now()
   WHERE company_id = v_demo
     AND origem_produto_id = 'e3f3e0b5-2800-45a5-8832-8584a3cb6804'
     AND custo_mp_kg IS NULL;
END $$;
