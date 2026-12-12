-- RD-95: os 2 controles sem "?" da tela /dashboard/producao (P&M) ganham ajuda —
-- o seletor de situação da etapa no painel do job e o seletor de mover o job de estágio.
-- Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE); só semeia texto de ajuda, não toca dado de cliente.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.producao.etapa_status',
   '/dashboard/producao',
   'Painel do job',
   'Situação da etapa',
   'Escolha em que ponto está a etapa do job: "A fazer" (ainda não começou), "Fazendo" (em andamento) ou "Concluída" (terminada).',
   'Mostra o andamento do job etapa a etapa: alimenta a pauta, o que está parado ou atrasado e a conclusão do job quando todas as etapas fecham.',
   'Ex.: ao começar a arte, mude a etapa "Criação" de "A fazer" para "Fazendo".',
   'Deixar a etapa em "Fazendo" depois de pronta: o job parece atrasado e a pauta da equipe fica errada.',
   'pm', 60, 'publicado'),
  ('pm.producao.mover_estagio',
   '/dashboard/producao',
   'Job',
   'Mover o job de estágio',
   'Escolha o estágio do fluxo para onde o job vai (ex.: Briefing, Produção, Aprovação, Entregue). É a mesma mudança feita arrastando o card no kanban.',
   'Avança o job pelo fluxo da agência sem arrastar o card — útil no celular e em listas; mantém o estágio em dia para a pauta e os relatórios.',
   'Ex.: terminada a arte, mova o job de "Produção" para "Aprovação".',
   'Pular um estágio (ir direto para "Entregue" sem aprovação): o histórico do fluxo fica furado e a cobrança por etapa pode não disparar.',
   'pm', 61, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
