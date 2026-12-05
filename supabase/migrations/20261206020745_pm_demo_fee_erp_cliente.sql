-- P&M · tela 113 (Fees) · SÓ-DEMO · req e65d58a6 — vínculo erp_cliente_id dos fees da DEMO.
--
-- Problema (auditoria P&M-100 02/12): só 1 dos 6 fees da DEMO P&M tinha erp_cliente_id, então o seletor
-- "Gerar o mês do fee" (Planejamento) ficava vazio para 5 clientes. Cada fee já tem cliente da agência
-- (agency_clientes) e esse cliente já tem o espelho na GE (agency_clientes.erp_cliente_id); só faltava
-- copiar esse vínculo para o próprio fee (agency_contratos.erp_cliente_id).
--
-- SÓ-DEMO: toda escrita é guardada pelo id da empresa DEMO P&M (b0700000-0000-4000-a000-000000000002).
-- Aditiva e idempotente: só preenche onde está NULL, copiando de dado já existente (nunca inventa cliente).
UPDATE public.agency_contratos ac
SET erp_cliente_id = cl.erp_cliente_id
FROM public.agency_clientes cl
WHERE ac.cliente_id = cl.id
  AND ac.company_id = 'b0700000-0000-4000-a000-000000000002'
  AND cl.company_id = 'b0700000-0000-4000-a000-000000000002'
  AND ac.erp_cliente_id IS NULL
  AND cl.erp_cliente_id IS NOT NULL;
