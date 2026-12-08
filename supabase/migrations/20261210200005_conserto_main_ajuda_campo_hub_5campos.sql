-- conserto-main (gilberto-esteira) · RD-95 "?" em 5 campos de modal do Hub que deixaram o gate
-- check-ajuda-campo VERMELHO na main (todo commit desde ee39598). São campos de confirmação
-- (nome da nova obra; motivo de exclusão/revogação) que nasceram sem o <AjudaCampo>.
-- Esta migration é ADITIVA e só semeia texto de ajuda (catálogo), idempotente (ON CONFLICT DO NOTHING).
-- Não cria/altera estrutura, não toca dado de cliente. Faixa de versão :05 (esteira), acima da main.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('projetos.clientes.nova_obra_nome','/dashboard/projetos/clientes','Nova obra','Nome da obra',
  'O nome com que esta obra vai aparecer nas listas e relatórios. O endereço e a numeração padrão (OBR-AAAA-NNNN) já vêm preenchidos.',
  'Identifica a obra no Hub, no financeiro e nos relatórios; é o rótulo que todo mundo vê.',
  'Residência Lago Norte — Bloco A','Deixar em branco ou repetir o nome de outra obra do mesmo cliente, o que dificulta achar depois.',
  'projetos',10,'publicado'),
 ('projetos.engenharia.excluir_takeoff_motivo','/dashboard/projetos/engenharia','Excluir take-off','Motivo da exclusão',
  'Por que este take-off está sendo excluído. Mínimo de 3 caracteres. A exclusão é rastreável (fica registrado quem, quando e por quê).',
  'Guarda o histórico da exclusão para auditoria — o take-off e os ambientes dele saem do orçamento.',
  'Planta substituída pela revisão 2','Apagar sem explicar: depois ninguém sabe por que o take-off sumiu do orçamento.',
  'projetos',20,'publicado'),
 ('projetos.obra_materiais.excluir_motivo','/dashboard/projetos/obras/[id]/materiais','Remover requisição','Motivo da exclusão',
  'Por que esta requisição está sendo tirada desta obra. A solicitação na gestão não é apagada — só o vínculo com a obra.',
  'Deixa rastro de por que o material deixou de ser desta obra, sem perder a requisição original.',
  'Requisição vinculada à obra errada','Achar que exclui a solicitação inteira: aqui só o vínculo com esta obra é removido.',
  'projetos',30,'publicado'),
 ('obra.portal.revogar_motivo','/dashboard/projetos/obras/[id]/portal-cliente','Revogar acesso','Motivo (opcional)',
  'Se quiser, registre por que o acesso do cliente ao portal está sendo revogado. Pode deixar em branco.',
  'Guarda o contexto da revogação para consulta futura; não é obrigatório.',
  'Obra entregue; contato do cliente trocado','Revogar por engano sem anotar o motivo e depois não lembrar se foi proposital.',
  'projetos',40,'publicado'),
 ('hub.takeoff.acervo.excluir_motivo','/dashboard/projetos/takeoff/acervo','Excluir planta','Motivo da exclusão',
  'Por que esta planta vai para a lixeira. Mínimo de 3 letras. Fica auditável (quem, quando e por quê); planta já confirmada (que virou orçamento) não pode ser excluída.',
  'Mantém o histórico da exclusão no acervo para auditoria.',
  'Planta duplicada, enviada por engano','Tentar excluir uma planta já confirmada (vira orçamento) — o sistema bloqueia.',
  'projetos',50,'publicado')
ON CONFLICT (chave) DO NOTHING;
