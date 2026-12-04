-- P&M · tela 114 (Rentabilidade) · Z2 "custo não vinculado visível" — ajuda ("?") da seção
-- "Custo de horas sem cliente" (front na PR da tela; RPC fn_pm_rentab_horas_sem_cliente na #7469).
-- Aditiva e idempotente: só cadastra as chaves de ajuda (RD-95) dos 4 indicadores da seção.
-- Sem efeito em dado de cliente; erp_ajuda_campo é catálogo global de ajuda da interface.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.rentab.sem_cliente_custo','/dashboard/pm/rentabilidade','Custo de horas sem cliente','Custo fora da margem',
   'Não se preenche: é calculado. Soma do custo das horas da equipe apontadas no período SEM um cliente (horas medidas × custo/hora real da folha).',
   'Mostra quanto de custo de horas pago ficou de fora de toda margem por cliente. É o trabalho que você pagou mas não conseguiu ligar a nenhum cliente — quanto menor, melhor a rentabilidade medida.',
   'R$ 17.715,90',
   'Achar que esse valor já está descontado na margem por cliente acima: ele NÃO está — justamente por não ter cliente. Para entrar na margem, ligue a hora ao cliente certo no apontamento.',
   'pm', 70, 1, 'publicado'),
  ('pm.rentab.sem_cliente_horas','/dashboard/pm/rentabilidade','Custo de horas sem cliente','Horas sem cliente',
   'Não se preenche: é calculado. Total de horas apontadas no período sem um cliente informado.',
   'Dimensiona o tamanho do vazamento em horas. Muitas horas sem cliente indicam apontamento incompleto ou tempo não faturável que precisa de atenção.',
   '248,55 h',
   'Confundir com as horas totais da equipe: aqui são só as horas SEM cliente, não o esforço total do período.',
   'pm', 71, 1, 'publicado'),
  ('pm.rentab.sem_cliente_pessoas','/dashboard/pm/rentabilidade','Custo de horas sem cliente','Pessoas',
   'Não se preenche: é calculado. Quantidade de pessoas da equipe com pelo menos um apontamento sem cliente no período.',
   'Ajuda a saber se o custo sem cliente está concentrado em poucas pessoas ou espalhado pela equipe, orientando onde ajustar o apontamento.',
   '2',
   'Esperar o total da equipe: conta só quem teve apontamento sem cliente no período.',
   'pm', 72, 1, 'publicado'),
  ('pm.rentab.sem_cliente_linhas','/dashboard/pm/rentabilidade','Custo de horas sem cliente','Apontamentos',
   'Não se preenche: é calculado. Número de linhas de apontamento (timesheet) sem cliente no período.',
   'Mostra o volume de lançamentos que precisam de cliente. Serve de ponto de partida para revisar e corrigir os apontamentos.',
   '2.966',
   'Tratar como número de horas: é a contagem de lançamentos, não a soma das horas (essa fica no indicador "Horas sem cliente").',
   'pm', 73, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum,
  vertical=EXCLUDED.vertical, ordem=EXCLUDED.ordem, status=EXCLUDED.status, atualizado_em=now();
