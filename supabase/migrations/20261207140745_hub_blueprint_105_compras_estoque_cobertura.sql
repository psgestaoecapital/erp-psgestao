-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 105
-- "Ref. mercado · HB1 · Suprimentos - Compras" (1 essencial: atender a solicitacao de compra pelo
-- estoque da obra, ou por transferencia de outra obra — Atendimento de Solicitacao por Estoque).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO + BANCO
-- (RD-38), sem alterar nenhum requisito, sem tocar menu/layout e sem tocar dado de cliente.
-- Resultado honesto: 0 atendido - 1 parcial - 0 ausente.
--
-- Evidencia lida ao vivo (origin/main) + prova no banco (DEMO Construtora Modelo b0700000-...0006):
--  - PS modela reserva de material POR OBRA: tabela obra_reserva_material
--    (colunas: obra_id, produto_id, quantidade, situacao) — citada em src/lib/produtos/vinculosProduto.ts.
--  - Porem NAO ha tela/RPC que ATENDA uma solicitacao de compra consumindo esse estoque da obra:
--    obra_reserva_material aparece so como metadado de vinculo de produto, sem fluxo na UI; a aba
--    Materiais da obra (src/app/dashboard/projetos/obras/[id]/materiais/page.tsx -> fn_obra_requisicao_criar)
--    so gera requisicao de compra para a GE.
--  - Transferencia de OUTRA obra: ausente. Prova RD-38: erp_estoque_movimentacoes tem 0 colunas de
--    transferencia origem/destino/apropriacao e 0 colunas de obra/centro de custo.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('187a3eb3-4b9a-44e6-bd3a-0a3369d087a9', 'parcial',
   'PARCIAL: PS modela reserva de material POR OBRA em obra_reserva_material (obra_id, produto_id, quantidade, situacao; citada em src/lib/produtos/vinculosProduto.ts). Falta: tela/RPC que ATENDA a solicitacao de compra consumindo o estoque da obra (a tabela aparece so como metadado de vinculo de produto, sem fluxo na UI; a aba Materiais da obra so gera requisicao de compra para a GE via fn_obra_requisicao_criar) e a transferencia de outra obra (prova RD-38 na DEMO Construtora b0700000-...0006: erp_estoque_movimentacoes tem 0 colunas de transferencia origem/destino/apropriacao e 0 de obra/centro de custo).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
