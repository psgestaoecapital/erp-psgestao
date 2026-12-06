-- SÓ-DEMO · caixa-grupo (/dashboard/financeiro/caixa-grupo)
-- Gap PDCA (auditor): a coluna BANCO (EXTRATO) e a DIFERENÇA ficam "— sem extrato" na
-- DEMO-GE Conta Corrente, então o usuário não consegue conferir caixa × banco.
--
-- Causa-raiz (RD-38, provado no dado): fn_demo_seed_ge_bancos (merged na #5868) já nasce com
-- saldo_extrato=16030,00 na Conta Corrente, MAS esse valor só é aplicado quando o fn_demo_reset
-- roda — e o reset da DEMO-GE está estourando (poluição E2E). Este patch SÓ-DEMO carimba o mesmo
-- valor do seed diretamente na conta ativa, sem tocar o fn_demo_reset (alto blast-radius).
--
-- Consistência com o seed canônico (fonte da verdade):
--   DEMO-GE Conta Corrente: saldo_atual=18250,00 · saldo_extrato=16030,00 (DIFERENÇA=2.220,00,
--   coerente com os movimentos pendentes do lote OFX de demonstração).
--   DEMO-GE Caixa: permanece "— sem extrato" DE PROPÓSITO (caixa interno não tem extrato bancário).
--
-- Segurança: aditivo/corretivo, idempotente, toca APENAS a empresa DEMO-GE (duplo-guard
-- companies.is_demo=true E id fixo b0700000-…-004), nenhuma estrutura/RLS/função alterada,
-- nenhum dado de cliente. RD-38 provado (BEGIN…ROLLBACK, timeout curto): 1 linha afetada.

UPDATE public.erp_banco_contas bc
   SET saldo_extrato        = 16030.00,
       saldo_extrato_em     = now(),
       saldo_extrato_origem = 'Extrato OFX · DEMO-GE'
  FROM public.companies c
 WHERE bc.company_id = c.id
   AND c.id = 'b0700000-0000-4000-a000-000000000004'
   AND c.is_demo = true
   AND bc.nome = 'DEMO-GE Conta Corrente'
   AND bc.tipo_conta = 'corrente'
   AND bc.ativo = true
   AND bc.saldo_extrato IS DISTINCT FROM 16030.00;
