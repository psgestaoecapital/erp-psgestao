-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 260 (HB4, Ref. mercado)
-- "Estoque no VEICULO da equipe como local de estoque, com minimo, reabastecimento e baixa automatica
--  pela OS". 1 requisito essencial sem cobertura. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar
-- requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Primitivos existem, mas NAO o pedido:
--   - erp_estoque_locais (locais de estoque: nome, responsavel, principal) e erp_estoque_movimentacoes
--     (com ref_tipo/ref_id) permitem movimentar por local e referenciar origem.
--   - a aba "veiculos" do commerce/estoque (src/app/dashboard/commerce/estoque/page.tsx) e o estoque de
--     veiculos para REVENDA (patio), nao o veiculo da equipe como local movel de material.
--  FALTA: veiculo da equipe como LOCAL de estoque, com MINIMO e REABASTECIMENTO por local
--    (erp_estoque_locais nao tem coluna de minimo/reabastecimento) e BAIXA AUTOMATICA pela OS no
--    veiculo. Por isso: AUSENTE.
INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('29bf56d3-a11c-4216-bbb2-b642df443b92', 'ausente',
   'Primitivos existem (erp_estoque_locais: nome/responsavel/principal; erp_estoque_movimentacoes com ref_tipo/ref_id; aba "veiculos" do commerce/estoque e estoque de REVENDA/patio). FALTA veiculo da equipe como LOCAL de estoque com MINIMO e REABASTECIMENTO por local (erp_estoque_locais sem coluna de minimo/reabastecimento) e BAIXA AUTOMATICA pela OS no veiculo.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
