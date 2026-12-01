-- conserto-main · Pauta P&M: chaves de ajuda próprias da barra "Filtrar por" (pm.pauta.barra.*).
-- A barra e o painel de filtro usavam as mesmas chaves (pm.pauta.filtro.*) → dois "?" com o mesmo data-testid
-- (derrubou o @pos na #7123) e, condicionado ao painel, o gate check-ajuda-campo não reconhecia o "?". ADITIVA.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('pm.pauta.barra.responsavel', '/dashboard/pm/pauta', 'Filtros', 'Responsável (barra)',
  'Escolha a pessoa que executa os jobs para ver só a pauta dela.',
  'Filtra a Pauta por quem faz o trabalho, sem abrir o painel de filtros.',
  'Bruno → só os jobs do Bruno.', 'O filtro fica salvo: use "Limpar" para voltar a ver todos.', 'pm', 31, 'publicado'),
 ('pm.pauta.barra.cliente', '/dashboard/pm/pauta', 'Filtros', 'Cliente (barra)',
  'Escolha o cliente para ver só os jobs dele.',
  'Filtra a Pauta por cliente, sem abrir o painel de filtros.',
  'Café Serra Azul → só os jobs desse cliente.', 'O filtro fica salvo: use "Limpar" para voltar a ver todos.', 'pm', 32, 'publicado'),
 ('pm.pauta.barra.atendimento', '/dashboard/pm/pauta', 'Filtros', 'Atendimento (barra)',
  'Escolha a pessoa de atendimento, ou "Sem atendimento", para ver só esses jobs.',
  'Mostra a pauta por quem cuida da conta do cliente.',
  'Ana (atendimento) → só os jobs das contas da Ana.', 'Use "Sem atendimento" para achar os jobs ainda sem ninguém.', 'pm', 33, 'publicado')
ON CONFLICT (chave) DO NOTHING;
