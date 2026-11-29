-- CONSERTO-MAIN · P&M tela 105 (/dashboard/pm/equipe) · LGPD — reverte a exposição de custo_hora
-- introduzida pela #6576 (20261201090335), que fez GRANT SELECT na TABELA inteira public.agency_equipe
-- para authenticated. Isso passou a deixar a coluna custo_hora (custo/hora por pessoa — dado sensível,
-- derivado de salário) LEGÍVEL pelo usuário logado, violando a LGPD.
--
-- Prova no dado (RD-38), ANTES desta migration (produção, 29/11):
--   SELECT grantee, privilege_type, column_name FROM information_schema.column_privileges
--   WHERE table_name='agency_equipe' AND grantee='authenticated' AND column_name='custo_hora';
--   → authenticated tem SELECT em custo_hora  ✗  (regressão)
-- Aceitação da main (@pos-migration) vermelha por isso em 2 specs CRÍTICOS:
--   • e2e/.../lgpd-salario-custo-pessoa.spec.ts  → "ainda legíveis: agency_equipe.custo_hora / authenticated"
--   • e2e/.../atak-status-equipe-rls.spec.ts     → "robô lê a equipe, mas NÃO o custo/hora direto"
--
-- Correção MÍNIMA e segura (núcleo · permissão · LGPD): trocar o GRANT SELECT de TABELA por SELECT em
-- NÍVEL DE COLUNA em TODAS as colunas EXCETO custo_hora. Assim:
--   • o card "Carga × capacidade" e a tela Equipe seguem lendo (usam COLUNAS_EQUIPE = id, company_id,
--     user_id, nome, cargo, setor, jornada_horas_dia, ativo — NENHUMA é custo_hora);
--   • custo_hora deixa de ser legível direto pelo logado — só pelo caminho com trava LGPD
--     (fn__mao_obra_pode_ver_individual, SECURITY DEFINER);
--   • a ESCRITA manual de custo_hora continua: authenticated mantém INSERT/UPDATE em custo_hora
--     (telas Equipe e margem-job gravam com Prefer: return=minimal, sem reler a coluna);
--   • anon permanece sem grant nenhum; a policy agency_equipe_ler (company_id) continua isolando por empresa.
-- ADITIVA quanto a dado: não cria/altera policy, não toca dado de cliente. Idempotente (REVOKE+GRANT
-- convergem para o mesmo estado). Code: code-desenvolvedor-3.

-- 1) Remove o SELECT amplo (tabela) que a #6576 deu.
REVOKE SELECT ON TABLE public.agency_equipe FROM authenticated;

-- 2) Devolve SELECT só nas colunas NÃO sensíveis (tudo menos custo_hora).
GRANT SELECT (
  id, company_id, user_id, nome, cargo, setor, jornada_horas_dia, ativo,
  created_at, updated_at, excluido_em, excluido_motivo, excluido_por
) ON TABLE public.agency_equipe TO authenticated;
