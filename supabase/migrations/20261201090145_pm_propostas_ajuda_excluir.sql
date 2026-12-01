-- RD-95/RD-106 · P&M Propostas: ajuda "?" do campo "Motivo" do modal de exclusão de proposta.
-- A tela trocava window.confirm+window.prompt por um modal com textarea de motivo (RD-106 — sem diálogo nativo).
-- O textarea é campo novo e exige "?" (RD-95); esta chave alimenta o AjudaCampo da tela.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.propostas.excluir',
   '/dashboard/pm/propostas',
   'Propostas · Ações',
   'Motivo da exclusão',
   'Opcional. Escreva por que está excluindo esta proposta. Fica no histórico de auditoria (quem, quando e por quê).',
   'Mantém o histórico rastreável. A exclusão é reversível: a proposta sai da lista, mas nada é apagado de vez.',
   'Ex.: cliente desistiu, proposta duplicada, valor refeito em outra.',
   'Excluir por engano: o registro continua no log de auditoria e a proposta pode ser recuperada.',
   'pm', 60, 'publicado')
ON CONFLICT (chave) DO NOTHING;
