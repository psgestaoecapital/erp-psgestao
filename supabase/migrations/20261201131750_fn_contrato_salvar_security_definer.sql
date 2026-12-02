-- RECONCILIAÇÃO RD-52 (gilberto-esteira, conserto-main 01/12/2026):
-- Esta versão (20261201131750) estava no ledger (supabase_migrations.schema_migrations),
-- aplicada em produção, mas SEM arquivo no repo — um órfão que quebrou o deploy-migrations
-- ("Remote migration versions not found in local migrations directory"). O conteúdo abaixo é
-- EXATAMENTE o que rodou (statements[1] do ledger); provado no dado (RD-38): a função viva
-- já está com prosecdef=true. O ALTER é idempotente; db push trata a versão como aplicada e
-- não reexecuta. Nada de novo é decidido aqui — só o repo passa a refletir o que já é lei em prod.

-- fn_contrato_salvar era SECURITY INVOKER e grava em audit_log_global, que o papel authenticated não pode inserir
-- (42501 → "Você não tem permissão para esta ação nesta empresa"). Todas as outras funções que auditam ali são
-- SECURITY DEFINER. A função já tem guarda própria: auth.uid() obrigatório + empresa no escopo do usuário (ou admin)
-- + na edição a cobrança tem de ser da mesma empresa.
ALTER FUNCTION public.fn_contrato_salvar(uuid, uuid, jsonb) SECURITY DEFINER;
