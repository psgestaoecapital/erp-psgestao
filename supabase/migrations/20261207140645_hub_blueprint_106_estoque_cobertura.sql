-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 106
-- "Ref. mercado · HB1 · Suprimentos - Estoque" (2 essenciais: movimento de estoque da obra
-- com consumo/transferencia/realocacao/devolucao/entrada; e inicializacao/saldo inicial por obra).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO + BANCO
-- (RD-38), sem alterar nenhum requisito, sem tocar menu/layout e sem tocar dado de cliente.
-- Resultado honesto: 0 atendido - 2 parcial - 0 ausente.
--
-- Evidencia lida ao vivo (origin/main) + prova no banco (DEMO Construtora Modelo b0700000-...0006):
--  - PS tem estoque GENERICO: erp_estoque_movimentacoes (tipos ao vivo: entrada, saida, venda,
--    ajuste_positivo, ajuste_negativo) por LOCAL (erp_estoque_locais: nome/descricao/endereco,
--    sem obra); tela src/app/dashboard/estoque/page.tsx.
--  - Prova estrutural (RD-38): erp_estoque_movimentacoes tem 0 colunas de obra/centro de custo
--    (obra_id/centro_custo_id/projeto_id = 0) e 0 colunas de transferencia/apropriacao
--    (local_origem_id/local_destino_id/apropriacao_item_id = 0). Logo NAO ha consumo por obra,
--    transferencia entre obras, realocacao de apropriacao nem apropriacao a item de orcamento.
--  - No Hub-obra, a aba Materiais so GERA REQUISICAO DE COMPRA na GE
--    (src/app/dashboard/projetos/obras/[id]/materiais/page.tsx -> fn_obra_requisicao_criar), e o
--    proprio arquivo declara: "a compra/estoque continuam da GE — aqui so nasce o pedido".
--  - Saldo inicial existe generico: tipo 'entrada' motivo 'inventario_inicial' + ajuste por
--    inventario (INV-2026-xxxx) em erp_estoque_movimentacoes, mas nao por obra/centro de custo.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('5228bbde-6282-45ad-b187-55f24eaad287', 'parcial',
   'PARCIAL: PS tem movimento de estoque GENERICO em erp_estoque_movimentacoes (tipos ao vivo: entrada, saida, venda, ajuste_positivo, ajuste_negativo) por local (erp_estoque_locais) e a tela src/app/dashboard/estoque/page.tsx. Prova RD-38 na DEMO Construtora (b0700000-...0006): erp_estoque_movimentacoes tem 0 colunas de obra/centro de custo e 0 de transferencia origem/destino/apropriacao. Falta: consumo por obra, transferencia entre obras, realocacao de apropriacao e apropriacao a item de orcamento; no Hub a aba Materiais da obra so gera requisicao de compra para a GE (fn_obra_requisicao_criar).'),
  ('56c48355-7a4e-4e0e-9415-fa57e74ae7dd', 'parcial',
   'PARCIAL: PS inicializa saldo de estoque de forma GENERICA — tipo entrada com motivo inventario_inicial e ajuste por inventario (INV-2026-xxxx) em erp_estoque_movimentacoes. Falta: inicializacao de saldo por OBRA/centro de custo com documento de estorno + documento de inicializacao e apropriacao conforme o nivel da obra (erp_estoque_movimentacoes tem 0 colunas de obra/centro de custo, prova RD-38 na DEMO Construtora b0700000-...0006).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
