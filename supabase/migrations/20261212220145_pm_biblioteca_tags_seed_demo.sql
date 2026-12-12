-- P&M · tela 133 Biblioteca · req 34215aaf · SÓ-DEMO: marcar as peças finais da DEMO para a marcação
-- aparecer populada na tela (auditoria apontou "0 de 2 peças da DEMO com tags"). Complementa a #8528,
-- que exibe as marcações e deixa buscar por elas. Aqui só se ESCREVE em dado da empresa DEMO P&M
-- (b0700000-0000-4000-a000-000000000002), e só quando companies.is_demo — nunca toca cliente real.
-- Idempotente: só preenche peça sem marcação (tags NULL ou vazio); re-rodar não sobrescreve.
-- agency_job_peca_final NÃO tem gatilho (conferido no banco), então o UPDATE do db push é seguro (lição #8246).

UPDATE public.agency_job_peca_final pf
   SET tags = ARRAY['cafe','bom dia','feed']
 WHERE pf.company_id = 'b0700000-0000-4000-a000-000000000002'::uuid
   AND EXISTS (SELECT 1 FROM public.companies co WHERE co.id = pf.company_id AND co.is_demo = true)
   AND (pf.tags IS NULL OR cardinality(pf.tags) = 0)
   AND lower(COALESCE(pf.titulo,'')) LIKE '%café%';
