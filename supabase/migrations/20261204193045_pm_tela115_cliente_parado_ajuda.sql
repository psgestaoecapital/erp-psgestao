-- P&M · tela 115 · req d53d6b08 · ajuda (RD-95) do painel "Cobrança do cliente parado".
-- A função fn_pm_cliente_parado (banco, #7400) já está na main; esta migration só SEMEIA as chaves de ajuda
-- que a tela nova usa. Aditiva e idempotente: nenhuma linha existente é alterada (ON CONFLICT DO NOTHING).
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.cliente_parado.painel', '/dashboard/pm/produtividade', 'Cobrança do cliente parado', 'Clientes parados',
   'Não se preenche: é calculado. Lista os jobs ativos que estão aguardando o cliente há um número mínimo de dias, agrupados por cliente.',
   'Mostra onde a entrega travou no cliente para você cobrar ou acionar — job parado no cliente não vira entrega.',
   '2 clientes com 3 jobs parados há 5 dias ou mais',
   'Confundir com job parado na equipe: aqui só entram os jobs que aguardam resposta/material do cliente.',
   'pm', 80, 1, 'publicado'),
  ('pm.cliente_parado.dias_min', '/dashboard/pm/produtividade', 'Cobrança do cliente parado', 'Dias parado (mínimo)',
   'Escolha a partir de quantos dias de espera no cliente o job entra na lista (3, 5, 7 ou 14 dias).',
   'Filtra o ruído: só os jobs parados há tempo suficiente para valer a cobrança aparecem.',
   '5 dias',
   'Usar um número alto demais e esconder jobs recém-parados que já poderiam ser cobrados.',
   'pm', 81, 1, 'publicado'),
  ('pm.cliente_parado.dias_max', '/dashboard/pm/produtividade', 'Cobrança do cliente parado', 'Há quantos dias',
   'Não se preenche: é o maior número de dias que um job daquele cliente está parado aguardando resposta.',
   'Prioriza a cobrança: comece pelos clientes com mais dias de espera.',
   '12 dias',
   'Ler como a média: é o pior caso (o job mais antigo) daquele cliente.',
   'pm', 82, 1, 'publicado'),
  ('pm.cliente_parado.jobs', '/dashboard/pm/produtividade', 'Cobrança do cliente parado', 'Jobs parados',
   'Não se preenche: são os jobs ativos daquele cliente que aguardam o cliente, com o título, os dias de espera e o motivo.',
   'Dá o detalhe para a conversa de cobrança: qual peça está parada e por quê.',
   'Social media — post de dezembro · 7 dias · aguardando aprovação',
   'Achar que inclui job já concluído ou cancelado: só entram os jobs ativos aguardando o cliente.',
   'pm', 83, 1, 'publicado')
on conflict (chave) do nothing;
