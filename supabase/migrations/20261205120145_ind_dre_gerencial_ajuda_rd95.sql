-- Indústria · Inteligência · Financeiro · aba "DRE gerencial" (CEO 02/12, DRE-2 · fatia grade) — ajuda "?" (RD-95).
-- A nova aba lê o motor do DRE (fn_psgc_dre_horizontal) e mostra a grade mês × linha do DRE gerencial da indústria.
-- Os três controles/indicadores novos precisam do "?" obrigatório. Aditiva e idempotente: só insere as chaves que
-- faltam, sem tocar estrutura nem dado de empresa. vertical/grupo seguem o padrão das demais chaves da rota.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
SELECT v.chave, '/dashboard/inteligencia/financeiro', 'DRE gerencial', v.rotulo,
       v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, 'industrial', v.ordem
FROM (VALUES
  ('ind.dre_ger.regime', 'Visão (competência × caixa)',
   'Escolhe como o DRE gerencial conta o valor: por COMPETÊNCIA (pela emissão/entrada da nota — o resultado do mês em que o fato aconteceu) ou por CAIXA (pelo que foi pago/recebido no mês).',
   'A mesma linha de resultado muda conforme o regime: competência mostra o lucro econômico do mês; caixa mostra o que entrou e saiu de dinheiro. A direção compara as duas para entender resultado × fôlego de caixa.',
   'Comprou gado em 30/out e pagou em 10/nov: por competência o custo é de outubro; por caixa, de novembro.',
   'Comparar a margem por competência com o saldo de banco: são leituras diferentes. Para resultado, use competência; para dinheiro, use caixa.',
   20),
  ('ind.dre_ger.periodo', 'Ano',
   'Escolhe o ano exibido. As colunas da grade são os meses desse ano (janeiro a dezembro) com o total ao lado.',
   'Mostra o DRE gerencial mês a mês no ano escolhido, para ver a evolução e comparar os meses.',
   'Para ver o fechamento de 2026, deixe 2026; use ◂ ▸ para trocar de ano.',
   'Procurar um mês de outro ano sem trocar o ano aqui — a grade mostra só os meses do ano selecionado.',
   21),
  ('ind.dre_ger.grade', 'DRE gerencial (grade)',
   'A grade do DRE gerencial: linhas = contas do resultado (receita, deduções, custos, margem, despesas, EBITDA, lucro); colunas = meses. É GERENCIAL, montado a partir do ATAK — não é o DRE contábil.',
   'Dá à direção a visão de resultado da indústria linha a linha, mês a mês, no mesmo plano de contas padrão PS usado no DRE Consolidado.',
   'Linha "Receita operacional bruta" na coluna de outubro = a receita de vendas do mês.',
   'Tratar como DRE contábil/fiscal: é uma visão gerencial para decisão, não substitui o DRE oficial da Gestão Empresarial.',
   22)
) AS v(chave, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo e WHERE e.chave = v.chave);
