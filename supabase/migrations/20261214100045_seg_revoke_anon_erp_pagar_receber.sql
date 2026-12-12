-- Segurança (Protocolo PS a07fa074, camada 6 "anon sem consulta a tabela grande").
-- Caixa code-desenvolvedor-3 · achado do Eng. Chefe na auditoria diária de 12/12/2026.
--
-- ACHADO (RD-38, provado no dado): com a chave pública (anon/publishable),
--   GET .../rest/v1/erp_pagar?select=*&limit=1  e o mesmo em erp_receber
--   devolvem HTTP 500 "57014 canceling statement due to statement timeout"
--   (anon tem statement_timeout=3s). A RLS NÃO vazou linha, mas cada chamada
--   anônima prende ~3 s de CPU do banco varrendo a tabela inteira com a RLS —
--   qualquer pessoa com a chave do site repete em laço e derruba o banco.
--   Prova (só leitura):
--     SELECT has_table_privilege('anon','public.erp_pagar','SELECT'),
--            has_table_privilege('anon','public.erp_receber','SELECT');
--   → antes desta migration: true / true.
--
-- DECISÃO JÁ GRAVADA (não é decisão nova): meta do protocolo de segurança
--   "anon sem GRANT em tabela de empresa". Esta migration apenas EXECUTA essa meta.
--
-- CONFERÊNCIA ANTES DE REVOGAR (code-desenvolvidor-3): nenhuma rota anônima lê
--   essas tabelas direto. As 39 referências no código (src/**, supabase/functions/**)
--   são rotas autenticadas de /dashboard, rotas de API do servidor (service_role) e
--   libs do servidor (fiscal/banco); nenhuma página pública (portal do cliente, link de
--   proposta, formulário de lead) consulta erp_pagar/erp_receber com a chave anônima.
--   Portanto o acesso logado (authenticated, protegido por RLS por company_id) NÃO muda.
--
-- ESTA MIGRATION (ADITIVA ao estado de segurança, idempotente, sem DDL de estrutura,
--   sem tocar dado de cliente): remove todo privilégio de anon e PUBLIC nas duas tabelas.
--   authenticated mantém os privilégios dele (a RLS por company_id continua valendo).

REVOKE ALL ON TABLE public.erp_pagar   FROM anon;
REVOKE ALL ON TABLE public.erp_pagar   FROM PUBLIC;
REVOKE ALL ON TABLE public.erp_receber FROM anon;
REVOKE ALL ON TABLE public.erp_receber FROM PUBLIC;

-- ACEITE (pós-merge, provado no dado):
--   has_table_privilege('anon','public.erp_pagar','SELECT')   → false
--   has_table_privilege('anon','public.erp_receber','SELECT') → false
--   as duas URLs acima com a chave pública voltam 401/42501 em < 1 s;
--   telas de Pagar/Receber logadas seguem funcionando na DEMO.
