-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 222 (HB4, Ref. mercado)
-- "Portal/app do encarregado: pede material e ve o saldo do contrato, com o custo visivel so para os
--  papeis autorizados". 1 requisito essencial sem cobertura. Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  NAO ha portal/app do encarregado. A requisicao de material acontece na tela da obra
--    (src/app/dashboard/projetos/obras/[id]/materiais/page.tsx), de uso geral (desktop), sem um canal
--    dedicado ao encarregado em campo. Busca por "encarregado" em src/ nao retorna tela/rota.
--  FALTA: (a) saldo do CONTRATO visivel para o encarregado ao pedir; (b) visibilidade de CUSTO
--    condicionada ao papel autorizado. Por isso: AUSENTE.
INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('c36f7b6e-c908-4dda-85aa-e015cac13da1', 'ausente',
   'Nao ha portal/app do encarregado (busca por "encarregado" em src/ sem tela/rota). A requisicao de material e na tela da obra (materiais/page.tsx), uso geral desktop, sem canal do encarregado em campo, sem saldo do CONTRATO na pedida e sem custo condicionado ao papel autorizado.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
