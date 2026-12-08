-- Gestão Empresarial · Fiscal · crédito de transição da Reforma Tributária (Decreto 13.194/2026, art. 606) — a TELA.
-- O inventário do estoque na data de corte (padrão 31/12/2026), com saldo e custo por produto, é a base do crédito
-- de transição. O cálculo já existe em fn_fiscal_estoque_abertura (backend, já na main — SECURITY DEFINER, valida a
-- empresa do usuário). Esta migration é ADITIVA e IDEMPOTENTE e só:
--   1) registra a tela /dashboard/fiscal/estoque-abertura em system_screens (para o usuário enxergá-la);
--   2) semeia os textos de ajuda "?" (RD-95) de cada indicador/filtro/coluna da tela.
-- Sem DDL de estrutura, sem alterar função/view/policy, sem tocar em dado de cliente. Só seed em tabelas de catálogo.
-- Norma: Decreto 13.194/2026, art. 606 (estoque de abertura em 31/12/2026 para o crédito de transição) · RD-107.

-- 1) Tela em system_screens (idempotente por rota)
INSERT INTO public.system_screens (rota, area, titulo, descricao_funcional, modulo, estado_real, auditavel_robo, prioridade_monitoramento)
SELECT '/dashboard/fiscal/estoque-abertura', 'gestao_empresarial', 'Estoque de abertura',
       'Inventário do estoque na data de corte (padrão 31/12/2026) com saldo e custo por produto, base do crédito de transição da Reforma Tributária (Decreto 13.194/2026, art. 606). Leitura por empresa, com total do estoque positivo em destaque e exportação em CSV para o contador.',
       'fiscal', 'pronto', true, 'media'
WHERE NOT EXISTS (SELECT 1 FROM public.system_screens s WHERE s.rota = '/dashboard/fiscal/estoque-abertura');

-- 2) Ajuda de campo "?" (RD-95) — idempotente por chave
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('fiscal.estoque_abertura.tela','/dashboard/fiscal/estoque-abertura','Estoque de abertura','Estoque de abertura',
  'Tela de leitura: mostra o saldo e o custo de cada produto na data de corte, calculados a partir das entradas e saídas de estoque lançadas no ERP.',
  'Serve de inventário na data de corte para apurar o crédito de transição da Reforma Tributária, que toma o estoque existente em 31/12/2026.',
  'Data de corte 31/12/2026 · 8 itens positivos · valor positivo R$ 6.674,30.',
  'Tratar como valor fiscal fechado: é base de conferência; confirme o custo e o saldo com o contador antes da apuração.',
  'gestao_empresarial',1,'publicado'),
 ('fiscal.estoque_abertura.data_corte','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Filtros','Data de corte',
  'Data da posição de estoque. Para o crédito de transição use 31/12/2026; pode consultar outra data para conferência.',
  'Define o fim do dia (horário de Brasília) até o qual as entradas e saídas são somadas para o saldo de cada produto.',
  '31/12/2026',
  'Usar uma data diferente de 31/12/2026 e tratar o resultado como a base oficial do crédito de transição.',
  'gestao_empresarial',2,'publicado'),
 ('fiscal.estoque_abertura.kpi_valor_positivo','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Indicadores','Valor do estoque positivo',
  'Soma do valor (saldo × custo unitário) apenas dos produtos com saldo positivo na data de corte.',
  'É a base do crédito de transição: o estoque efetivamente existente na data de corte.',
  'R$ 6.674,30',
  'Somar também os saldos negativos — eles indicam ajuste pendente, não estoque existente.',
  'gestao_empresarial',3,'publicado'),
 ('fiscal.estoque_abertura.kpi_itens_positivos','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Indicadores','Itens com saldo positivo',
  'Quantidade de produtos com saldo positivo na data de corte.',
  'Mostra quantos produtos entram efetivamente na base do crédito de transição.',
  '8',
  'Comparar com o total de produtos cadastrados — aqui só contam os que têm saldo positivo na data.',
  'gestao_empresarial',4,'publicado'),
 ('fiscal.estoque_abertura.kpi_produtos','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Indicadores','Produtos com saldo',
  'Quantidade de produtos com saldo diferente de zero (positivo ou negativo) na data de corte.',
  'Dá a visão de quantas linhas a conferência precisa percorrer.',
  '22',
  'Esperar aqui só os positivos — este número inclui os saldos negativos a acertar.',
  'gestao_empresarial',5,'publicado'),
 ('fiscal.estoque_abertura.kpi_valor_liquido','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Indicadores','Valor líquido',
  'Soma do valor de todos os produtos com saldo, incluindo os negativos.',
  'Serve para enxergar o efeito dos saldos negativos frente ao estoque positivo; a base do crédito é só a parte positiva.',
  'R$ 3.652,70',
  'Usar o valor líquido como base do crédito de transição — a base é o valor do estoque positivo.',
  'gestao_empresarial',6,'publicado'),
 ('fiscal.estoque_abertura.col_produto','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Colunas','Produto',
  'Nome do produto conforme o cadastro da empresa.',
  'Identifica o item do inventário na data de corte.',
  'Chapa de gesso ST 1,80m',
  'Procurar produtos de outra empresa — a lista traz só os da empresa selecionada.',
  'gestao_empresarial',7,'publicado'),
 ('fiscal.estoque_abertura.col_codigo','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Colunas','Código',
  'Código interno do produto no cadastro, quando houver.',
  'Ajuda a casar o item com a ficha de estoque e com a nota de compra.',
  'PRD-0001',
  'Confundir o código interno com o código de barras (EAN) do produto.',
  'gestao_empresarial',8,'publicado'),
 ('fiscal.estoque_abertura.col_unidade','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Colunas','Unidade',
  'Unidade de medida do saldo do produto (a mesma do cadastro).',
  'Deixa claro em que unidade o saldo está sendo contado.',
  'UN',
  'Comparar saldos de produtos com unidades diferentes como se fossem a mesma medida.',
  'gestao_empresarial',9,'publicado'),
 ('fiscal.estoque_abertura.col_saldo','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Colunas','Saldo',
  'Quantidade em estoque na data de corte (entradas menos saídas até o fim daquele dia).',
  'É a quantidade que, multiplicada pelo custo, forma o valor do item na base do crédito.',
  '120',
  'Esperar o saldo de hoje — este é o saldo congelado na data de corte escolhida.',
  'gestao_empresarial',10,'publicado'),
 ('fiscal.estoque_abertura.col_custo','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Colunas','Custo unitário',
  'Último custo unitário registrado para o produto nas movimentações de estoque.',
  'Multiplicado pelo saldo, dá o valor do item na data de corte.',
  'R$ 12,50',
  'Confundir com o preço de venda — aqui é o custo de aquisição do produto.',
  'gestao_empresarial',11,'publicado'),
 ('fiscal.estoque_abertura.col_valor','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Colunas','Valor total',
  'Saldo multiplicado pelo custo unitário do produto.',
  'Soma dos itens positivos é a base do crédito de transição.',
  'R$ 1.500,00',
  'Somar valores de linhas com saldo negativo na base do crédito.',
  'gestao_empresarial',12,'publicado'),
 ('fiscal.estoque_abertura.col_situacao','/dashboard/fiscal/estoque-abertura','Estoque de abertura · Colunas','Situação',
  'Indica se o saldo do produto é positivo (estoque existente) ou negativo (ajuste pendente).',
  'Separa o que entra na base do crédito (positivo) do que precisa de acerto (negativo).',
  'Positivo',
  'Ignorar os itens negativos — eles sinalizam movimentação a corrigir antes do fechamento.',
  'gestao_empresarial',13,'publicado')
ON CONFLICT (chave) DO NOTHING;
