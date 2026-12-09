-- Limpeza SÓ-DEMO dos JOBS de teste que poluem a demonstração da P&M (CEO 29/11, PRIORIDADE 02/06).
-- O CEO viu na DEMO P&M jobs "[BOT] Job …" e jobs de R$ 2,00 na Margem por Job. Esta migration marca como
-- EXCLUÍDOS (exclusão lógica) SÓ os jobs COM MARCA DE TESTE (titulo [BOT]/[DOT] ou valor_job = 2,00) e SÓ em
-- empresa de demonstração (companies.is_demo = true). Nunca toca dado de cliente real (RD-94.1).
--
-- AJUSTE DO ENG. CHEFE (#6611, 30/11): o padrão da casa para ruído de DEMO é EXCLUSÃO LÓGICA (precedente #6373),
-- não DELETE com cascata. Trocado o DELETE por UPDATE agency_jobs SET excluido_em = now(): reversível, sem apagar
-- linha e sem cascata em tarefas/timesheet. A tabela de backup deixou de ser necessária e foi removida.
--
-- Prova RD-38 (lida no banco de produção, 01/12): alvo marcado em DEMO ainda não excluído = 4 (5 no total, 1 já
-- excluído antes); alvo em empresa NÃO-demo = 0 (nenhum dado de cliente real tocado). Regra Pdois (a19c76aa):
-- company_id 36b69d77-b4ea-414b-8519-2ff6621c8de7 NÃO é is_demo -> 0 linhas da Pdois afetadas.
-- Idempotente: o WHERE excluido_em IS NULL faz o reexecutar não marcar de novo.
-- O spec @pos-migration (demo-pm-sem-jobs-teste) filtra excluido_em=is.null e continua provando o mesmo.

DO $$
DECLARE v_demo uuid[] := ARRAY(SELECT id FROM public.companies WHERE is_demo = true);
BEGIN
  -- alvo: jobs com marca de teste, só em DEMO, ainda não excluídos
  CREATE TEMP TABLE _tj ON COMMIT DROP AS
    SELECT id FROM public.agency_jobs
    WHERE company_id = ANY(v_demo)
      AND (titulo LIKE '[BOT]%' OR titulo LIKE '[DOT]%' OR valor_job = 2.00)
      AND excluido_em IS NULL;

  -- exclusão LÓGICA (reversível). Sem DELETE, sem cascata nos filhos.
  UPDATE public.agency_jobs
     SET excluido_em = now()
   WHERE id IN (SELECT id FROM _tj)
     AND excluido_em IS NULL;
END $$;
