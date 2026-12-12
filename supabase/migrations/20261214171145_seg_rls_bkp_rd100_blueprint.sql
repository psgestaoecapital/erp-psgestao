-- conserto-main (RD-109 · Eng. Chefe 12/12/2026) · @pos vermelho em seguranca-search-path-prb.spec.ts:36.
-- Causa provada no dado (RD-38): a #8934 criou a cópia de segurança public.blueprint_tela_requisito_bkp_rd100_1214
-- com CREATE TABLE ... AS, que nasce SEM RLS e com os privilégios padrão do Supabase para anon/authenticated.
-- fn_seguranca_rls_auditar() → tabela_sem_rls_com_anon = [blueprint_tela_requisito_bkp_rd100_1214], ok=false.
-- Conserto aditivo e idempotente: liga RLS (sem policy = ninguém lê pela API) e tira os privilégios de anon,
-- PUBLIC e authenticated. A cópia é só para o service_role (auditoria/volta da RD-100). Nenhum dado é alterado.
-- Prevenção permanente na mesma PR: scripts/merge/migration-tabela-rls.ts no check_migrations (check exigido).

ALTER TABLE IF EXISTS public.blueprint_tela_requisito_bkp_rd100_1214 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.blueprint_tela_requisito_bkp_rd100_1214 FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.blueprint_tela_requisito_bkp_rd100_1214 FROM authenticated;
