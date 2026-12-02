-- CONSERTO-MAIN (gilberto-esteira) — reverte a regressão de segurança da PR #6576.
--
-- O QUE QUEBROU (RD-38, provado no dado de produção horsymhsinqcimflrtjo):
--   A #6576 (migration 20261201090335_pm_equipe_grant_select_agency_equipe) aplicou
--     GRANT SELECT ON TABLE public.agency_equipe TO authenticated;
--   um GRANT de TABELA INTEIRA, que dá SELECT em TODAS as colunas — inclusive custo_hora
--   (custo/salário por pessoa, protegido por LGPD). O desenho original (migration
--   20261003107000) dava SELECT só por COLUNA, "lê tudo MENOS custo_hora"; o custo sai
--   apenas por fn_pm_equipe_custos, que registra o acesso em pm_equipe_custo_acesso_log.
--
-- QUEM PEGOU: dois testes de segurança @pos-migration ficaram VERMELHOS na main e
--   congelaram a esteira (portão RLS/LGPD nunca vai para quarentena):
--     • e2e/jornadas/aceitacao/atak-status-equipe-rls.spec.ts:73  (custo_hora veio 200, devia ser 42501)
--     • e2e/jornadas/aceitacao/lgpd-salario-custo-pessoa.spec.ts:57 (custo_hora legível por authenticated)
--
-- CORREÇÃO: remover o GRANT de tabela e restaurar o GRANT por coluna do desenho original,
--   excluindo custo_hora. ADITIVA/IDEMPOTENTE, não altera dado de cliente, não toca policy.
--   A policy agency_equipe_ler (isolamento por empresa) permanece intacta.
--
-- PROVA RD-38 (BEGIN/ROLLBACK em produção, antes deste arquivo):
--   depois do REVOKE+GRANT abaixo, role_column_grants(authenticated, SELECT) =
--     {ativo,cargo,company_id,created_at,excluido_em,excluido_motivo,excluido_por,id,
--      jornada_horas_dia,nome,setor,updated_at,user_id}  — custo_hora AUSENTE;
--   role_table_grants(authenticated, SELECT) = AUSENTE (sem grant de tabela inteira).
--
-- OBS. PRODUTO (para o dev do núcleo / Eng. Chefe): o card "Carga × capacidade" de
--   /dashboard/pm/equipe (bug que a #6576 tentou consertar) deve ler só as colunas
--   permitidas (ou usar fn_pm_equipe_custos para o custo) — NÃO reabrir custo_hora direto.
--   O erroAmigavel da #6576 (CargaEquipe.tsx) foi mantido na main (melhora de UX, inofensivo).
--
-- Code: gilberto-esteira

REVOKE SELECT ON TABLE public.agency_equipe FROM authenticated;

GRANT SELECT (
  id, company_id, user_id, nome, cargo, setor, jornada_horas_dia, ativo,
  created_at, updated_at, excluido_em, excluido_motivo, excluido_por
) ON public.agency_equipe TO authenticated;
