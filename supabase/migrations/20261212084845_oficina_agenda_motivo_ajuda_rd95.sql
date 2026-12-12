-- RD-95 · Oficina · Agenda (/dashboard/oficina/agenda) · modal de ação (cancelar / excluir)
-- Ajuda "?" do campo "Motivo (opcional)" agora coletado num modal do kit (RD-106, no lugar do window.prompt
-- do navegador) ao cancelar ou excluir um agendamento. O front lê a chave por fn_ajuda_campo_listar; a gravação
-- segue por fn_agendamento_mudar_status / fn_agendamento_excluir (já em produção). ADITIVA e IDEMPOTENTE:
-- só INSERT com ON CONFLICT DO NOTHING; não toca dado de cliente, financeiro, permissão, RLS nem função.
-- Code: desenvolvedor_4_g.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('oficina.agenda.motivo','Oficina · Agenda','Motivo (opcional)',
 'Escreva por que o agendamento está sendo cancelado ou excluído. Pode deixar em branco.',
 'Fica registrado junto do agendamento para a equipe entender depois o que aconteceu (cliente desmarcou, lançamento errado, etc.).',
 'Cliente remarcou para a próxima semana.',
 'Usar Excluir quando o cliente só desmarcou: nesse caso use Cancelar — Excluir é para agendamento lançado por engano.',
 1,'/dashboard/oficina/agenda','oficina','publicado')
ON CONFLICT (chave) DO NOTHING;
