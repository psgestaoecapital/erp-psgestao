-- P&M · Rentabilidade por cliente (Z2 · margem completa, tarefa 04/06) — ajuda "?" das colunas/indicadores novos.
-- A tela passa a mostrar a margem completa por cliente (receita − custo direto − indiretas rateadas), vinda da RPC
-- fn_pm_rentabilidade_cliente. RD-95: todo campo/coluna/indicador/gráfico novo tem "?"; o texto vem do banco
-- (erp_ajuda_campo, lido por fn_ajuda_campo_listar). Aditivo e idempotente: só semeia chaves de ajuda. Sem RLS nova
-- (a tabela já é lida pela RPC de ajuda). Sem dado de cliente.

insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  (
    'pm.rentab.receita',
    '/dashboard/pm/rentabilidade',
    'Rentabilidade por cliente',
    'Receita',
    'Não se preenche aqui: é calculado. Soma do que a empresa faturou para o cliente no período (títulos a receber e contratos do cliente).',
    'É o ponto de partida da margem. Quanto maior a receita para o mesmo custo, maior a rentabilidade do cliente.',
    'R$ 7.000,00 no mês',
    'Confundir receita com o que já entrou no caixa: aqui conta o faturamento do período, recebido ou não.',
    'pm', 20, 1, 'publicado'
  ),
  (
    'pm.rentab.custo_direto',
    '/dashboard/pm/rentabilidade',
    'Rentabilidade por cliente',
    'Custo direto',
    'Não se preenche aqui: é calculado. Custo das horas medidas nos jobs do cliente (horas confirmadas × custo/hora real da folha).',
    'Mostra quanto o trabalho dedicado ao cliente custou de fato. Entra direto no desconto da margem.',
    'R$ 547,50',
    'Esperar ver aqui o custo de terceiros/mídia: nesta visão o custo direto é só o das horas da equipe. Terceiros e mídia aparecem na margem por job.',
    'pm', 21, 1, 'publicado'
  ),
  (
    'pm.rentab.margem',
    '/dashboard/pm/rentabilidade',
    'Rentabilidade por cliente',
    'Margem (R$)',
    'Não se preenche aqui: é calculado. Receita menos o custo direto menos as despesas indiretas rateadas para o cliente.',
    'Diz, em reais, quanto o cliente deixou de resultado no período. Negativo (vermelho) = o cliente deu prejuízo.',
    'R$ 133,53 positivo; -R$ 287,43 negativo',
    'Achar que margem negativa é erro do sistema: pode significar que as indiretas rateadas para o cliente superaram a receita dele.',
    'pm', 22, 1, 'publicado'
  ),
  (
    'pm.rentab.margem_pct',
    '/dashboard/pm/rentabilidade',
    'Rentabilidade por cliente',
    'Margem %',
    'Não se preenche aqui: é calculado. Margem em reais dividida pela receita do cliente, em porcentagem.',
    'Permite comparar clientes de tamanhos diferentes: um cliente pequeno pode ser mais rentável, em %, que um grande.',
    '3,72% positivo; -4,11% negativo',
    'Comparar só o valor em reais entre clientes: a % mostra quem é proporcionalmente mais rentável.',
    'pm', 23, 1, 'publicado'
  ),
  (
    'pm.rentab.margem_media',
    '/dashboard/pm/rentabilidade',
    'Rentabilidade por cliente',
    'Margem média da carteira',
    'Não se preenche aqui: é calculado. Margem total da carteira (soma das margens) dividida pela receita total, em %.',
    'Resume a rentabilidade de toda a carteira de clientes no período, num número só.',
    '1,8%',
    'Confundir com a média simples das margens dos clientes: aqui é ponderada pela receita, para não dar peso igual a clientes muito diferentes.',
    'pm', 24, 1, 'publicado'
  ),
  (
    'pm.rentab.graf_margem',
    '/dashboard/pm/rentabilidade',
    'Rentabilidade por cliente',
    'Margem % por cliente (gráfico)',
    'Não se preenche: é um gráfico de leitura. Cada barra é a margem % de um cliente no período.',
    'Mostra de relance quais clientes puxam o resultado para cima (barras verdes) e quais dão prejuízo (barras vermelhas).',
    'Barra verde em 3,72%; barra vermelha em -4,11%',
    'Ler a altura da barra como receita: a barra é a margem %, não o faturamento.',
    'pm', 25, 1, 'publicado'
  ),
  (
    'pm.rentab.ordenar',
    '/dashboard/pm/rentabilidade',
    'Rentabilidade por cliente',
    'Ordenar por',
    'Escolha a coluna que ordena a tabela (margem, receita, custo ou margem %) e a direção (maior ou menor primeiro).',
    'Ajuda a achar rápido o cliente mais rentável ou o que mais dá prejuízo, sem rolar a lista toda.',
    'Ordenar por Margem, menor primeiro, para ver os prejuízos no topo.',
    'Achar que a ordenação muda os números: ela só reordena as linhas; os valores são os mesmos.',
    'pm', 26, 1, 'publicado'
  )
on conflict (chave) do update set
  rota = excluded.rota,
  grupo = excluded.grupo,
  rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher,
  para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo,
  erro_comum = excluded.erro_comum,
  vertical = excluded.vertical,
  ordem = excluded.ordem,
  versao = excluded.versao,
  status = excluded.status;
