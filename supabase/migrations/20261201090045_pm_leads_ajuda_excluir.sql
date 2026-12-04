-- RD-95/RD-106 · P&M Leads: ajuda "?" do campo "Motivo" do modal de exclusão de lead.
-- A tela trocava window.prompt por um modal com textarea de motivo (RD-106 — sem diálogo nativo).
-- O textarea é campo novo e exige "?" (RD-95); esta chave alimenta o AjudaCampo da tela.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.leads.excluir',
   '/dashboard/pm/leads',
   'Leads · Ações',
   'Motivo da exclusão',
   'Opcional. Escreva por que está tirando este lead do funil. Fica registrado na auditoria (quem, quando e por quê).',
   'Mantém o histórico rastreável mesmo depois da exclusão. O lead é um soft-delete: sai do Kanban, mas pode ser recuperado depois.',
   'Ex.: duplicado, desistiu, virou cliente por outro canal.',
   'Excluir por engano: o registro continua no log de auditoria e o lead pode ser recuperado.',
   'pm', 50, 'publicado')
ON CONFLICT (chave) DO NOTHING;
