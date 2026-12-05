-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 112
-- "Ref. mercado · HB3 · Suprimentos - Compras" (1 essencial: solicitacao de compra da obra ligada
-- ao orcamento — acima do orcado pede aprovacao).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO + BANCO
-- (RD-38), sem alterar nenhum requisito, sem tocar menu/layout e sem tocar dado de cliente.
-- Resultado honesto: 0 atendido - 1 parcial - 0 ausente.
--
-- Evidencia lida ao vivo (origin/main) + prova no banco (DEMO Construtora Modelo b0700000-...0006):
--  - A obra GERA solicitacao de compra a partir dos itens de escopo e guarda o vinculo:
--    fn_obra_requisicao_criar (le projetos_obra_item -> fn_compras_solicitacao_salvar -> grava
--    projetos_obra_requisicao com obra_id + solicitacao_id); tela src/app/dashboard/projetos/obras/[id]/materiais/page.tsx.
--  - Porem a requisicao usa quantidade_contratada do escopo e NAO compara com o VALOR ORCADO da obra,
--    nem exige aprovacao "acima do orcado": a definicao viva de fn_obra_requisicao_criar nao le
--    orcamento/valor nem dispara fluxo de aprovacao por estouro de orcamento.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('c4c574b9-3583-41af-a668-19cfb10cb71f', 'parcial',
   'PARCIAL: a obra gera solicitacao de compra a partir dos itens de escopo e guarda o vinculo obra->solicitacao (fn_obra_requisicao_criar le projetos_obra_item, reusa fn_compras_solicitacao_salvar e grava projetos_obra_requisicao com obra_id + solicitacao_id; tela src/app/dashboard/projetos/obras/[id]/materiais/page.tsx). Falta: ligar a solicitacao ao VALOR ORCADO da obra e exigir aprovacao quando a compra fica ACIMA DO ORCADO — a definicao viva de fn_obra_requisicao_criar usa quantidade_contratada do escopo, nao le orcamento/valor e nao dispara fluxo de aprovacao por estouro (prova RD-38 na DEMO Construtora b0700000-...0006).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
