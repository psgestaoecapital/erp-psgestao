-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 223 (HB5)
-- Suprimentos: medicao/nota do subempreiteiro, medicao inicial de contratos em andamento e troca de
-- modo de aprovacao. 3 requisitos essenciais sem cobertura. Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  obra_subempreiteiro_contrato (id, obra_id, fornecedor_id, numero, objeto, valor_total, retencao_pct,
--    data_inicio, data_fim_prevista, status, ...) e obra_subempreiteiro_medicao (contrato_id, numero,
--    competencia, data_medicao, valor_bruto, retencao_pct, inss_pct, iss_pct, status, ...).
--  Regularizacao da obra (src/app/dashboard/projetos/obras/[id]/regularizacao, tela 314) controla os
--    documentos LEGAIS DA OBRA (alvara, licencas, CNO, ART, RRT, habite-se) com validade e alerta de
--    vencimento (fn_obra_licenca_listar/_salvar/_excluir) — nao os documentos do EMPREITEIRO.
--  agency_etapa_medicao_config (company_id, cliente_id, etapa_tipo, medir): define apenas SE mede por
--    tipo de etapa, por cliente — nao um modo de aprovacao versionado.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('3f52b262-eb1a-4b4e-bd36-4dea9ff2068b', 'ausente',
   'Existe o controle de documentos LEGAIS DA OBRA com validade e alerta de vencimento (tela de regularizacao 314). FALTA o cadastro de documentos do EMPREITEIRO (certidoes, seguro, ASO/NR pela PS EHS) e o BLOQUEIO da nota/medicao do subempreiteiro por documento vencido com aviso de quem regulariza: obra_subempreiteiro_medicao nao referencia validade de documento e nao ha integracao com EHS.'),
  ('80f0f8eb-ecf0-424f-b348-f2a728c550b1', 'ausente',
   'obra_subempreiteiro_contrato guarda valor_total, data_inicio e data_fim_prevista, e a medicao comeca no numero 1. FALTA a MEDICAO INICIAL de contrato ja em andamento: nao ha campo nem fluxo para registrar o que ja foi medido/pago antes do sistema (saldo de implantacao no meio da obra), necessario para virar a operacao com contratos vivos.'),
  ('cea55fbe-01ea-486f-a190-7e0a00cfc4b3', 'ausente',
   'agency_etapa_medicao_config define apenas SE mede por tipo de etapa (etapa_tipo, medir) por cliente. FALTA o MODO DE APROVACAO de medicao versionado com a regra de que trocar o modo vale so para as proximas medicoes, sem reverter ao inicio as que estao em andamento.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
