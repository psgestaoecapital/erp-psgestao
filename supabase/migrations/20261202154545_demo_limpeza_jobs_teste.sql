-- Limpeza SÓ-DEMO dos JOBS de teste que poluem a demonstração da P&M (CEO 29/11, PRIORIDADE 02/06).
-- O CEO viu na DEMO P&M jobs "[BOT] Job …" e jobs de R$ 2,00 na Margem por Job. Esta migration apaga SÓ os jobs
-- COM MARCA DE TESTE (titulo [BOT]/[DOT] ou valor_job = 2,00) e os filhos deles, e SÓ em empresa de demonstração
-- (companies.is_demo = true). Nunca toca dado de cliente real (RD-94.1).
--
-- Fatia segura: só JOBS marcados. Prova RD-38 (lida no banco, 29/11): nesses jobs não há filho sem CASCADE
-- (agency_comissao = 0, agency_integracao_evento = 0), então o DELETE cascateia limpo (tarefas/comentários/
-- timesheet/etc.). Antes: 5 jobs marcados nas DEMOs (4 visíveis na P&M + 1 em outra DEMO). A remoção do CLIENTE de
-- teste "[BOT] Cliente Agência" e da árvore de ~7,6 mil jobs dele (a maioria já excluída logicamente) vem noutra
-- fatia, após prova em cópia local (apaga ~30 mil linhas e tem contrato com filhos a conferir — não arriscar o
-- deploy-migrations). Idempotente: reexecutar não acha mais marcados (não faz nada).
--
-- Cópia de segurança dos jobs apagados ANTES (auditoria). @pos-migration prova 0 marcados depois.

-- 1) Backup dos jobs que serão apagados (idempotente).
--    Tabela interna de auditoria da limpeza: RLS ligada e sem acesso anon/authenticated (não é dado de API).
--    Sem policy = ninguém lê por PostgREST; só o canal de serviço (migration/auditoria) enxerga.
CREATE TABLE IF NOT EXISTS public.agency_jobs_bkp_demo_limpeza_2911 (LIKE public.agency_jobs INCLUDING DEFAULTS);
ALTER TABLE public.agency_jobs_bkp_demo_limpeza_2911 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_jobs_bkp_demo_limpeza_2911 FROM anon, authenticated;
COMMENT ON TABLE public.agency_jobs_bkp_demo_limpeza_2911 IS
  'Backup de auditoria dos jobs de teste removidos da DEMO P&M (PRIORIDADE 02/06, CEO 29/11). Retenção até 2027-03-01; pode ser descartada depois.';

DO $$
DECLARE v_demo uuid[] := ARRAY(SELECT id FROM public.companies WHERE is_demo = true);
BEGIN
  -- alvo: jobs com marca de teste, só em DEMO
  CREATE TEMP TABLE _tj ON COMMIT DROP AS
    SELECT id FROM public.agency_jobs
    WHERE company_id = ANY(v_demo)
      AND (titulo LIKE '[BOT]%' OR titulo LIKE '[DOT]%' OR valor_job = 2.00);

  -- backup só do que ainda não foi copiado (idempotência)
  INSERT INTO public.agency_jobs_bkp_demo_limpeza_2911
  SELECT j.* FROM public.agency_jobs j
  WHERE j.id IN (SELECT id FROM _tj)
    AND NOT EXISTS (SELECT 1 FROM public.agency_jobs_bkp_demo_limpeza_2911 b WHERE b.id = j.id);

  -- filhos SEM cascade (defensivo; provado = 0)
  DELETE FROM public.agency_comissao          WHERE job_id IN (SELECT id FROM _tj);
  DELETE FROM public.agency_integracao_evento WHERE job_id IN (SELECT id FROM _tj);

  -- jobs marcados (CASCADE cuida de tarefas/comentários/timesheet/etc.; SET NULL nos opcionais)
  DELETE FROM public.agency_jobs WHERE id IN (SELECT id FROM _tj);
END $$;
