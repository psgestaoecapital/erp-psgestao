-- Segurança (Protocolo PS a07fa074, camada 6 "anon sem GRANT em tabela de empresa") · item 2.
-- Caixa code-desenvolvedor-3 · continuação do achado do Eng. Chefe 12/12 (DoS por varredura anônima).
--
-- Mesma meta das migrations 20261214102145 (erp_pagar/erp_receber) e 20261214102245 (sync logs),
-- agora nas duas maiores tabelas do núcleo P&M (agency) com company_id e GRANT a anon
-- (prioridade por pg_class.reltuples):
--   agency_jobs     ~28 mil linhas
--   agency_tarefas  ~22 mil linhas
-- Ambas têm RLS por company_id ligada; uma varredura anônima (anon tem statement_timeout=3s)
-- prende CPU do banco varrendo a tabela inteira com a RLS, sem vazar linha — vetor de DoS.
--
-- CONFERÊNCIA ANTES DE REVOGAR (RD-38, provado no código em origin/main):
--   SELECT has_table_privilege('anon','public.agency_jobs','SELECT'),
--          has_table_privilege('anon','public.agency_tarefas','SELECT');
--   → antes desta migration: true / true (authenticated também true; RLS ligada nas duas).
--   As 35 referências no código (src/app/dashboard/pm/**, src/components/pm/**, src/lib/pm/**,
--   src/app/api/pm/** e src/app/dashboard/producao/**) são TODAS rotas autenticadas de /dashboard,
--   rotas de API do servidor (service_role) e libs do servidor; NENHUMA edge function e NENHUMA
--   rota pública (fora de /dashboard) lê essas tabelas com a chave anônima. O portal do cliente
--   (/dashboard/pm/portal-cliente) roda sob sessão autenticada, não anônima. Portanto o acesso
--   logado (authenticated, protegido por RLS por company_id) NÃO muda.
--
-- DECISÃO JÁ GRAVADA (não é decisão nova): meta do protocolo de segurança
--   "anon sem GRANT em tabela de empresa". Esta migration apenas EXECUTA essa meta.
--
-- ESTA MIGRATION (ADITIVA ao estado de segurança, idempotente, sem DDL de estrutura,
--   sem tocar dado de cliente): remove todo privilégio de anon e PUBLIC nas duas tabelas.
--   authenticated mantém os privilégios dele (a RLS por company_id continua valendo).

REVOKE ALL ON TABLE public.agency_jobs    FROM anon;
REVOKE ALL ON TABLE public.agency_jobs    FROM PUBLIC;
REVOKE ALL ON TABLE public.agency_tarefas FROM anon;
REVOKE ALL ON TABLE public.agency_tarefas FROM PUBLIC;

-- ACEITE (pós-merge, provado no dado):
--   has_table_privilege('anon','public.agency_jobs','SELECT')    → false
--   has_table_privilege('anon','public.agency_tarefas','SELECT') → false
--   GET .../rest/v1/agency_jobs?select=*&limit=1 com a chave pública volta 401/42501 em < 1 s;
--   telas de Jobs/Tarefas do P&M logadas seguem funcionando na DEMO.
