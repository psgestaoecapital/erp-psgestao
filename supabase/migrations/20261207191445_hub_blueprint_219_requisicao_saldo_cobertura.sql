-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 219 (HB1, Ref. mercado)
-- "Requisicao de material da obra em 1 passo, a partir do SALDO do orcamento". 1 requisito essencial
-- sem cobertura. Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS),
-- reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  A requisicao de material NASCE do item de escopo da obra e gera, em 1 PASSO, a solicitacao de
--    compra na GE (src/app/dashboard/projetos/obras/[id]/materiais/page.tsx; RPC fn_obra_requisicao_criar
--    REUSA fn_compras_solicitacao_salvar; tabela projetos_obra_requisicao: obra_id, solicitacao_id,
--    qtd_itens). O "1 passo" esta ATENDIDO.
--  FALTA o "a partir do SALDO do orcamento": a tela lista os itens de escopo (projetos_obra_item) por
--    quantidade_contratada, mas NAO calcula nem mostra o saldo requisitavel (orcado - ja requisitado);
--    nao ha controle de saldo por item nem trava de over-requisicao. Por isso: PARCIAL.
INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('08f5b0fb-bbdd-4738-a3b4-4214936ec67b', 'parcial',
   'Requisicao de material em 1 PASSO ja existe: nasce do item de escopo da obra e gera a solicitacao de compra na GE (materiais/page.tsx; fn_obra_requisicao_criar reusa fn_compras_solicitacao_salvar; projetos_obra_requisicao). FALTA o SALDO do orcamento: a tela lista itens por quantidade_contratada mas nao calcula saldo requisitavel (orcado - ja requisitado) nem trava over-requisicao.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
