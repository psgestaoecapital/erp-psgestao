-- RD-95 · tela /dashboard/agro/custo-arroba (Custo de Produção): cadastra o texto de ajuda ("?")
-- dos campos do formulário de lançamento e dos filtros de período. Auditoria do Eng. Chefe 08/12
-- apontou a tela sem "?" (nota 37). Aditiva e idempotente (não insere chave que já exista).
-- A tela passa a usar <AjudaCampo chave="agro.custo.*" /> (ver PR de tela no mesmo escopo).

INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.rota, v.chave, 'Agro', 'agro', v.ordem, v.rotulo, 'publicado', 1, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('/dashboard/agro/custo-arroba','agro.custo.apropriacao', 1, 'Apropriação',
   'Como o custo entra no indicador: Direto (vai inteiro para um lote), Comum (é rateado entre os lotes por UA) ou Extra (fica fora do indicador).',
   'Define se o valor vai direto a um lote, se é dividido por Unidade Animal entre os lotes, ou se não entra no custo por @ / por bezerro.',
   'Sal mineral do confinamento = Direto; energia da sede = Comum; compra de trator = Extra.',
   'Marcar como Comum um gasto que é de um lote só — ele acaba diluído em todos.'),
  ('/dashboard/agro/custo-arroba','agro.custo.lote', 2, 'Lote',
   'O lote que recebe o custo quando a apropriação é Direto. Fica indisponível quando a apropriação é Comum (aí o rateio decide).',
   'Liga o custo direto ao lote certo, para o custo por @ / por bezerro daquele lote sair correto.',
   'LOTE-ENGORDA-01.',
   'Esquecer de escolher o lote num lançamento Direto — o custo fica sem destino.'),
  ('/dashboard/agro/custo-arroba','agro.custo.categoria', 3, 'Categoria',
   'A natureza do gasto (nutrição, sanidade, mão de obra, pastagem, etc.). Serve só para organizar e analisar.',
   'Agrupa os lançamentos por tipo de despesa para você ver onde o custo está concentrado.',
   'Vacina e vermífugo = sanidade; ração e sal = nutrição.',
   'Jogar tudo em "outro" — perde a leitura de onde o dinheiro foi.'),
  ('/dashboard/agro/custo-arroba','agro.custo.valor', 4, 'Valor (R$)',
   'O valor do lançamento em reais. Aceita vírgula como separador de decimais.',
   'É a base do custo total do período e de todos os indicadores (custo por @, por cabeça/dia, por UA/dia).',
   '3.600,00',
   'Digitar com ponto de decimal (3600.00) ou incluir centavos de teclado numérico errados.'),
  ('/dashboard/agro/custo-arroba','agro.custo.competencia', 5, 'Competência',
   'O mês/dia a que o gasto se refere (regime de competência), não a data em que foi pago.',
   'Decide em qual período o custo entra no indicador — o indicador soma por competência.',
   '15/11/2026 para um gasto de novembro.',
   'Usar a data do pagamento em vez do mês do gasto — joga o custo no período errado.'),
  ('/dashboard/agro/custo-arroba','agro.custo.diluicao', 6, 'Diluir (meses)',
   'Em quantos meses o gasto deve ser distribuído. Use 1 para lançar tudo no mês; use mais para gastos que valem por vários meses.',
   'Reparte um custo plurianual/sazonal ao longo dos meses para o custo mensal não distorcer.',
   'Reforma de cerca em 12; compra de sal do mês em 1.',
   'Diluir um gasto do mês (deixa o custo artificialmente baixo) ou não diluir um investimento longo.'),
  ('/dashboard/agro/custo-arroba','agro.custo.ciclo', 7, 'Ciclo (opcional)',
   'Um rótulo livre para agrupar lançamentos de um mesmo ciclo produtivo (opcional).',
   'Permite somar depois o custo de um ciclo específico (ex.: uma estação de monta).',
   'estacao_monta_2026',
   'Escrever o ciclo de formas diferentes em cada lançamento — não agrupa.'),
  ('/dashboard/agro/custo-arroba','agro.custo.descricao', 8, 'Descrição',
   'Um texto curto que identifica o lançamento (opcional, mas recomendado).',
   'Ajuda a conferir e auditar o que é cada valor na lista de lançamentos.',
   'Ração concentrado — nota 12345.',
   'Deixar em branco em vários lançamentos iguais — fica impossível distinguir depois.'),
  ('/dashboard/agro/custo-arroba','agro.custo.periodo_de', 9, 'De',
   'A data inicial do período para o rateio e os indicadores.',
   'Delimita quais lançamentos (por competência) entram no cálculo e em quantos dias.',
   '01/11/2026',
   'Escolher um período sem lançamentos — o indicador vem vazio.'),
  ('/dashboard/agro/custo-arroba','agro.custo.periodo_ate', 10, 'Até',
   'A data final do período para o rateio e os indicadores.',
   'Fecha o período de cálculo; o custo por UA/dia e por cabeça/dia usam o número de dias entre De e Até.',
   '30/11/2026',
   'Deixar a data final antes da inicial — não há dias para calcular.')
) AS v(rota, chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo e WHERE e.rota = v.rota AND e.chave = v.chave
);
