-- Oficina · Consulta de estoque (/dashboard/oficina/consulta-estoque) — RD-95 "?"
-- Audit do Eng. Chefe (11/12): colunas da tabela sem o "?". Esta migration e ADITIVA e
-- idempotente: cadastra a ajuda das colunas Codigo, Nome, Marca, Un., Local, Min. e Margem.
-- As colunas Categoria e Situacao reusam as chaves de filtro ja existentes (mesmo significado).
-- Catalogo de ajuda da tela; sem dado de cliente, sem RLS/permissao/dinheiro.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('oficina.estoque.codigo', '/dashboard/oficina/consulta-estoque', 'Tabela', 'Código',
  'Coluna de leitura: o código interno da peça/produto no estoque.',
  'Identifica a peça sem depender do nome. Use na busca por código para achar o item exato.',
  'PC-00123', 'Confundir o código interno com o código do fornecedor ou o de barras.', 'oficina', 10, 1, 'publicado'),
 ('oficina.estoque.nome', '/dashboard/oficina/consulta-estoque', 'Tabela', 'Nome',
  'Coluna de leitura: a descrição da peça/produto.',
  'Mostra o que é o item em linguagem do balcão, para conferir se é a peça certa.',
  'Filtro de óleo motor 1.0', 'Procurar pelo nome quando o cadastro usa abreviação diferente — tente também o código.', 'oficina', 11, 1, 'publicado'),
 ('oficina.estoque.marca', '/dashboard/oficina/consulta-estoque', 'Tabela', 'Marca',
  'Coluna de leitura: a marca/fabricante da peça.',
  'Ajuda a distinguir itens equivalentes de fabricantes diferentes.',
  'Bosch', 'Supor que itens de marcas diferentes têm o mesmo preço ou a mesma aplicação.', 'oficina', 12, 1, 'publicado'),
 ('oficina.estoque.unidade', '/dashboard/oficina/consulta-estoque', 'Tabela', 'Unidade',
  'Coluna de leitura: a unidade de medida do item (como ele é contado).',
  'Define como o saldo é lido: peça, litro, metro, caixa. O saldo é sempre nesta unidade.',
  'UN', 'Ler o saldo como "peças" quando a unidade é litro ou caixa.', 'oficina', 13, 1, 'publicado'),
 ('oficina.estoque.local', '/dashboard/oficina/consulta-estoque', 'Tabela', 'Local',
  'Coluna de leitura: onde a peça fica guardada (prateleira, gaveta, depósito).',
  'Agiliza encontrar o item fisicamente na oficina.',
  'Prateleira A3', 'Deixar o local em branco no cadastro — a peça fica difícil de achar.', 'oficina', 14, 1, 'publicado'),
 ('oficina.estoque.minimo', '/dashboard/oficina/consulta-estoque', 'Tabela', 'Mínimo',
  'Coluna de leitura: o estoque mínimo configurado para a peça.',
  'É a referência para a situação do estoque: abaixo do mínimo, o item aparece como baixo/repor.',
  '5', 'Deixar o mínimo em zero — o alerta de reposição nunca dispara.', 'oficina', 15, 1, 'publicado'),
 ('oficina.estoque.margem', '/dashboard/oficina/consulta-estoque', 'Tabela', 'Margem',
  'Coluna de leitura (só com permissão de custo): a margem entre o preço de venda e o custo médio.',
  'Mostra o ganho percentual de cada item, para rever preços de venda.',
  '42%', 'Comparar a margem sem lembrar que o custo é o médio, não o da última compra.', 'oficina', 16, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
