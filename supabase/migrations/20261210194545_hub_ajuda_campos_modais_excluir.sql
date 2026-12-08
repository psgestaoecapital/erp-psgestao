-- Hub de Projetos · ajuda de campo "?" (RD-95) dos 5 campos de modal que o gate check-ajuda-campo apontava sem "?".
-- São campos de texto dentro de modais (nome da nova obra; "motivo" das ações de excluir/revogar auditáveis) nas telas:
--   /dashboard/projetos/clientes                       (modal "Nova obra para …")
--   /dashboard/projetos/engenharia                     (modal "Excluir o take-off")
--   /dashboard/projetos/obras/[id]/materiais           (modal "Excluir o vínculo da requisição")
--   /dashboard/projetos/obras/[id]/portal-cliente      (modal "Revogar o acesso")
--   /dashboard/projetos/takeoff/acervo                 (modal "Excluir a planta")
-- A UI (na mesma PR) põe <AjudaCampo chave="..."> no rótulo de cada campo. Esta migration só cadastra o texto da ajuda.
-- ADITIVA e idempotente: só INSERT ... ON CONFLICT (chave) DO NOTHING em erp_ajuda_campo. Nada alterado/removido;
-- nenhum dado de cliente real é tocado.
-- Plano de volta:
--   DELETE FROM public.erp_ajuda_campo WHERE chave IN (
--     'projetos.clientes.nova_obra_nome','projetos.engenharia.excluir_takeoff_motivo',
--     'projetos.obra_materiais.excluir_motivo','projetos.obra_portal.revogar_motivo',
--     'projetos.takeoff_acervo.excluir_motivo');

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.clientes.nova_obra_nome', '/dashboard/projetos/clientes', 'Nova obra', 'Nome da obra',
  'Um nome curto que identifique a obra do cliente. Ela nasce com o endereço da venda (ou do cliente) e a numeração padrão (OBR-AAAA-NNNN).',
  'Achar a obra depois na lista e nos relatórios sem depender só do número.',
  'Reforma loja Centro · Galpão BR-116 · Casa Alphaville Q12',
  'Deixar em branco ou repetir o nome de outra obra do mesmo cliente: fica difícil distinguir nas listas e medições.',
  'hub_projetos', 1, 1, 'publicado'),
 ('projetos.engenharia.excluir_takeoff_motivo', '/dashboard/projetos/engenharia', 'Excluir take-off', 'Motivo da exclusão',
  'Por que este take-off está saindo do orçamento (mín. 3 caracteres). A exclusão fica registrada (soft-delete rastreável) com este motivo.',
  'Deixar a trilha de auditoria: quem excluiu, quando e por quê — o take-off e os ambientes dele saem do orçamento.',
  'Planta substituída pela revisão 2 · Cadastrada por engano',
  'Escrever algo genérico como "erro": não ajuda quem auditar depois a entender o que aconteceu.',
  'hub_projetos', 2, 1, 'publicado'),
 ('projetos.obra_materiais.excluir_motivo', '/dashboard/projetos/obras/[id]/materiais', 'Excluir vínculo', 'Motivo da exclusão',
  'Por que o vínculo da requisição com esta obra está sendo removido. A solicitação na Gestão Empresarial não é apagada — só o vínculo com esta obra.',
  'Registrar de forma rastreável a remoção do vínculo, sem apagar a requisição original.',
  'Requisição duplicada · Vinculada à obra errada',
  'Achar que a solicitação some: ela continua na GE; aqui só o vínculo com a obra sai.',
  'hub_projetos', 3, 1, 'publicado'),
 ('projetos.obra_portal.revogar_motivo', '/dashboard/projetos/obras/[id]/portal-cliente', 'Revogar acesso', 'Motivo (opcional)',
  'Opcional: por que o acesso do cliente ao portal desta obra está sendo revogado. O cliente deixa de ver esta obra no portal; você pode convidá-lo de novo depois.',
  'Guardar o contexto da revogação para consulta futura, mesmo sendo opcional.',
  'Obra entregue · Contato trocado na empresa do cliente',
  'Confundir com excluir o cliente: aqui só o acesso ao portal desta obra é revogado, o cadastro permanece.',
  'hub_projetos', 4, 1, 'publicado'),
 ('projetos.takeoff_acervo.excluir_motivo', '/dashboard/projetos/takeoff/acervo', 'Excluir planta', 'Motivo da exclusão',
  'Por que a planta está sendo excluída do acervo (mín. 3 letras). Ela vai para a lixeira e fica auditável (quem, quando e por quê).',
  'Manter a trilha de auditoria da exclusão. Planta já confirmada (que virou orçamento) não pode ser excluída.',
  'Planta duplicada · Enviada por engano',
  'Tentar excluir planta que já virou orçamento: o sistema bloqueia; aqui só entram as que ainda não foram confirmadas.',
  'hub_projetos', 5, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
