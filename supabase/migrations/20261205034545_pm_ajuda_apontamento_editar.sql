-- P&M · tela 12 (Apontamento de horas) · req 4fc0e873 — ajuda "?" da ação Editar
-- O front da edição de apontamento (livre 2 dias ao titular, depois só o gestor — RPC fn_pm_timesheet_editar,
-- #7478) precisa do "?" obrigatório da RD-95 na nova ação "Editar". Aditiva e idempotente: só insere a chave de
-- ajuda que falta, sem tocar estrutura nem dado de empresa.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
SELECT
  'pm.apontamento.editar',
  '/dashboard/pm/apontamento-horas',
  'Lançamentos',
  'Editar lançamento',
  'Corrige as horas, a data ou a descrição de um lançamento já feito. O titular edita livre por 2 dias; depois disso, só o gestor da equipe. Toda edição fica registrada (valor anterior e novo, quem editou).',
  'Mantém Horas, Custo e a margem do job corretos quando um lançamento saiu com valor ou data errados, sem precisar excluir e lançar de novo.',
  'Lançou 2h num job e eram 3h: abra Editar, corrija para 3 e salve.',
  'Tentar editar um lançamento de mais de 2 dias sem ser gestor — nesse caso o sistema avisa que só o gestor pode. Peça ao gestor da equipe.',
  'pm',
  21
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'pm.apontamento.editar');
