-- Segurança (Protocolo PS a07fa074, camada 6 "anon sem GRANT em tabela de empresa") · item 2.
-- Caixa code-desenvolvedor-3 · continuação do achado do Eng. Chefe 12/12 (DoS por varredura anônima).
--
-- Mesma meta da migration 20261214151545 (erp_pagar/erp_receber), agora nas DUAS maiores tabelas
-- internas com company_id e GRANT a anon (prioridade por pg_class.reltuples):
--   erp_sync_log       ~824 mil linhas  (a MAIOR da base)
--   erp_banco_sync_log  ~21 mil linhas
-- Ambas têm RLS por company_id ligada; uma varredura anônima de ~824 mil linhas prende CPU do banco.
--
-- CONFERÊNCIA ANTES DE REVOGAR (RD-38): são logs de sincronização gravados pelo SERVIDOR.
--   erp_sync_log       → lido só por src/components/conectores/ConectorAtakAgente.tsx (UI de
--                        /dashboard, autenticada) e por rotas de API do servidor (service_role).
--   erp_banco_sync_log → lido só por src/components/ponto/PontoView.tsx (UI autenticada) e por
--                        rotas /api/banco e /api/industrial (service_role).
--   NENHUMA página pública / chave anônima lê essas tabelas direto (o coletor ATAK usa RPC com
--   EXECUTE a anon, não SELECT de tabela). authenticated mantém o acesso (RLS por company_id).
--
-- ESTA MIGRATION (ADITIVA ao estado de segurança, idempotente, sem DDL de estrutura,
--   sem tocar dado de cliente): remove todo privilégio de anon e PUBLIC nas duas tabelas.

REVOKE ALL ON TABLE public.erp_sync_log       FROM anon;
REVOKE ALL ON TABLE public.erp_sync_log       FROM PUBLIC;
REVOKE ALL ON TABLE public.erp_banco_sync_log FROM anon;
REVOKE ALL ON TABLE public.erp_banco_sync_log FROM PUBLIC;

-- ACEITE (pós-merge, provado no dado):
--   has_table_privilege('anon','public.erp_sync_log','SELECT')       → false
--   has_table_privilege('anon','public.erp_banco_sync_log','SELECT') → false
--   conectores ATAK e ponto bancário logados seguem funcionando na DEMO.
