-- PM-D (tela 124 · Cobrança / Fee) — fatia 1: painel "Queima do fee no período".
-- A tela de Cobrança passa a mostrar, por contrato recorrente, quanto do fee já foi ENTREGUE no
-- período (jobs criados) contra o CONTRATADO, para o gestor ver o excedente a cobrar — leitura da
-- fonte única fn_pm_fee_queima (mesmo motor usado no Portal do cliente). Aditivo: só texto de ajuda
-- em erp_ajuda_campo (RD-95). Sem mexer em cálculo/fluxo/financeiro. Idempotente (ON CONFLICT chave).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/cobranca', 'pm', 'publicado'
FROM (VALUES
 ('pm.cobranca.queima_tela', 'Cobrança · Queima do fee', 'Queima do fee no período',
  'Acompanhamento, por contrato recorrente, de quanto do fee já foi entregue no período contra o contratado. É leitura — não se edita.',
  'Mostra onde o fee estourou a cota (entregas acima do contratado), que é o excedente a cobrar além da mensalidade.',
  'Um fee de 7 peças/mês com 9 entregues aparece como "Excedente a cobrar" (2 acima do contratado).',
  'Confundir a queima com o valor do fee: aqui é a cota de entregas do período, não o dinheiro do mês.',
  10),
 ('pm.cobranca.queima_contratado', 'Cobrança · Queima do fee', 'Contratado no período',
  'Soma das quantidades contratadas dos itens do fee com limite, na periodicidade de cada item. Indicador, não se edita.',
  'É a cota de entregas combinada no contrato para o período — a base de comparação da queima.',
  'Fee com 2 itens de 3 e 4 peças = 7 contratadas no período.',
  'Somar itens sem limite: itens à vontade não entram na cota.',
  11),
 ('pm.cobranca.queima_entregues', 'Cobrança · Queima do fee', 'Entregues no período',
  'Jobs criados no período para os itens com limite do fee (exceto cancelados). Indicador, não se edita.',
  'Mostra o quanto já foi consumido da cota — base para saber se há excedente.',
  '5 jobs criados no mês para uma cota de 7 = 5 entregues.',
  'Esperar contar jobs de outro contrato: conta só os jobs ligados a este fee.',
  12),
 ('pm.cobranca.queima_pct', 'Cobrança · Queima do fee', 'Queima (%)',
  'Percentual entregue sobre o contratado (entregues ÷ contratado). Pode passar de 100% quando há excedente. Indicador, não se edita.',
  'Dá de relance o quanto do fee já foi usado no período e quando a cota está perto de estourar.',
  '7 de 7 entregues = 100%; 9 de 7 = 129% (excedente).',
  'Ler o % como receita: é consumo da cota, não dinheiro.',
  13),
 ('pm.cobranca.queima_situacao', 'Cobrança · Queima do fee', 'Situação da cota',
  'Resumo da cota do fee no período: Em curso, Cota cheia, Excedente a cobrar ou Sem limite. Indicador, não se edita.',
  'Aponta os fees que estouraram a cota — exatamente os que geram cobrança de excedente além da mensalidade.',
  '"Excedente a cobrar" = entregou mais do que o contratado; combine a cobrança do extra com o cliente.',
  'Tratar "Sem limite" como estouro: itens à vontade não têm cota e nunca estouram.',
  14)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
