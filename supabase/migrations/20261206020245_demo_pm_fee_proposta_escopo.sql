-- SÓ-DEMO · P&M · Z1 · req e65d58a6 (tela 113)
-- Liga 1 fee da DEMO P&M a uma proposta com escopo, para o briefing nascer
-- pré-preenchido (objetivo/descrição herdados) ao abrir por ?fee=.
-- Aditiva e idempotente. TODA escrita guardada por company_id = DEMO P&M
-- (b0700000-0000-4000-a000-000000000002). Não cria linha nem toca status
-- (evita o gatilho trg_erp_contrato_fee_pm): só preenche texto e liga ponteiros.
--
-- RD-38 (contagem, antes/depois):
--   fees_demo = 6 (inalterado); nenhuma linha criada ou removida.
--   antes: fee 09e20559.proposta_id = NULL; PROP-DEMO-001.contrato_id = NULL;
--          DEMO-PM-FEE-01 objeto/escopo/condicoes = NULL
--   depois: fee 09e20559 -> PROP-DEMO-001 -> DEMO-PM-FEE-01 (ativo, com escopo)
--   prova (mesma junção da fn_pm_briefing_disponiveis):
--     SELECT ac.id, p.numero, c.objeto
--     FROM agency_contratos ac
--     JOIN agency_propostas p ON p.id=ac.proposta_id AND p.deleted_at IS NULL AND p.contrato_id IS NOT NULL
--     JOIN erp_contratos c ON c.id=p.contrato_id AND c.excluido_em IS NULL AND lower(c.status)='ativo'
--     WHERE ac.id='09e20559-f938-4c13-82af-52dd034c8171';
--     -> 1 linha, objeto='Gestão de redes sociais — plano mensal'

-- 1) Escopo no contrato ativo DEMO-PM-FEE-01 (texto; COALESCE = não sobrescreve).
UPDATE public.erp_contratos SET
  objeto = COALESCE(objeto, 'Gestão de redes sociais — plano mensal'),
  escopo = COALESCE(escopo, 'Planejamento mensal, 12 posts no feed, 20 stories, 1 reels e relatório de desempenho.'),
  condicoes_especificas = COALESCE(condicoes_especificas, 'Aprovação do cliente em até 48h; 2 rodadas de ajuste por peça; mídia paga por fora do fee.')
WHERE id = '41347de4-3315-4e3c-86c0-04b6d161c2f0'
  AND company_id = 'b0700000-0000-4000-a000-000000000002';

-- 2) Liga a proposta aprovada PROP-DEMO-001 ao contrato acima.
UPDATE public.agency_propostas SET contrato_id = '41347de4-3315-4e3c-86c0-04b6d161c2f0'
WHERE id = '139d3ee8-bef8-473d-b512-76801a936f67'
  AND company_id = 'b0700000-0000-4000-a000-000000000002'
  AND contrato_id IS NULL;

-- 3) Liga o fee (agency_contratos) do mesmo cliente à proposta.
UPDATE public.agency_contratos SET proposta_id = '139d3ee8-bef8-473d-b512-76801a936f67'
WHERE id = '09e20559-f938-4c13-82af-52dd034c8171'
  AND company_id = 'b0700000-0000-4000-a000-000000000002'
  AND proposta_id IS NULL;
