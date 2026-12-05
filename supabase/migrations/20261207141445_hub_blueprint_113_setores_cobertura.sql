-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 113
-- "Ref. mercado · HB4 · Apoio" (1 essencial: setores/locais da obra — canteiro, pavimento — para
-- localizar fotos, equipamentos e equipes).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO + BANCO
-- (RD-38), sem alterar nenhum requisito, sem tocar menu/layout e sem tocar dado de cliente.
-- Resultado honesto: 0 atendido - 0 parcial - 1 ausente.
--
-- Evidencia lida ao vivo (origin/main) + prova no banco (DEMO Construtora Modelo b0700000-...0006):
--  - Nao ha, no Hub, cadastro de setores/locais da obra (canteiro, pavimento). Prova RD-38:
--    0 tabelas com setor/canteiro/pavimento/obra_local no schema public; grep "setor|canteiro|pavimento"
--    em src/app/dashboard/projetos = 0 ocorrencias de cadastro de local de obra.
--  - Os locais de estoque (erp_estoque_locais) sao de galpao/almoxarifado, sem vinculo com obra, e nao
--    servem para localizar fotos, equipamentos e equipes dentro da obra.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('c2e4925b-d14c-419f-864b-48d3efd1393f', 'ausente',
   'AUSENTE: nao ha no Hub cadastro de setores/locais da obra (canteiro, pavimento) para localizar fotos, equipamentos e equipes. Prova RD-38 (DEMO Construtora b0700000-...0006): 0 tabelas com setor/canteiro/pavimento/obra_local no schema public e grep setor|canteiro|pavimento em src/app/dashboard/projetos = 0 cadastro de local de obra. Os locais de estoque (erp_estoque_locais) sao de galpao/almoxarifado, sem vinculo com obra.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
