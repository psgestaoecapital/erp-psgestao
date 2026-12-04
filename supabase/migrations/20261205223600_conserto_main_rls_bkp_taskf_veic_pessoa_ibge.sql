-- conserto-main (gilberto-esteira) · PORTÃO vermelho: spec de SEGURANÇA
-- e2e/jornadas/aceitacao/seguranca-search-path-prb.spec.ts:36 falhou porque
-- fn_seguranca_rls_auditar().ok = false com 1 achado:
--   tabela_sem_rls_com_anon = ["_bkp_taskf_veic_pessoa_ibge"]
--
-- Causa (RD-38, provado no dado): a migration 20261205223030_veic_pessoa_fiscal_cadastro_ibge.sql
-- criou a cópia de segurança public._bkp_taskf_veic_pessoa_ibge com os jsonb consignante_endereco e
-- vendedor_pf (dado pessoal/fiscal real de veículos) mas, como toda tabela nova no public, nasceu com
-- RLS DESLIGADA e GRANT total para anon/authenticated (padrão do Supabase). Resultado: anon lia as 7
-- linhas pelo REST. Fere a regra do briefing ("Tabela nova nasce com RLS e sem GRANT ao anon") — LGPD.
--
-- Conserto RESTRITIVO (só fecha acesso; NÃO toca em nenhum valor de dado): liga RLS e remove o grant de
-- anon/authenticated/PUBLIC. A tabela é cópia de segurança interna; só postgres/service_role (que
-- ignoram RLS) precisam dela. Idempotente: ENABLE RLS e REVOKE podem re-rodar sem erro (deploy-migrations).
-- Prova no PR: fn_seguranca_rls_auditar().ok = true e tabela_sem_rls_com_anon = [] depois do conserto.

ALTER TABLE IF EXISTS public._bkp_taskf_veic_pessoa_ibge ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF to_regclass('public._bkp_taskf_veic_pessoa_ibge') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON public._bkp_taskf_veic_pessoa_ibge FROM anon';
    EXECUTE 'REVOKE ALL ON public._bkp_taskf_veic_pessoa_ibge FROM authenticated';
    EXECUTE 'REVOKE ALL ON public._bkp_taskf_veic_pessoa_ibge FROM PUBLIC';
  END IF;
END $$;
