-- SEGURANÇA · RD-38 · meta "anon sem GRANT em tabela de empresa" (Protocolo PS a07fa074, camada 6)
-- Continuação do REVOKE de erp_pagar/erp_receber (PR #8907). Fecha o vetor de derrubada:
-- com a chave pública (anon) qualquer pessoa varre tabelas grandes com company_id, prende CPU
-- do banco (statement_timeout) em laço. RLS segura o vazamento, mas a varredura é o ataque.
-- Aqui: as 4 tabelas internas MAIORES, sem nenhuma rota anônima (conferido em src/ e
-- supabase/functions/ — escritas por edge function/worker via service_role; nenhuma página
-- pública lê): erp_sync_log (~824k), ind_atak_fato (~820k), psgc_job_queue, erp_email_log.
-- REVOKE só do papel anon (e PUBLIC); authenticated e service_role mantêm o acesso.
-- PROVA (BEGIN..ROLLBACK): antes anon=true/auth=true; depois anon=false/auth=true/svc=true.
-- Aditiva/idempotente (REVOKE repetível). Não altera dado de cliente. RLS continua ligada.

REVOKE ALL ON public.erp_sync_log  FROM anon, PUBLIC;
REVOKE ALL ON public.ind_atak_fato FROM anon, PUBLIC;
REVOKE ALL ON public.psgc_job_queue FROM anon, PUBLIC;
REVOKE ALL ON public.erp_email_log FROM anon, PUBLIC;
