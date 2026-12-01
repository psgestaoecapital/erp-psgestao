-- Catálogo · P0 FC Pisos (CEO 01/12) · item 3 fatia C — ajuda "?" (RD-95) do novo campo "Classificação para o BOM"
-- no cadastro do produto (aba Básico). A coluna erp_produtos.classificacao_bom é aditiva e entra pela fatia A
-- (migration 20261203153045_bom_fontes_classificacao_saldo.sql); esta migration só acrescenta a chave de ajuda,
-- ADITIVA e idempotente. Sem dado de cliente, sem DDL de estrutura.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('cadastros.produtos.classificacao_bom', '/dashboard/cadastros/produtos', 'Produtos · Identificação', 'Classificação para o BOM',
  'Diga o que o produto é quando entra numa composição de custo (BOM): material, equipamento, ferramenta ou EPI.',
  'As abas Equipamento, Ferramentas e EPI do "Adicionar item ao BOM" passam a listar só os produtos da classificação escolhida.',
  'Furadeira → Equipamento · luva → EPI · tinta → Material.',
  'Deixar tudo como "Material" faz as abas de Equipamento/Ferramenta/EPI aparecerem sem os itens certos.',
  'gestao_empresarial', 8, 'publicado')
ON CONFLICT (chave) DO NOTHING;
