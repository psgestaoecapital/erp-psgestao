-- Agro · Reprodução (Cria) — tela 7, /dashboard/agro/reproducao. Blueprint req 35ea2f8c.
-- Até aqui a rota era só PlaceholderModulo ("Em breve", com emoji como ícone — viola RD-106). Esta PR entrega a tela
-- funcional de Cria: lista das matrizes/novilhas com o estado reprodutivo atual e registro de eventos por fêmea
-- (IATF, diagnóstico de gestação prenha/vazia e parição), reaproveitando a fn_pec_repro_registrar já publicada.
-- A "estação de monta" como entidade de temporada fica para uma fatia seguinte (o estado reprodutivo não tem hoje um
-- valor "coberta/monta" no CHECK de erp_pec_repro_evento — decisão do Eng. Chefe/CEO anotada no checkpoint).
--
-- Esta migration só semeia os textos de ajuda (RD-95) da tela nova. Aditiva e idempotente (INSERT ... WHERE NOT EXISTS
-- por chave+rota). Não cria tabela/coluna, não altera dado de cliente, não toca RLS. Catálogo erp_ajuda_campo.
-- Faixa de migration do desenvolvedor_4_g: segundos :45.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/agro/reproducao', 'Reprodução (Cria)', 'agro', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('agro.reproducao.evento', 1, 'Tipo de evento',
    'O que está sendo registrado nesta rodada: IATF (inseminação), Diagnóstico de gestação (prenha ou vazia) ou Parição.',
    'Define quais campos a tela pede e qual estado reprodutivo cada fêmea marcada passa a ter.',
    'Dia do diagnóstico da estação: escolha "Diagnóstico" e marque prenha/vazia por animal.',
    'Registrar "prenha" sem ter feito o diagnóstico: use o tipo certo para o estado não ficar errado no painel.'),
  ('agro.reproducao.data', 2, 'Data',
    'A data em que o evento aconteceu (inseminação, diagnóstico ou parto).',
    'É a data do evento gravado no histórico de cada fêmea e base da previsão de parto.',
    'Diagnóstico feito em 10/12/2026.',
    'Deixar a data de hoje quando o manejo foi feito noutro dia: o histórico fica fora de ordem.'),
  ('agro.reproducao.touro', 3, 'Touro / sêmen',
    'O reprodutor usado na cobertura ou o touro do sêmen na IATF (opcional).',
    'Liga a cria ao reprodutor, para acompanhar desempenho por touro mais tarde.',
    'IATF com sêmen do touro "Nelore 123".',
    'Escolher uma fêmea no lugar do touro: a lista aqui mostra só machos ativos.'),
  ('agro.reproducao.dg_metodo', 4, 'Método do diagnóstico',
    'Como a gestação foi confirmada: toque, ecografia ou avaliação visual.',
    'Fica registrado junto ao diagnóstico, para rastrear a confiabilidade do resultado.',
    'Ecografia aos 30 dias.',
    'Marcar "visual" num diagnóstico precoce: o toque/ecografia são mais seguros no início.'),
  ('agro.reproducao.previsao', 5, 'Previsão de parto',
    'A data prevista para o parto, quando a fêmea é diagnosticada prenha.',
    'Alimenta o indicador de partos previstos e ajuda a organizar o manejo de parição.',
    'Prenha em 10/12 com previsão para 15/09 do ano seguinte.',
    'Deixar em branco numa prenha: sem a previsão o painel não consegue avisar o parto.'),
  ('agro.reproducao.observacao', 6, 'Observação',
    'Uma nota livre sobre o evento (condição da fêmea, intercorrência, lote).',
    'Guarda o detalhe que não cabe nos campos fixos, visível no histórico da fêmea.',
    '"Escore corporal baixo, reforçar suplementação."',
    'Escrever dado que tem campo próprio (como a data) só na observação: o painel não lê a observação.'),
  ('agro.reproducao.animais', 7, 'Fêmeas',
    'A lista de matrizes e novilhas ativas da propriedade; marque as que receberão este evento.',
    'O evento escolhido é aplicado de uma vez a todas as fêmeas marcadas.',
    'Marcar as 12 novilhas da estação para registrar a IATF de todas juntas.',
    'Marcar uma fêmea e esquecer de salvar: o evento só grava ao confirmar.'),
  ('agro.reproducao.kpi_prenhas', 8, 'Prenhas',
    'Indicador: quantas fêmeas estão com o último estado "prenha".',
    'Mostra o resultado da estação de monta e a expectativa de bezerros.',
    '18 prenhas de 26 matrizes.',
    'Comparar com o total sem contar as novilhas que ainda não entraram em reprodução.'),
  ('agro.reproducao.kpi_vazias', 9, 'Vazias',
    'Indicador: quantas fêmeas estão com o último estado "vazia".',
    'Aponta as fêmeas a reinseminar ou candidatas a descarte reprodutivo.',
    '6 vazias após o diagnóstico.',
    'Deixar vazias sem decisão: elas custam sem gerar cria.'),
  ('agro.reproducao.kpi_partos', 10, 'Partos previstos (60 dias)',
    'Indicador: fêmeas prenhas com previsão de parto nos próximos 60 dias.',
    'Antecipa o manejo de parição (piquete maternidade, acompanhamento).',
    '4 partos previstos para os próximos 2 meses.',
    'Ignorar quando o número sobe: parto sem acompanhamento aumenta a mortalidade de bezerros.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave AND a.rota = '/dashboard/agro/reproducao'
);
