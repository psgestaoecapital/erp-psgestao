-- SÓ-DEMO · P&M · tela 4 (req ff96f033) · dado de demonstração do painel "Orçado × Realizado".
-- Liga 3 jobs da campanha de clareamento (que já têm horas e custo apontados) à proposta
-- "Campanha de clareamento dental" e dá horas estimadas aos 2 itens dela, para o painel
-- orçado × realizado mostrar números de verdade na DEMO P&M.
--
-- SEGURANÇA: escreve APENAS na empresa DEMO P&M (b0700000-0000-4000-a000-000000000002), por ids fixos
-- e com cliente_id fixo nos jobs. Não toca empresa de cliente real. Idempotente (valores fixos; rodar de
-- novo não muda nada). Sem DDL de estrutura. Aditiva no sentido de só completar colunas já existentes.

DO $$
DECLARE
  v_demo   uuid := 'b0700000-0000-4000-a000-000000000002';
  v_prop   uuid := '1c8aa85d-d8be-451d-8d22-2ac43ae72bc5';  -- "Campanha de clareamento dental — mídia paga"
  v_cli    uuid := 'e7d1df48-a289-46ca-9358-5e9a22971c1d';  -- cliente da campanha (DEMO)
BEGIN
  -- só age se a proposta DEMO existir (DEMO pode ter sido resetada com outros ids)
  IF EXISTS (SELECT 1 FROM public.agency_propostas WHERE id = v_prop AND company_id = v_demo) THEN

    -- liga os 3 jobs de clareamento (mesmo cliente) à proposta
    UPDATE public.agency_jobs
       SET proposta_id = v_prop
     WHERE company_id = v_demo
       AND cliente_id = v_cli
       AND id IN (
         '2a759e0f-b0e0-44bd-85e4-bfe458147bcf',  -- Carrossel — 5 mitos do clareamento
         'aeef9edb-a46a-4fa4-8e45-4cc1c340fe05',  -- Reels — antes e depois
         '5dc420de-e580-471c-afaf-3f2f141ea418'   -- Outubro Rosa
       );

    -- horas estimadas dos itens da proposta (lado ORÇADO)
    UPDATE public.agency_proposta_itens
       SET horas_estimadas = 40
     WHERE id = '596d2157-8bfa-4bfd-8983-10c3f3674df0' AND proposta_id = v_prop;  -- Criação de campanha
    UPDATE public.agency_proposta_itens
       SET horas_estimadas = 20
     WHERE id = '7b0ac503-64fa-41a5-9f16-4b8f021281b5' AND proposta_id = v_prop;  -- Gestão de tráfego

  END IF;
END $$;
