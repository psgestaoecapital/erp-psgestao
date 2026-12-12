-- SEGURANÇA · RD-38 · meta "anon sem GRANT em tabela de empresa" (Protocolo PS a07fa074, camada 6)
-- Item 2 do achado 37695eb9, fatia 2: tabelas de PONTO (folha), todas grandes, com company_id.
-- Fecha o vetor de varredura anônima (chave pública prende CPU do banco em laço).
-- Conferido em src/ e supabase/functions/: só rotas AUTENTICADAS (dashboard, componentes de
-- ponto) e rotas de API server-side (service_role); nenhuma página pública/anônima lê.
-- REVOKE só de anon (e PUBLIC); authenticated e service_role mantêm acesso; RLS segue ligada.
-- PROVA (BEGIN..ROLLBACK): antes anon=true/auth=true; depois anon=false/auth=true/svc=true.
-- Aditiva/idempotente. Não altera dado de cliente.

REVOKE ALL ON public.ind_ponto_marcacao FROM anon, PUBLIC;
REVOKE ALL ON public.ind_ponto_pausa    FROM anon, PUBLIC;
REVOKE ALL ON public.ind_ponto_dia      FROM anon, PUBLIC;
REVOKE ALL ON public.ind_ponto_horas    FROM anon, PUBLIC;
