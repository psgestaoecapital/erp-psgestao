-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 248 (HB1, Ref. mercado)
-- "Lista de compra da obra gerada a partir do orcamento conforme o cronograma, e compra pela curva ABC
--  com saldo orcado - comprado". 1 requisito essencial sem cobertura. Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Primitivos adjacentes existem, mas NAO o fluxo pedido:
--   - "lista de compra" na calculadora (src/app/dashboard/projetos/calculadora/page.tsx) e um texto
--     estatico por sistema de parede/forro, NAO a lista da obra gerada do orcamento.
--   - aba "abc" no estoque (src/app/dashboard/commerce/estoque/page.tsx) e curva ABC de ESTOQUE, nao
--     compra por ABC do orcamento.
--  FALTA: lista de compra da obra a partir do orcamento CONFORME O CRONOGRAMA e compra pela curva ABC
--    com saldo ORCADO - COMPRADO. Por isso: AUSENTE.
INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('9bf06e2b-8f3f-44a7-88d9-4e91b355eb45', 'ausente',
   'Primitivos adjacentes existem (texto "lista de compra" por sistema na calculadora; aba ABC de ESTOQUE no commerce/estoque), mas NAO o fluxo: lista de compra da obra gerada do orcamento CONFORME O CRONOGRAMA e compra pela curva ABC com saldo ORCADO - COMPRADO. Sem geracao por cronograma nem saldo orcado-comprado de compra.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
