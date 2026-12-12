-- RD-95: os 3 indicadores da faixa principal do Portal do cliente (P&M) ganham "?" —
-- "Aguardando aprovação", "Em produção" e "Entregues". A faixa do relatório mensal já tinha ajuda;
-- esta faixa (situação atual das peças) não tinha (auditoria 11/12: "?" em parte dos campos da tela).
-- Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE); só semeia texto de ajuda, não toca dado de cliente.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.portal.kpi_aguardando',
   '/dashboard/pm/portal-cliente', 'Situação das peças', 'Aguardando aprovação',
   'Indicador só de leitura: quantas peças estão esperando o aval do cliente agora.',
   'Mostra o que depende do cliente para andar; é o primeiro número a olhar para destravar entregas paradas na aprovação.',
   'Ex.: "3" = três peças esperando o "ok" do cliente.',
   'Deixar peças acumularem aqui: elas não avançam para produção nem entram no cumprimento do mês enquanto não forem aprovadas.',
   'pm', 40, 'publicado'),
  ('pm.portal.kpi_producao',
   '/dashboard/pm/portal-cliente', 'Situação das peças', 'Em produção',
   'Indicador só de leitura: quantas peças estão em andamento na agência neste momento.',
   'Dá o tamanho do trabalho em curso para aquele cliente; ajuda a ver a carga da equipe e o que está por entregar.',
   'Ex.: "5" = cinco peças sendo feitas.',
   'Confundir com entregues: aqui é o que ainda está sendo produzido, não o que já saiu.',
   'pm', 41, 'publicado'),
  ('pm.portal.kpi_entregues',
   '/dashboard/pm/portal-cliente', 'Situação das peças', 'Entregues',
   'Indicador só de leitura: quantas peças já foram publicadas ou concluídas.',
   'Mostra o que já foi entregue ao cliente; é a base do cumprimento do escopo e da conversa de resultado com o cliente.',
   'Ex.: "12" = doze peças concluídas/publicadas.',
   'Ler como entregues do mês inteiro quando é a situação atual das peças carregadas — o fechamento por mês fica no relatório mensal.',
   'pm', 42, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
