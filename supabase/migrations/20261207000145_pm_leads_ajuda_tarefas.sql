-- PM · Leads · Tarefas do lead (componente TarefasLead, usado na tela de Leads) · RD-95 "?" — semeia os textos de
-- ajuda ("?") dos campos do formulário de tarefa/follow-up do lead (O que precisa ser feito, Data, Hora, Responsável
-- e Resultado ao concluir), que não tinham o "?" do padrão. Aditiva e idempotente: só insere no catálogo GLOBAL de
-- ajuda (public.erp_ajuda_campo, sem dono/RLS); ON CONFLICT não sobrescreve texto já existente.
-- Code: desenvolvedor_5_g.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum) VALUES
  ('pm.tarefas.titulo', '/dashboard/pm/leads', 'Leads · Tarefas', 'pm', 'publicado', 60,
   'O que precisa ser feito', 'A ação de acompanhamento do lead: a próxima coisa a fazer para avançar a negociação.',
   'Vira um lembrete no card do lead e na sua agenda, para nenhum follow-up ser esquecido.',
   'Ligar para apresentar a proposta', 'Escrever algo genérico como "falar" sem dizer o que fazer.'),
  ('pm.tarefas.data', '/dashboard/pm/leads', 'Leads · Tarefas', 'pm', 'publicado', 61,
   'Data', 'O dia em que a tarefa deve ser feita.',
   'Ordena a fila de follow-up e marca a tarefa como atrasada quando a data passa.',
   '12/12/2026', 'Deixar sem data — a tarefa não entra na agenda nem avisa de atraso.'),
  ('pm.tarefas.hora', '/dashboard/pm/leads', 'Leads · Tarefas', 'pm', 'publicado', 62,
   'Hora', 'A hora aproximada da tarefa (opcional).',
   'Ajuda a encaixar o contato na agenda do dia quando o horário importa.',
   '14:30', 'Pôr hora sem data — sem o dia a hora não serve de lembrete.'),
  ('pm.tarefas.responsavel', '/dashboard/pm/leads', 'Leads · Tarefas', 'pm', 'publicado', 63,
   'Responsável', 'Quem na equipe vai executar essa tarefa. Por padrão é você.',
   'Direciona o follow-up para a pessoa certa e aparece na agenda dela.',
   'Eu (ou outro da equipe)', 'Deixar com a pessoa errada e o follow-up ficar sem dono.'),
  ('pm.tarefas.resultado', '/dashboard/pm/leads', 'Leads · Tarefas', 'pm', 'publicado', 64,
   'Resultado / motivo', 'Ao concluir, o que aconteceu (se foi feita) ou por que foi cancelada.',
   'Guarda o histórico da negociação para quem pegar o lead depois entender o que já rolou.',
   'Pediu proposta até sexta', 'Concluir sem anotar nada e perder o contexto do contato.')
ON CONFLICT (chave) DO NOTHING;
