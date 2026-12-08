-- P&M · tela 125 (Assistente e agentes de IA operacionais) · req 3f32b65e
-- "Agentes que trabalham sozinhos e pedem só a aprovação": rascunho do planejamento do mês seguinte,
-- cobrança de aprovação parada, relatório mensal ao cliente e sugestão do apontamento do dia.
--
-- Esta migration é ADITIVA e idempotente: só semeia as chaves de ajuda (RD-95, "?") do novo painel
-- de /dashboard/pm/bot. Não cria/altera estrutura, não toca dado de cliente, não mexe em RLS/permissão.
-- A tela (front) é publicada em PR separada (regra CEO 29/11); o "?" fica pronto quando esta entrar na main.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.bot.agentes_aprovacao', '/dashboard/pm/bot', 'Agentes operacionais', 'Agentes que pedem sua aprovação',
   'Não se preenche: é calculado. Os agentes preparam o trabalho sozinhos e só pedem que você revise e aprove.',
   'Reúne, num lugar só, o que os agentes já adiantaram para você: o planejamento do mês seguinte, as cobranças de aprovação paradas, o relatório mensal ao cliente e o apontamento do dia sugerido. Você revisa e decide.',
   'Cobrança de aprovação parada: 2 clientes · Apontamento do dia: revisar',
   'Esperar que o agente conclua sozinho: ele só prepara e leva você ao lugar de aprovar; a decisão é sua.',
   'pm', 24, 1, 'publicado'),
  ('pm.bot.agente_plano_mes', '/dashboard/pm/bot', 'Agentes operacionais', 'Rascunho do planejamento do mês seguinte',
   'Não se preenche: o agente propõe um rascunho do planejamento do próximo mês a partir dos jobs recorrentes e da pauta.',
   'Adianta o planejamento do mês que vem para você só ajustar e aprovar, em vez de começar do zero.',
   'Abrir o planejamento e revisar a proposta do próximo mês',
   'Confundir o rascunho com o plano aprovado: nada é publicado sem você confirmar.',
   'pm', 25, 1, 'publicado'),
  ('pm.bot.agente_cobranca', '/dashboard/pm/bot', 'Agentes operacionais', 'Cobrança de aprovação parada',
   'Não se preenche: é a contagem de clientes com entregas paradas esperando a aprovação do cliente.',
   'Entrega parada esperando o cliente aprovar atrasa o job inteiro: o agente aponta quem cobrar e leva você à tela de aprovações.',
   '2 clientes · 3 jobs parados há 5 dias ou mais',
   'Cobrar sem conferir o motivo: abra a aprovação para ver o que está pendente antes de acionar o cliente.',
   'pm', 26, 1, 'publicado'),
  ('pm.bot.agente_relatorio', '/dashboard/pm/bot', 'Agentes operacionais', 'Relatório mensal ao cliente',
   'Não se preenche: o agente prepara o relatório do mês (entregas, horas e resultados) para você revisar e enviar.',
   'Monta o relatório mensal que o cliente espera, para você só revisar e aprovar o envio.',
   'Abrir os relatórios e revisar o resumo do mês',
   'Enviar sem revisar: o relatório é um rascunho até você aprovar.',
   'pm', 27, 1, 'publicado'),
  ('pm.bot.agente_apontamento', '/dashboard/pm/bot', 'Agentes operacionais', 'Sugestão do apontamento do dia',
   'Não se preenche: o agente sugere as horas do seu dia a partir das ações que você fez no sistema.',
   'Monta o apontamento do dia pelas ações que o sistema registrou (comentários e trocas de etapa), para você só revisar e confirmar.',
   'Revisar meu dia e confirmar as horas sugeridas',
   'Confirmar sem revisar: a sugestão tem confiança baixa e é um ponto de partida, não o apontamento final.',
   'pm', 28, 1, 'publicado')
on conflict (chave) do nothing;
