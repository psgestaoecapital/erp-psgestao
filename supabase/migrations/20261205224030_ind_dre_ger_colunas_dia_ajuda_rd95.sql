-- Indústria · Inteligência · Financeiro · aba "DRE gerencial" (CEO 02/12, DRE-2d · colunas-dia) — ajuda "?" (RD-95).
-- A fatia DRE-2d abre os dias de um mês: clica no CABEÇALHO de um mês da grade e abre o painel "Dias de <mês>" com a
-- matriz conta × dia (fn_ind_dre_fato_dia) — uma coluna por dia com movimento, total por conta e total do dia. O
-- controle novo (o painel dos dias) precisa do "?" obrigatório. Aditiva e idempotente: só insere a chave que falta,
-- sem tocar estrutura nem dado de empresa. vertical/grupo seguem o padrão das demais chaves da rota.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
SELECT v.chave, '/dashboard/inteligencia/financeiro', 'DRE gerencial', v.rotulo,
       v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, 'industrial', v.ordem
FROM (VALUES
  ('ind.dre_ger.colunas_dia', 'Dias de um mês (colunas-dia)',
   'O painel que abre quando você clica no cabeçalho de um mês da grade. Ele quebra o mês em dias: cada coluna é um dia com movimento classificado, cada linha é uma conta, e o cruzamento mostra quanto daquela conta entrou ou saiu naquele dia.',
   'Permite à direção ver dentro do mês — em que dias o custo ou a receita se concentraram — sem sair do DRE. O total por conta e o total do dia conferem com a grade: a soma dos dias reproduz o valor do mês.',
   'Clicar em "out/26" abre os dias de outubro; a coluna "dia 15" mostra o que cada conta movimentou naquele dia, e a linha de total mostra o resultado do dia.',
   'Estranhar um dia sem coluna: só aparecem os dias que tiveram lançamento classificado no mês; dias sem movimento não viram coluna.',
   32)
) AS v(chave, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo e WHERE e.chave = v.chave);
