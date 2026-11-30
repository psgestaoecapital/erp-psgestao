-- IND D1-01 · RD-95: ajuda "?" do campo "Motivo da exclusão" do modal de excluir turno
-- (/dashboard/industrial/apontamento). Aditiva e idempotente — só semeia a chave de ajuda;
-- não altera estrutura nem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (rota, chave, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, status, versao)
VALUES (
  '/dashboard/industrial/apontamento',
  'industria.apontamento.motivo_exclusao',
  'industria',
  'Motivo da exclusão do turno',
  'Diga por que está excluindo este turno (ex.: lançado em duplicidade, aberto por engano). O campo é obrigatório.',
  'Fica no rastro de auditoria junto de quem excluiu e quando, para explicar depois por que o turno saiu das listas e dos indicadores do dia.',
  'Turno lançado em duplicidade.',
  'Excluir sem conferir: a exclusão tira o turno dos indicadores do dia. Para reabrir, basta registrar o mesmo turno de novo.',
  'publicado',
  1
)
ON CONFLICT (chave) DO NOTHING;
