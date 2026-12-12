-- Segurança · Protocolo PS a07fa074, camada 6 "anon sem consulta a tabela grande" · RD-38
-- DECISÃO JÁ GRAVADA (meta: 0 tabelas com company_id + GRANT a anon). Não é decisão nova.
--
-- PROBLEMA: a role 'anon' (chave pública/publishable) tem SELECT em tabelas grandes com
-- company_id. A RLS segura as linhas (nada vaza), mas cada GET anônimo varre a tabela inteira
-- aplicando a RLS e consome ~statement_timeout (3s) de CPU do banco — qualquer pessoa com a
-- chave do site repete em laço e derruba o banco (DoS). Continuação das fatias #8907
-- (erp_pagar/erp_receber + gate), #8942 (sync/log) e #8943 (ponto).
--
-- FATIA 3 — tabelas CONFERIDAS como SEM rota anônima (grep em src/ e supabase/functions/,
-- 12/12): todas as leituras estão em páginas de /dashboard (role authenticated), rotas de API
-- server-side com supabaseAdmin/service_role + exigirLogin, ou RPC com guarda
-- (fn_psgc_dre_horizontal). Nenhuma página pública (portal, proposta, lead) lê estas tabelas.
--   erp_crm_oportunidade_historico  (~40.186 linhas) · dashboard/projetos/oportunidades
--   erp_banco_sync_log              (~20.603)        · components/ponto + api/banco (admin)
--   psgc_fluxo_realizado            (~18.870)        · api/dashboard/universal (admin+login) + dashboard/home
--   conciliacao_regra               (~16.600)        · sem leitura no cliente
--   erp_estoque_movimentacoes       (~9.871)         · dashboard/commerce/estoque
--   erp_entity_mapping              (~9.092)         · sem leitura no cliente
--   psgc_dre                        (~5.553)         · via RPC fn_psgc_dre_horizontal (guarda) + dashboard
--
-- PROVA (RD-38 · banco vivo, ANTES): has_table_privilege('anon','<tabela>','SELECT') = true para as 7.
-- PROVA (DEPOIS, nesta migration): false para as 7; authenticated/service_role preservados.
-- Idempotente (REVOKE). Sem alteração de dado de cliente. RLS e grants de authenticated intactos.

REVOKE ALL ON TABLE public.erp_crm_oportunidade_historico FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.erp_banco_sync_log             FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.psgc_fluxo_realizado           FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.conciliacao_regra              FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.erp_estoque_movimentacoes      FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.erp_entity_mapping             FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.psgc_dre                       FROM anon, PUBLIC;

DO $$
DECLARE
  t text;
  tabelas text[] := ARRAY[
    'erp_crm_oportunidade_historico','erp_banco_sync_log','psgc_fluxo_realizado',
    'conciliacao_regra','erp_estoque_movimentacoes','erp_entity_mapping','psgc_dre'
  ];
BEGIN
  FOREACH t IN ARRAY tabelas LOOP
    IF has_table_privilege('anon','public.'||t,'SELECT') THEN
      RAISE EXCEPTION 'anon ainda tem SELECT em public.% apos REVOKE', t;
    END IF;
    IF NOT has_table_privilege('authenticated','public.'||t,'SELECT') THEN
      RAISE EXCEPTION 'authenticated perdeu SELECT em public.% (regressao)', t;
    END IF;
  END LOOP;
END $$;
