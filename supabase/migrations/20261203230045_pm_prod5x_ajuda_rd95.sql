-- P&M · Painel 5× (Produtividade por pessoa, /dashboard/pm/produtividade-5x) · RD-95 "?"
-- Semeia as chaves de ajuda dos INDICADORES da tela (KPIs da FaixaKpi e colunas da tabela), lidas numa
-- chamada por tela por fn_ajuda_campo_listar(rota). A tela (fatia 1, PR #7023) já está na main; a fatia front
-- que liga o <AjudaCampo chave="pm.prod5x.*" /> a cada indicador vem em PR separada (regra CEO 29/11: banco
-- numa PR, tela em outra). O período é um grupo de BOTÕES (não é formulário) e, por decisão da própria tela,
-- não leva "?" de campo — por isso não é semeado aqui.
--
-- ADITIVA e idempotente: só INSERT em public.erp_ajuda_campo (catálogo global de ajuda; UNIQUE(chave) ->
-- ON CONFLICT (chave) DO NOTHING). Sem DDL, sem RLS/grant, sem função, sem dado de cliente. Texto em linguagem
-- do usuário (o que mostra, para que serve/como é calculado, exemplo, erro comum). As chaves obedecem o CHECK
-- de formato (^[a-z0-9_]+(\.[a-z0-9_]+)+$). RD-52: arquivo em supabase/migrations + PR, versão acima da main.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.prod5x.pessoas', 'Produtividade 5x', 'Pessoas',
  'Você não preenche: é a quantidade de pessoas da equipe com horas confirmadas no período escolhido.',
  'Mostra sobre quantas pessoas o painel está medindo — a base de comparação muda com o período.',
  '8 pessoas nos últimos 90 dias.',
  'Estranhar o número baixo quando o período é curto ou a equipe ainda não confirmou o dia.',
  1, '/dashboard/pm/produtividade-5x'),
 ('pm.prod5x.entregas', 'Produtividade 5x', 'Entregas concluídas',
  'Você não preenche: é o total de entregas (jobs) marcadas como concluídas no período.',
  'É o resultado do trabalho. Junto com as horas, forma a produtividade (entregas por hora).',
  '42 entregas no mês.',
  'Confundir com entregas abertas: aqui contam só as concluídas.',
  2, '/dashboard/pm/produtividade-5x'),
 ('pm.prod5x.horas_confirmadas', 'Produtividade 5x', 'Horas confirmadas',
  'Você não preenche: são as horas que a pessoa confirmou (fechou o dia) no período.',
  'É o esforço de verdade, não a estimativa. Base da produtividade e do custo da folha.',
  '152,5 horas em 90 dias.',
  'Esperar horas de quem ainda não confirmou o dia — sem confirmação, não entra na conta.',
  3, '/dashboard/pm/produtividade-5x'),
 ('pm.prod5x.pct_faturavel', 'Produtividade 5x', '% faturável',
  'Você não preenche: é a fatia das horas confirmadas que foi gasta em job faturável.',
  'Mostra quanto do tempo da pessoa virou trabalho que o cliente paga. Conta: horas faturáveis dividido por horas confirmadas.',
  '70% quer dizer que 7 de cada 10 horas foram faturáveis.',
  'Querer 100%: reunião, proposta e organização interna são horas que não são faturáveis.',
  4, '/dashboard/pm/produtividade-5x'),
 ('pm.prod5x.entregas_hora', 'Produtividade 5x', 'Entregas/hora',
  'Você não preenche: é quantas entregas a pessoa concluiu por hora confirmada.',
  'É o indicador de produtividade. A meta do CEO é chegar a 5x a linha de base da empresa.',
  '0,25 quer dizer uma entrega a cada 4 horas.',
  'Comparar pessoas de funções muito diferentes como se fossem iguais: a visão por função (fatia 2) separa isso.',
  5, '/dashboard/pm/produtividade-5x'),
 ('pm.prod5x.custo_hora', 'Produtividade 5x', 'Custo/hora',
  'Você não preenche: é o custo real de uma hora da pessoa, calculado pela folha. Aparece só para quem tem permissão de ver custo.',
  'Liga produtividade a dinheiro: com o custo da hora dá para ver o custo de cada entrega.',
  'R$ 48,00 por hora.',
  'Achar que sumiu: sem permissão de ver a folha, a coluna nem aparece — não é erro.',
  6, '/dashboard/pm/produtividade-5x'),
 ('pm.prod5x.custo_folha', 'Produtividade 5x', 'Custo da folha',
  'Você não preenche: é a soma de horas confirmadas vezes o custo da hora de cada pessoa no período. Só para quem pode ver custo.',
  'Mostra quanto a equipe custou no período para entregar o que entregou.',
  'R$ 18.400,00 no mês.',
  'Comparar com faturamento sem olhar o período: use o mesmo intervalo dos dois lados.',
  7, '/dashboard/pm/produtividade-5x')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
