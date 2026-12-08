-- P&M · req 3b85b6cb (b) · SÓ-DEMO — prova na DEMO P&M do follow-up e da assinatura de contrato
--
-- A parte (a) já entregou o registro automático do follow-up; a parte (b) pede a PROVA na DEMO, porque
-- hoje agency_proposta_lembrete e erp_contrato_assinatura_envio estão zeradas na DEMO P&M e as telas ficam vazias.
-- Semeia, de forma IDEMPOTENTE e guardada por empresa DEMO (companies.is_demo = true):
--   1) 1 follow-up na proposta enviada sem aceite PROP-DEMO-003 (b0700003-...0003), canal='automatico';
--   2) 1 envio de assinatura 'aguardando' no contrato DEMO CTR-2026-0001 (a2be864f-..., em erp_contratos),
--      para o selo "assinatura aguardando".
-- Sem DDL de estrutura, sem tocar dado de cliente real (toda escrita exige is_demo). SÓ-DEMO (label so-demo).

-- 1) Follow-up da proposta PROP-DEMO-003 (enviada, sem aceite) ------------------------------------------------
INSERT INTO public.agency_proposta_lembrete (id, company_id, proposta_id, canal, observacao, criado_por)
SELECT 'd0700003-0000-4000-a000-00000000f003'::uuid,
       'b0700000-0000-4000-a000-000000000002'::uuid,
       'b0700003-0000-4000-a000-000000000003'::uuid,
       'automatico',
       'Follow-up automático: proposta enviada sem resposta do cliente há 5 dias ou mais.',
       NULL
WHERE EXISTS (
        SELECT 1 FROM public.companies c
         WHERE c.id = 'b0700000-0000-4000-a000-000000000002'::uuid AND c.is_demo = true
      )
  AND EXISTS (
        SELECT 1 FROM public.agency_propostas p
         WHERE p.id = 'b0700003-0000-4000-a000-000000000003'::uuid
           AND p.company_id = 'b0700000-0000-4000-a000-000000000002'::uuid
      )
  AND NOT EXISTS (
        SELECT 1 FROM public.agency_proposta_lembrete l
         WHERE l.id = 'd0700003-0000-4000-a000-00000000f003'::uuid
      );

-- 2) Envio de assinatura "aguardando" num contrato DEMO -------------------------------------------------------
--    FK contrato_id -> erp_contratos(id): usamos o contrato DEMO CTR-2026-0001 (a2be864f-...), que existe
--    em erp_contratos; documento_hash respeita o CHECK ^[0-9a-f]{64}$ (sha256 hex determinístico do rótulo DEMO).
INSERT INTO public.erp_contrato_assinatura_envio
  (id, company_id, contrato_id, versao, documento_hash, status, codigo_verificacao, provedor, expira_em, criado_por)
SELECT 'd0700003-0000-4000-a000-00000000a001'::uuid,
       'b0700000-0000-4000-a000-000000000002'::uuid,
       'a2be864f-a531-41da-be40-a0d166e1caed'::uuid,
       1,
       'bd2b259f8e04b1ab742f2eea80b4f5215aeae4d5905d602f28130278dcc93879',
       'aguardando',
       'DEMO-ASSIN-001',
       'interno',
       (now() + interval '7 days'),
       NULL
WHERE EXISTS (
        SELECT 1 FROM public.companies c
         WHERE c.id = 'b0700000-0000-4000-a000-000000000002'::uuid AND c.is_demo = true
      )
  AND EXISTS (
        SELECT 1 FROM public.erp_contratos ct
         WHERE ct.id = 'a2be864f-a531-41da-be40-a0d166e1caed'::uuid
           AND ct.company_id = 'b0700000-0000-4000-a000-000000000002'::uuid
      )
  AND NOT EXISTS (
        SELECT 1 FROM public.erp_contrato_assinatura_envio e
         WHERE e.id = 'd0700003-0000-4000-a000-00000000a001'::uuid
      )
  AND NOT EXISTS (
        SELECT 1 FROM public.erp_contrato_assinatura_envio e
         WHERE e.contrato_id = 'a2be864f-a531-41da-be40-a0d166e1caed'::uuid AND e.versao = 1
      );
