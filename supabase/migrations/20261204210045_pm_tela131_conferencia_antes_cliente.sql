-- P&M · tela 131 (IA · Revisão automática antes do cliente · req 6ba6fc1f) — fatia 1 (banco)
-- Conferência de prontidão do job na fila de Aprovação do cliente (/dashboard/pm/aprovacao):
-- antes de enviar o link/aprovar, o gestor vê de relance o que ainda falta no job (cliente vinculado,
-- briefing, valor e prazo). Esta migration é só o "?" (RD-95) do painel; o cálculo é front-only sobre
-- dados já carregados do agency_jobs (sem novo dado de cliente, sem RPC).
-- Aditiva e idempotente: INSERT único em erp_ajuda_campo (catálogo global de ajuda), ON CONFLICT no-op.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('pm.aprovacao.conferencia',
   '/dashboard/pm/aprovacao',
   'Aprovação · Conferência',
   'Conferência antes do cliente',
   'Nada a preencher aqui: é uma conferência automática. O painel lê o próprio job e mostra, com um ✓ ou um alerta, se ele já tem cliente vinculado, briefing, valor e prazo.',
   'Evita enviar ao cliente um job ainda incompleto — você vê de relance o que falta e resolve antes de gerar o link ou aprovar.',
   'Um job sem briefing aparece com o alerta "Briefing: falta"; depois de ligar o briefing ao job, o item fica ✓.',
   'Achar que o ✓ garante que a peça está certa: a conferência confere só a prontidão do cadastro do job, não a arte em si — para revisar a peça, use "Revisar peça".',
   'pm',
   0)
ON CONFLICT (chave) DO NOTHING;
