-- P&M · Tela 119 (Portal do cliente) · req 33831b9d · RD-95 "?" do canal WhatsApp de pedidos.
-- Acompanha a "entrada colada" (estado honesto RD-42): sem credencial do cliente, a equipe cola o pedido
-- recebido pelo WhatsApp e cria um rascunho de job; o sistema confere o saldo do fee antes.
-- Aditiva/idempotente: só ACRESCENTA chaves novas (upsert pela própria chave). Não toca linha existente.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.portal.whatsapp_cliente', '/dashboard/pm/portal-cliente', 'Pedidos pelo WhatsApp',
   'Cliente do pedido',
   'Escolha o cliente que mandou o pedido pelo WhatsApp. O rascunho de job é criado para ele.',
   'Liga o pedido ao cliente certo, para o job entrar na carteira dele e o sistema conferir o saldo do fee do período.',
   'Cliente: “Clareamento Dental Ltda”.',
   'Deixar sem cliente: o job fica solto e o saldo do fee não é conferido.',
   'pm', 1, 'publicado'),
  ('pm.portal.whatsapp_texto', '/dashboard/pm/portal-cliente', 'Pedidos pelo WhatsApp',
   'Pedido recebido (colar)',
   'Cole aqui o texto do pedido que o cliente mandou pelo WhatsApp. A primeira linha vira o título do rascunho; o texto inteiro fica na descrição do job.',
   'Transforma a conversa do WhatsApp em um rascunho de job sem redigitar, para a equipe revisar e produzir.',
   '“Oi! Preciso de 3 posts para o lançamento da promoção de verão, até sexta.”',
   'Colar vazio: sem texto não dá para criar o rascunho.',
   'pm', 2, 'publicado'),
  ('pm.portal.whatsapp_criar', '/dashboard/pm/portal-cliente', 'Pedidos pelo WhatsApp',
   'Criar rascunho de job',
   'Não se preenche: é uma ação. Cria o rascunho de job com o pedido colado, para o cliente escolhido.',
   'Abre o job já com o pedido do cliente, no status inicial, para a equipe detalhar e produzir. Antes de criar, o sistema confere o saldo do fee e avisa se o pedido passa do contratado.',
   'Clicar em “Criar rascunho de job” → job criado em “Não iniciada”.',
   'Criar sem conferir o aviso de saldo: o pedido pode estar acima do escopo do fee e gerar cobrança.',
   'pm', 3, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status,
  atualizado_em = now();
