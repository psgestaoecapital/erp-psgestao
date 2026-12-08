-- Hub · PDF da proposta DEMO-ORC-FC1 — bloco da PRESTADORA e datas (auditoria do CEO 08/12, item 3).
-- Na DEMO, a prestadora (Construtora Modelo · DEMO) não tinha endereço e o orçamento estava com datas
-- vencidas (emissão/validade no passado) e prazo de execução zerado. Aqui, SÓ na empresa DEMO:
--  (a) preenche o endereço da prestadora (Concórdia/SC, cidade da obra DEMO);
--  (b) datas do orçamento relativas a HOJE (emissão = hoje-5, validade = hoje+25), para não aparecer vencida;
--  (c) prazo de execução quando estiver zerado (90 dias) — campo já existe no orçamento.
-- Aditivo e idempotente; sem DDL; não toca dado de cliente real (guarda dura por is_demo + ids da DEMO).
-- Telefone/e-mail da prestadora NÃO entram aqui: a tabela companies não tem essas colunas (decisão de núcleo).
-- Code: auditor_pdca_1
--
-- Prova RD-38 (produção, leitura): companies logradouro/cidade/cep = null; orçamento data_emissao=2026-09-09,
-- data_validade=2026-10-09 (vencida), prazo_entrega_dias=0. Depois: endereço preenchido, validade > hoje, prazo=90.

DO $$
DECLARE
  v_company uuid := 'b0700000-0000-4000-a000-000000000006';   -- Construtora Modelo · DEMO (FC Pisos)
  v_orc     uuid := '5a13214a-21b3-43f8-bf5f-2b472cdffc36';   -- orçamento DEMO-ORC-FC1
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_company AND c.is_demo = true) THEN
    RAISE NOTICE 'empresa % não é DEMO — ajuste pulado', v_company; RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.erp_orcamentos o WHERE o.id = v_orc AND o.company_id = v_company) THEN
    RAISE NOTICE 'orçamento % ausente na DEMO — ajuste pulado', v_orc; RETURN;
  END IF;

  -- (a) Endereço da prestadora (só preenche o que estiver vazio; idempotente).
  UPDATE public.companies
     SET logradouro = COALESCE(NULLIF(btrim(logradouro), ''), 'Rua das Indústrias'),
         numero     = COALESCE(NULLIF(btrim(numero), ''), '500'),
         bairro     = COALESCE(NULLIF(btrim(bairro), ''), 'Industrial'),
         cidade     = COALESCE(NULLIF(btrim(cidade), ''), 'Concórdia'),
         cep        = COALESCE(NULLIF(btrim(cep), ''), '89700-000')
   WHERE id = v_company AND is_demo = true;

  -- (b) Datas relativas a hoje (não mostrar proposta vencida na DEMO).
  UPDATE public.erp_orcamentos
     SET data_emissao  = current_date - 5,
         data_validade = current_date + 25
   WHERE id = v_orc AND company_id = v_company;

  -- (c) Prazo de execução quando estiver zerado/nulo (idempotente).
  UPDATE public.erp_orcamentos
     SET prazo_entrega_dias = 90
   WHERE id = v_orc AND company_id = v_company
     AND COALESCE(prazo_entrega_dias, 0) = 0;
END $$;
