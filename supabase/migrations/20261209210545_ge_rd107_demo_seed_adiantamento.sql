-- Gestão Empresarial · Fiscal · RADAR RD-107 · Reauditoria da "Nota de adiantamento"
-- Objetivo: semear SOMENTE na empresa DEMO Comércio (GE) dados que provem o cálculo da
-- função public.fn_fiscal_nota_adiantamento_pendencias — hoje a DEMO não tem recebível que
-- caracterize adiantamento (0 pendências), então a reauditoria não consegue provar o cálculo.
-- Ordem da caixa aud8claudeps · Eng. Chefe #9099edda ("semeie na DEMO GE 1 nota de adiantamento
-- no prazo e 1 vencida; mostre o resultado esperado calculado à mão × o que a função devolve").
--
-- Norma/contexto: RD-107 (cumprimento legal rastreável). A obrigação da nota de adiantamento
-- nasce quando o dinheiro entra (recebível baixado, vinculado a pedido/contrato) ANTES do
-- faturamento. A função define prazo = LEAST(data_pagamento + 5 dias, 3º dia do mês seguinte).
--
-- SEGURANÇA / RD-69 / LGPD:
--   * Escreve APENAS na empresa DEMO Comércio (GE) id b0700000-0000-4000-a000-000000000004,
--     e só se companies.is_demo = true (guarda WHERE EXISTS). Nenhum dado de cliente real.
--   * ADITIVA e IDEMPOTENTE: ids fixos + ON CONFLICT (id) DO NOTHING. Sem DDL, sem UPDATE/DELETE.
--   * Datas relativas a CURRENT_DATE (corretas em qualquer dia de aplicação): uma no prazo,
--     uma vencida. Vínculo com contrato DEMO existente CTR-2026-0001 (fe0720e2-...).
--   * RD-100: nenhum nome de sistema de terceiro.
--
-- PROVA (RD-38) — rodado nesta sessão em transação BEGIN/ROLLBACK contra a produção
-- (DEMO GE, current_date 2026-12-07), ANTES desta migration:
--   * ANTES do seed: fn_..._pendencias(DEMO GE) => {total:0, no_prazo:0, vencidos:0, valor_total:0}
--   * DEPOIS do seed (cálculo à mão × função):
--       - sinal   R$1.000,00 pago em CURRENT_DATE     -> prazo = +5d (ou 3º do mês seguinte, o menor)
--                 => situacao "no_prazo"  (função: no_prazo, prazo 2026-12-12, dias_restantes 5)  ✓
--       - vencida R$2.500,00 paga em CURRENT_DATE-40   -> prazo = pagamento+5 (2026-11-02)
--                 => situacao "vencido"   (função: vencido, prazo 2026-11-02, dias_restantes -35) ✓
--     Resumo esperado = função devolvida: total 2, no_prazo 1, vencidos 1, valor_total 3.500,00.

INSERT INTO public.erp_receber
  (id, company_id, cliente_id, cliente_nome, descricao, categoria,
   valor, valor_pago, data_emissao, data_vencimento, data_pagamento, data_competencia,
   status, forma_pagamento, contrato_id)
SELECT v.id, v.company_id, v.cliente_id, v.cliente_nome, v.descricao, v.categoria,
       v.valor, v.valor_pago, v.data_emissao, v.data_vencimento, v.data_pagamento, v.data_competencia,
       v.status, v.forma_pagamento, v.contrato_id
FROM (VALUES
  -- A) Adiantamento NO PRAZO: sinal recebido hoje, sem NF emitida ainda
  ('b0700000-0000-4000-a004-00000ad10001'::uuid,
   'b0700000-0000-4000-a000-000000000004'::uuid,
   '01039bd8-99a2-448d-b399-3e9a366d5623'::uuid, 'Cliente Demo PF 12',
   'Adiantamento de contrato — sinal (DEMO)', 'Serviços',
   1000.00::numeric, 1000.00::numeric,
   CURRENT_DATE, CURRENT_DATE + 30, CURRENT_DATE, CURRENT_DATE,
   'pago', 'pix', 'fe0720e2-dc7e-4f42-a75c-86aad2b0f9dd'::uuid),
  -- B) Adiantamento VENCIDO: parcela recebida há 40 dias, prazo da nota já passou
  ('b0700000-0000-4000-a004-00000ad10002'::uuid,
   'b0700000-0000-4000-a000-000000000004'::uuid,
   '01039bd8-99a2-448d-b399-3e9a366d5623'::uuid, 'Cliente Demo PF 12',
   'Adiantamento de contrato — parcela vencida (DEMO)', 'Serviços',
   2500.00::numeric, 2500.00::numeric,
   CURRENT_DATE - 40, CURRENT_DATE - 10, CURRENT_DATE - 40, CURRENT_DATE - 40,
   'pago', 'pix', 'fe0720e2-dc7e-4f42-a75c-86aad2b0f9dd'::uuid)
) AS v(id, company_id, cliente_id, cliente_nome, descricao, categoria,
       valor, valor_pago, data_emissao, data_vencimento, data_pagamento, data_competencia,
       status, forma_pagamento, contrato_id)
WHERE EXISTS (
  SELECT 1 FROM public.companies c
  WHERE c.id = 'b0700000-0000-4000-a000-000000000004'::uuid AND c.is_demo = true
)
ON CONFLICT (id) DO NOTHING;
