-- Indústria · Inteligência · Financeiro · aba "DRE gerencial" (CEO 02/12, DRE-2b · drill) — ajuda "?" (RD-95).
-- A fatia DRE-2b liga o drill "De onde vem este valor": clica no valor de uma conta num mês e abre o painel lateral
-- que lista fornecedor/produto/centro de custo/documento (fn_ind_dre_fato_drill). Os dois controles novos do painel
-- (o painel em si e o "Agrupar por") precisam do "?" obrigatório. Aditiva e idempotente: só insere as chaves que
-- faltam, sem tocar estrutura nem dado de empresa. vertical/grupo seguem o padrão das demais chaves da rota.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
SELECT v.chave, '/dashboard/inteligencia/financeiro', 'DRE gerencial', v.rotulo,
       v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, 'industrial', v.ordem
FROM (VALUES
  ('ind.dre_ger.drill', 'De onde vem este valor',
   'O painel que abre quando você clica no valor de uma conta num mês. Ele desce da linha do DRE até os lançamentos que formaram o número: fornecedor, produto, centro de custo ou documento.',
   'Mostra à direção, em um clique, a origem de cada valor do DRE gerencial — qual fornecedor, produto ou nota pesou na conta — sem sair da tela. É o mesmo "clicar e abrir" do BI Comercial.',
   'Clicar em "Manutenção industrial" de outubro abre a lista dos fornecedores e das notas que somaram aquele custo no mês.',
   'Esperar ver aqui um mês sem dado carregado: o painel só lista o que o DRE gerencial do período já trouxe do ATAK.',
   30),
  ('ind.dre_ger.drill_agrupar', 'Agrupar por',
   'Escolhe como o painel organiza os lançamentos da conta no mês: por Fornecedor (quem vendeu/prestou), Produto (o item), Centro de custo (a divisão/área) ou Documento (a nota/título).',
   'Permite olhar o mesmo valor por ângulos diferentes — ver qual fornecedor pesou mais, qual produto, qual área ou qual nota — para entender a composição do custo ou da receita.',
   'Em "Compra de gado", agrupar por Fornecedor mostra os frigoríficos/pecuaristas; por Produto, os tipos de boi.',
   'Comparar o total do painel com o da conta sem notar o agrupamento: o total é o mesmo; muda só como as linhas se somam.',
   31)
) AS v(chave, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo e WHERE e.chave = v.chave);
