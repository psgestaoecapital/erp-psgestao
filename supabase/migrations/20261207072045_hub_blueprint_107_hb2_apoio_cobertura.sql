-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 107 "HB2 · Apoio".
-- Placar estava vazio (0 de 4 essenciais com cobertura). Esta migration SÓ grava a cobertura
-- (aditiva, idempotente), reavaliada pelo CÓDIGO/BANCO VIVOS (RD-38), sem alterar nenhum
-- requisito nem tocar dado de cliente. Resultado honesto: 0 atendido · 3 parcial · 1 ausente.
--
-- Evidência lida ao vivo (colunas da tabela autoritativa projetos_obras e tabelas de apoio):
--  - projetos_obras tem: cno, art, codigo_obra_municipal, matricula, inscricao_imobiliaria,
--    tipo_execucao, modelo_contratacao, tipo_edificacao, padrao_construtivo, sistema_estrutural,
--    area_construida_m2, area_terreno_m2.
--  - projetos_obra_licenca (tipo, numero, orgao, responsavel, emissao, validade).
--  - projetos_obra_estrutura (parent_id, nivel, nome, ordem) = árvore/EAP por nó.
--  - erp_nfse_obra_medicao liga obra -> NFSe; erp_obra_retencao_garantia trata retenção/garantia.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('df6862eb-d3e7-473b-899f-ce879c619702', 'parcial',
   'Dados fiscais na propria obra: projetos_obras tem cno, inscricao_imobiliaria, matricula e codigo_obra_municipal, e a obra liga a NFSe (erp_nfse_obra_medicao) e a retencao/garantia (erp_obra_retencao_garantia). FALTAM os campos RET (regime especial de tributacao) e CIB explicitos e o reaproveitamento automatico comprovado desses dados na nota e nas retencoes (-> GE-B8).'),
  ('70ac009e-142f-4da1-9b20-3f2dad06ac85', 'parcial',
   'Responsavel tecnico na obra: projetos_obras tem o campo art (numero da ART) e projetos_obra_licenca guarda tipo/numero/orgao/responsavel/validade (cabe ART/RRT). FALTA o cadastro dedicado de responsavel tecnico (ART/RRT) com o AVISO em pedidos e contratos (nenhum alerta liga o responsavel tecnico a pedido/contrato).'),
  ('8ada735a-8565-411f-9665-10be2da51233', 'parcial',
   'Tipo de obra: projetos_obras tem tipo_edificacao, tipo_execucao, modelo_contratacao, padrao_construtivo e sistema_estrutural. FALTA sugerir COMPOSICOES do catalogo por tipo de obra (reforma/residencial/industrial) — hoje o tipo e so classificacao, nao puxa composicoes sugeridas para o orcamento.'),
  ('23c8e9bf-b4a5-43c1-a84d-cee9226c906d', 'ausente',
   'Unidades construtivas por obra com REPETICAO (ex.: 10 casas iguais multiplicam o orcamento) nao existe: ha a arvore/EAP por no (projetos_obra_estrutura) e tarefas, mas nenhum fator de repeticao/multiplicador de unidade que replique o orcamento ("unidades construtivas"/"casas iguais"/repeticao = 0 em src/).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
