-- P&M · tela 113 (Fees) · SÓ-DEMO · req d4eab5b8 — torna visível o bloco "pedido parado há N dias".
--
-- Problema (auditoria P&M-100 02/12): o selo "Enviado ao financeiro — aguardando ativar · parado há N dias"
-- nunca aparecia na DEMO, porque nenhum fee da DEMO tinha o erp_contrato_id apontando para um pedido da GE
-- com status 'solicitado'. Já existem pedidos 'solicitado' órfãos na DEMP; faltava só ligar 1 fee a um deles
-- e deixar o pedido "parado há alguns dias".
--
-- SÓ-DEMO: toda escrita guardada pelo id da empresa DEMO P&M (b0700000-0000-4000-a000-000000000002).
-- NÃO cria pedido novo (evita a trigger de avisos, que só dispara em INSERT ou UPDATE de status) e NÃO muda
-- o status de nada: só reaproveita um pedido 'solicitado' órfão, aproxima a data e liga o fee. Idempotente.

-- 1) escolhe 1 pedido 'solicitado' órfão da DEMP (nenhum fee aponta para ele) e o deixa "parado há ~6 dias".
--    Só mexe em created_at (não toca status -> trg_erp_contrato_avisos não dispara).
WITH alvo AS (
  SELECT ec.id
  FROM public.erp_contratos ec
  WHERE ec.company_id = 'b0700000-0000-4000-a000-000000000002'
    AND ec.status = 'solicitado'
    AND NOT EXISTS (SELECT 1 FROM public.agency_contratos ac WHERE ac.erp_contrato_id = ec.id)
  ORDER BY ec.created_at DESC
  LIMIT 1
)
UPDATE public.erp_contratos ec
SET created_at = now() - interval '6 days'
FROM alvo
WHERE ec.id = alvo.id
  AND ec.company_id = 'b0700000-0000-4000-a000-000000000002';

-- 2) liga 1 fee recorrente da DEMP (ainda sem elo com a GE) a esse pedido 'solicitado'.
--    Só preenche onde erp_contrato_id é NULL (idempotente) e exige que o pedido continue 'solicitado' e órfão.
WITH pedido AS (
  SELECT ec.id
  FROM public.erp_contratos ec
  WHERE ec.company_id = 'b0700000-0000-4000-a000-000000000002'
    AND ec.status = 'solicitado'
    AND NOT EXISTS (SELECT 1 FROM public.agency_contratos ac WHERE ac.erp_contrato_id = ec.id)
  ORDER BY ec.created_at DESC
  LIMIT 1
), fee AS (
  SELECT ac.id
  FROM public.agency_contratos ac
  WHERE ac.company_id = 'b0700000-0000-4000-a000-000000000002'
    AND ac.tipo = 'recorrente'
    AND ac.erp_contrato_id IS NULL
  ORDER BY ac.data_inicio
  LIMIT 1
)
UPDATE public.agency_contratos ac
SET erp_contrato_id = (SELECT id FROM pedido)
FROM fee
WHERE ac.id = fee.id
  AND ac.company_id = 'b0700000-0000-4000-a000-000000000002'
  AND ac.erp_contrato_id IS NULL
  AND EXISTS (SELECT 1 FROM pedido);
