-- PM · Eventos (tela de eventos) · RD-95 "?" — semeia o texto de ajuda ("?") do campo "Motivo (opcional)" do modal
-- de confirmação de ação do evento (cancelar/remover etc.), que não tinha o "?" do padrão. Aditiva e idempotente:
-- só insere no catálogo GLOBAL de ajuda (public.erp_ajuda_campo, sem dono/RLS); ON CONFLICT não sobrescreve.
-- Code: desenvolvedor_5_g.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum) VALUES
  ('pm.eventos.motivo', '/dashboard/pm/eventos', 'Eventos · Ação', 'pm', 'publicado', 30,
   'Motivo (opcional)', 'O motivo da ação que você está confirmando no evento (por exemplo, por que está cancelando).',
   'Fica registrado junto com a ação, para a equipe entender depois por que o evento mudou.',
   'Cancelado pelo cliente', 'Deixar em branco quando o motivo é importante para o histórico do evento.')
ON CONFLICT (chave) DO NOTHING;
