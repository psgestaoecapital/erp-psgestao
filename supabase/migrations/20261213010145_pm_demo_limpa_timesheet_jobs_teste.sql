-- P&M · DEMO · limpeza dos lançamentos de teste no Apontamento de horas (auditoria diária 10/12, tela 12/135).
-- O teste automático cria jobs "Carrossel — Dia das Crianças Xilofone <hash>" e os exclui, mas os lançamentos
-- de agency_timesheet com origem='sistema' ligados a esses jobs FICAM ativos e poluem a lista e o "Horas por
-- job" da DEMO P&M (nota 74 da auditoria). Esta migration faz o SOFT-DELETE (excluido_em) só desses lançamentos
-- órfãos de teste.
--
-- SÓ-DEMO, seguro em três camadas: (1) company é a DEMO P&M pelo id E por companies.is_demo = true;
-- (2) o job do lançamento está EXCLUÍDO e tem o título do teste ('%Xilofone%'); (3) o lançamento é origem
-- 'sistema'. Não toca dado de cliente real (nenhum lançamento manual, nenhum job ativo). Idempotente (só onde
-- excluido_em IS NULL). Atualiza SÓ excluido_em — não mexe em horas/job_id, então nenhum gatilho de recálculo
-- dispara (o job é excluído e não aparece em nenhuma tela), evitando qualquer efeito sobre o deploy.
-- Prova RD-38 na DEMO P&M (b0700000-...0002), antes: 323 lançamentos ativos ligados a esses jobs de teste,
-- 323 com o job já excluído, 323 origem='sistema', 0 reais. Depois: 0 (todos soft-deletados).

UPDATE public.agency_timesheet ts
   SET excluido_em = now()
  FROM public.companies co, public.agency_jobs j
 WHERE ts.company_id = 'b0700000-0000-4000-a000-000000000002'
   AND co.id = ts.company_id AND co.is_demo = true
   AND j.id = ts.job_id
   AND j.company_id = ts.company_id
   AND j.excluido_em IS NOT NULL
   AND j.titulo ILIKE '%Xilofone%'
   AND ts.origem = 'sistema'
   AND ts.excluido_em IS NULL;
