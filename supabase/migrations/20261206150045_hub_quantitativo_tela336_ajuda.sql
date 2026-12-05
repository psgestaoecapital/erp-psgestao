-- Hub de Projetos · "Gerar quantitativo + 3 vias" (CEO 03/12, chamado #13250 / Tryo Gesso) — PR 1, fatia C1: TELA 336.
-- A tela (src/app/dashboard/projetos/quantitativo) lê um orçamento do fluxo único, chama fn_quantitativo_gerar (fatia B,
-- #7679) e mostra o documento consolidado com a CONTA ABERTA de cada linha (projetos_quantitativo + _item, fatia A #7673).
--
-- Esta migration é SÓ DADO (RD-95 + RD-96 #3), aditiva e idempotente:
--   1) os textos do "?" (erp_ajuda_campo) de cada campo/indicador/ação/coluna da tela;
--   2) o registro da tela em system_screens (a entrega só conta se o usuário a enxerga).
-- Não cria/altera tabela, função, RLS nem toca dado de cliente. Nenhum nome de sistema de terceiros (RD-100).

-- ───────────────────────────── 1) Ajuda de campo "?" (RD-95) da tela 336 ─────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/projetos/quantitativo', 'Quantitativo', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('projetos.quantitativo.tela', 1, 'Quantitativo',
    'A lista de materiais (insumos) e mão de obra necessários para executar um orçamento, com a quantidade e o custo de cada item.',
    'Transforma os serviços do orçamento na compra real: quanto de cada material e quantas horas de cada função a obra vai consumir.',
    'Um orçamento com 8 serviços vira um quantitativo com os insumos somados (cimento, areia, tinta…) e as funções (pedreiro, servente…).',
    'Esperar que o quantitativo mude sozinho quando o orçamento muda: gere de novo para criar uma nova versão vigente.'),
  ('projetos.quantitativo.origem', 2, 'Orçamento de origem',
    'Escolha o orçamento desta empresa a partir do qual o quantitativo será calculado.',
    'Define de qual conjunto de serviços sairá a lista de materiais e mão de obra — uma fonte por documento.',
    'Selecionar "DEMO-ORC-FC1" gera o quantitativo dos 8 serviços daquele orçamento.',
    'Escolher um orçamento sem composição (BOM) nos serviços: não há o que expandir e nada é gerado.'),
  ('projetos.quantitativo.acao_gerar', 3, 'Gerar quantitativo',
    'Calcula o quantitativo do orçamento escolhido: expande a composição de cada serviço e consolida por insumo e por função.',
    'Cria a versão vigente do documento. Gerar de novo cria uma nova versão e a anterior passa a "substituída".',
    'Clicar em "Gerar quantitativo" com um orçamento selecionado grava as linhas consolidadas e mostra o custo total.',
    'Clicar sem orçamento selecionado, ou com serviços sem composição: a tela avisa em linguagem clara por que não gerou.'),
  ('projetos.quantitativo.kpi_versao', 4, 'Versão vigente',
    'Número do documento (QTD-AAAA-NNNN) e a versão em uso, com a data e hora em que o cálculo rodou.',
    'Mostra qual versão você está vendo e quando foi gerada — o histórico de versões fica preservado.',
    '"QTD-2026-0001 · v2" indica a segunda geração do mesmo orçamento.',
    'Confundir versão com orçamento: o número do quantitativo é estável; a versão só sobe a cada nova geração.'),
  ('projetos.quantitativo.kpi_insumos', 5, 'Linhas de insumo',
    'Quantas linhas de material (insumo) o quantitativo consolidou.',
    'Dá a dimensão da lista de compras de materiais da obra.',
    '8 linhas = 8 materiais distintos somados de todos os serviços.',
    'Comparar com a contagem de serviços do orçamento: um serviço pode ter vários insumos, e insumos iguais somam numa linha só.'),
  ('projetos.quantitativo.kpi_mao_obra', 6, 'Linhas de mão de obra',
    'Quantas funções (mão de obra) o quantitativo consolidou.',
    'Dá a dimensão das horas de equipe que a obra vai consumir, por função.',
    '2 linhas = pedreiro e servente, com as horas somadas de todos os serviços.',
    'Esperar nome de pessoa aqui: o quantitativo é por FUNÇÃO (custo de composição), nunca salário individual.'),
  ('projetos.quantitativo.kpi_custo_total', 7, 'Custo total',
    'Soma do custo de todas as linhas (materiais + mão de obra) da versão vigente.',
    'É o custo de composição do orçamento — base para comparar com o preço de venda e enxergar a margem.',
    'R$ 317.743,74 = materiais (R$ 264.724,74) + mão de obra (R$ 53.019,00).',
    'Tratar como preço final ao cliente: é CUSTO; o preço de venda inclui BDI e margem no orçamento.'),
  ('projetos.quantitativo.col_grupo', 8, 'Grupo',
    'Diz se a linha é um material (Insumo) ou uma função (Mão de obra).',
    'Separa a lista de compras das horas de equipe.',
    '"Insumo" para cimento; "Mão de obra" para pedreiro.',
    'Procurar equipamento aqui: nesta fatia o quantitativo cobre material e mão de obra.'),
  ('projetos.quantitativo.col_descricao', 9, 'Item',
    'Nome do material ou da função consolidada.',
    'Identifica o que comprar ou alocar.',
    '"Cimento CP II 50kg", "Pedreiro".',
    'Esperar o nome do serviço: aqui aparece o insumo/função, não o serviço de origem.'),
  ('projetos.quantitativo.col_unidade', 10, 'Unidade',
    'A unidade base em que a quantidade é medida (m², ml, un, h…).',
    'Deixa claro em que medida está a quantidade, antes de qualquer conversão para embalagem.',
    '"kg" para cimento, "h" para horas de pedreiro.',
    'Confundir com a unidade de compra (caixa, saco): a conversão para embalagem entra nas próximas fatias.'),
  ('projetos.quantitativo.col_quantidade', 11, 'Quantidade',
    'Quantidade bruta consolidada na unidade base, somando todos os serviços e já com a perda do insumo embutida.',
    'É quanto a obra consome de cada item — a base para a compra e para o custo.',
    '1.250 kg de cimento = soma de todos os serviços que usam cimento, com perda incluída.',
    'Arredondar por conta própria: a quantidade é honesta na unidade base; o arredondamento por embalagem vem depois.'),
  ('projetos.quantitativo.col_custo_unitario', 12, 'Custo unitário',
    'Custo de uma unidade base do item (custo do material ou valor-hora da função).',
    'Multiplicado pela quantidade, forma o custo total da linha.',
    'R$ 0,85 por kg de cimento; R$ 25,00 por hora de servente.',
    'Ler como preço de venda: é custo de composição, não preço ao cliente.'),
  ('projetos.quantitativo.col_custo_total', 13, 'Custo total',
    'Quantidade × custo unitário da linha.',
    'É quanto aquele item pesa no custo da obra.',
    '1.250 kg × R$ 0,85 = R$ 1.062,50.',
    'Somar de cabeça e divergir do indicador: o total do topo é a soma exata de todas as linhas.'),
  ('projetos.quantitativo.col_memoria', 14, 'Conta aberta',
    'A conta de como a linha foi calculada: quantidade × custo unitário = total, e a perda embutida quando houver.',
    'Prova o número (RD-38): o usuário vê de onde veio cada valor, sem caixa-preta.',
    '"Cimento: 1.250,000 kg × R$ 0,85 = R$ 1.062,50 (perda de 5% já embutida na quantidade)".',
    'Ignorar a conta ao conferir: é nela que se audita o cálculo do quantitativo.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo a
  WHERE a.chave = v.chave AND a.rota = '/dashboard/projetos/quantitativo'
);

-- ───────────────────────────── 2) Registro da tela (RD-96 #3: aparece em system_screens) ─────────────────────────────
INSERT INTO public.system_screens (id, rota, area, titulo, descricao_funcional, estado_real, prioridade_monitoramento, views_consumidas, rpcs_chamadas, auditavel_robo)
SELECT 'dashboard.projetos_quantitativo', '/dashboard/projetos/quantitativo', 'hub_projetos',
       'Hub de Projetos · Quantitativo',
       'Gera e mostra o quantitativo (materiais + mão de obra) consolidado a partir de um orçamento, com a conta aberta de cada linha. Origem: fn_quantitativo_gerar; documento em projetos_quantitativo / projetos_quantitativo_item.',
       'pronto', 'alta',
       ARRAY['erp_orcamentos','projetos_quantitativo','projetos_quantitativo_item']::text[],
       ARRAY['fn_ajuda_campo_listar','fn_quantitativo_gerar']::text[],
       true
WHERE NOT EXISTS (
  SELECT 1 FROM public.system_screens s WHERE s.rota = '/dashboard/projetos/quantitativo'
);
