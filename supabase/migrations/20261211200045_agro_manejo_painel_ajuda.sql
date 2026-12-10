-- Agro · Manejo & Pesagem — "?" de ajuda (RD-95) no PAINEL (blueprint req 33070a63? não — req 8862d7da,
-- tela 8 "Manejo e pesagem", /dashboard/agro/manejo). O painel já exibe os indicadores que o requisito pede
-- (animais pesados nos últimos 30 dias, animais sem pesagem e peso médio por categoria), mas nenhum deles tinha
-- o "?" do componente padrão AjudaCampo. Esta migration semeia os textos de ajuda dos 6 indicadores do painel.
--
-- RD-38 (prova no dado, DEMO Fazenda Modelo b0700000-…0009, propriedade a9900009-…0001):
--   SELECT fn_pec_manejo_painel('b0700000-0000-4000-a000-000000000009','a9900009-0000-4a00-b000-000000000001');
--   → {"pesados_30d":0,"sem_pesagem":54,"total_pesagens":0,"peso_medio_categoria":null}
--   bate com o painel (Pesados 30d = 0, Sem pesagem = 54, Total pesagens = 0, sem categorias ainda).
--
-- Segurança: aditiva e idempotente (INSERT ... WHERE NOT EXISTS por chave+rota). Não cria tabela/coluna, não
--   altera dado de cliente, não toca RLS. Tabela de catálogo de ajuda (erp_ajuda_campo), leitura por
--   fn_ajuda_campo_listar. Faixa de migration do desenvolvedor_4_g: segundos :45.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/agro/manejo', 'Painel de manejo', 'agro', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('agro.manejo.pesados_30d', 1, 'Pesados (30 dias)',
    'Indicador: quantos animais do rebanho ativo tiveram pelo menos uma pesagem registrada nos últimos 30 dias.',
    'Mostra se a rotina de pesagem está em dia. A porcentagem compara com o total de animais ativos e muda de cor (vermelho abaixo de 30%, amarelo até 70%, verde acima).',
    'Rebanho de 54 animais, 20 pesados no mês = 20 pesados (37% do rebanho).',
    'Confundir com o total de pesagens: aqui conta o animal uma vez, mesmo que tenha sido pesado várias no período.'),
  ('agro.manejo.total_pesagens', 2, 'Total de pesagens',
    'Indicador: quantas pesagens já foram lançadas para esta propriedade, somando todo o histórico.',
    'Dá a dimensão do histórico de peso disponível para calcular ganho de peso e peso médio por categoria.',
    '3 pesagens por animal em 18 animais ao longo do ano = 54 pesagens.',
    'Esperar que seja igual ao número de animais: um mesmo animal costuma ter várias pesagens no histórico.'),
  ('agro.manejo.sem_pesagem', 3, 'Sem pesagem',
    'Indicador: quantos animais ativos nunca tiveram uma pesagem registrada.',
    'Aponta o rebanho que ainda está fora do controle de peso — são os animais a priorizar na próxima pesagem em lote.',
    '54 animais ativos e nenhuma pesagem lançada = 54 sem pesagem.',
    'Ignorar o número alto: sem peso de entrada não há como medir ganho de peso nem custo por arroba.'),
  ('agro.manejo.gmd_medio', 4, 'GMD médio (kg/dia)',
    'Indicador: ganho médio diário do rebanho, calculado entre as duas últimas pesagens de cada animal com histórico.',
    'Mede a performance da recria/engorda. Muda de cor (vermelho abaixo de 0,5; amarelo até 0,8; verde acima) para sinalizar lotes lentos.',
    'Animal de 200 kg que passou a 230 kg em 60 dias = 0,5 kg/dia.',
    'Comparar GMD de categorias muito diferentes: bezerro em aleitamento e boi de engorda têm padrões distintos.'),
  ('agro.manejo.peso_categoria', 5, 'Peso médio por categoria',
    'Indicador: peso médio da última pesagem de cada animal, agrupado por categoria (bezerro, novilha, boi...).',
    'Permite comparar as categorias entre si e acompanhar a evolução do peso médio do plantel. O "n" ao lado é quantos animais entraram na média.',
    'Boi: 420 kg (n=12); Novilha: 310 kg (n=8).',
    'Tirar conclusão com "n" pequeno: poucos animais pesados distorcem a média da categoria.'),
  ('agro.manejo.repro_distribuicao', 6, 'Distribuição reprodutiva',
    'Indicador: quantas matrizes estão em cada estado reprodutivo (prenha, vazia, descarte...), a partir do último evento de reprodução de cada uma.',
    'Dá o retrato do rebanho de cria para decidir cobertura, descarte e expectativa de parição.',
    'Prenha · 18, Vazia · 6, Descarte · 2.',
    'Esperar números aqui sem lançar os eventos de reprodução na aba Reprodução: sem evento, a matriz não aparece.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave AND a.rota = '/dashboard/agro/manejo'
);
