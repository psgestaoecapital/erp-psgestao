-- P&M · tela 12/135 Apontamento de horas · LIMPEZA SÓ-DEMO (auditoria diária do Eng. Chefe 10/12).
-- O teste de aceitação "copiar de um job pronto" (e2e/jornadas/aceitacao/pm-copiar-job.spec.ts) cria jobs
-- "Carrossel — Dia das Crianças Xilofone <hash>" na Agência (P&M) - DEMO. O gatilho espelha as horas das tarefas
-- concluídas em agency_timesheet (origem 'sistema'); ao mandar os jobs para a lixeira o teste NÃO limpava esses
-- lançamentos, que sobreviviam e poluíam "Horas por job" e o cartão Lançamentos (325 lançamentos de teste).
-- O spec passou a limpar o timesheet junto (mesma PR); esta migration zera o que já ficou para trás.
--
-- SÓ-DEMO: toda escrita é guardada por companies.is_demo = true E pelo id da Agência (P&M) - DEMO
-- (b0700000-0000-4000-a000-000000000002). Soft-delete (excluido_em), idempotente (só onde ainda está vivo),
-- e só em lançamentos 'sistema' cujo job de origem já está na lixeira e leva a marca do teste ('Xilofone').
-- NÃO toca dado real, não apaga linha, não mexe em estrutura.

-- Prova RD-38 (antes): 325 lançamentos 'sistema' vivos sob jobs de teste já excluídos nesta DEMO.
UPDATE public.agency_timesheet ts
   SET excluido_em = now(),
       excluido_por = NULL
  FROM public.companies co, public.agency_jobs j
 WHERE ts.company_id = 'b0700000-0000-4000-a000-000000000002'
   AND co.id = ts.company_id AND co.is_demo = true
   AND j.id = ts.job_id
   AND j.company_id = ts.company_id
   AND j.excluido_em IS NOT NULL            -- job de origem já está na lixeira
   AND j.titulo ILIKE '%Xilofone%'          -- marca do teste de "copiar de um job pronto"
   AND ts.origem = 'sistema'                -- lançamento espelhado pelo gatilho (não é apontamento de pessoa real)
   AND ts.excluido_em IS NULL;              -- idempotente
