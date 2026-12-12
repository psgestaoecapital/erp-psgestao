-- Dev 1 (desenvolvedor_4_g) PAUSADO por decisão do CEO (repetida em 11/12/2026, 18:29: "o dev 1 era para estar vazio").
-- erp_agente_papel.pausado é a fonte da verdade da lista de trabalho: com pausado=false, os distribuidores
-- automáticos (auditoria diária, GAPS do auditor) seguiam mandando tarefa para ele (35 na caixa em 11/12). As 35 foram
-- repassadas aos Codes ativos e arquivadas pelo Eng. Chefe; esta migration trava a fonte para não voltar a encher.
-- Só dado de configuração interna (não é dado de cliente). Idempotente.
UPDATE public.erp_agente_papel
   SET pausado = true,
       observacao = 'PAUSADO (CEO 11/12/2026). ' || COALESCE(observacao, ''),
       atualizado_em = now()
 WHERE agente = 'desenvolvedor_4_g' AND pausado IS DISTINCT FROM true;
