-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 325 "Financeiro da obra e tributos".
-- O placar estava SEM NENHUMA cobertura (12 requisitos essenciais com status NULL). Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar
-- requisito e sem tocar em dado de cliente. Apenas os 12 requisitos ESSENCIAIS (2 parcial + 10 ausente).
-- Financeiro sempre pela GE (RD-35): a avaliacao olha o motor fiscal compartilhado da GE.
--
-- Evidencia lida ao vivo (12/2026):
--  Reforma tributaria (IBS/CBS) na GE: fn_ge_reforma_simulador, fn_fiscal_reforma_painel/_salvar,
--    fn_reforma_parametro_ano(_detalhe) (transicao por ano), fn_reforma_correlacao_servico.
--  Rateio da obra: projetos_obra_rateio (obra_id, competencia, descricao, valor).
--  Documentos legais da obra (tela 314): fn_obra_licenca_listar/_salvar/_excluir — o CNO existe aqui
--    como DOCUMENTO com validade/alerta, NAO como simulador de INSS.
--  NAO existe: simulador de INSS da obra por CNO; simulador de ISS por municipio/servico; historico de
--    simulacoes INSS/ISS; painel consolidado de pendencias tributarias; memoria de calculo com base
--    normativa/vigencia; nenhuma rota /dashboard/projetos de tributos da obra.
--  Observacao: o bloco de tributos e NUCLEO FISCAL e exige OK do CEO para IMPLEMENTAR; esta migration
--  apenas registra a cobertura (status), nao altera nada do motor fiscal.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS =====
  ('02ff1852-450b-4025-ad90-61df40352f34', 'parcial',
   'Motor de reforma tributaria (IBS/CBS) existe na GE: fn_ge_reforma_simulador, fn_fiscal_reforma_painel/_salvar, fn_reforma_parametro_ano(_detalhe) com transicao por ano e fn_reforma_correlacao_servico. FALTA aplicar na OBRA (IBS/CBS no orcamento, na compra e na medicao, com credito e regime da construcao civil 2026-2033) — hoje o simulador e geral da GE, nao ligado a obra.'),
  ('e7cc2c17-b2cc-4f98-ae10-fcd344dd0b2e', 'parcial',
   'projetos_obra_rateio grava rateio por obra (obra_id, competencia, descricao, valor). FALTAM: aportes do cliente; adiantamentos, reembolsos e prestacao de contas; taxa de administracao (obra por administracao); separacao despesa da empresa x despesa da obra; e o rateio ENTRE obras com criterio registrado (o rateio atual e por obra, sem criterio de rateio entre obras).'),
  -- ===== AUSENTES (nao ha simulador/motor tributario ligado a obra) =====
  ('0a5908ab-c7cd-4739-9c27-5ecd11dd6120', 'ausente',
   'Historico das simulacoes de INSS e ISS (com parametros e regras usados) e painel consolidado de pendencias tributarias de todas as obras nao existem: nao ha simulador de INSS/ISS da obra que gere esse historico.'),
  ('2f0aee6e-b73a-400d-a4b7-208cd26081ee', 'ausente',
   'Memoria de calculo com premissas, base normativa e vigencia revisada, e alertas de vencimento integrados as notas/financeiro/agenda/dashboard da obra, nao existem para tributos da obra.'),
  ('66e01c57-54d6-41e5-84f0-201fa34488f3', 'ausente',
   'Simulador de INSS da obra por CNO (regras versionadas, memoria de calculo, documentos para afericao e CND, estimado x apurado, sem uso duplicado de documento) nao existe. O CNO so existe como DOCUMENTO legal na tela 314 (fn_obra_licenca_*), nao como simulador.'),
  ('83f56347-f71a-473b-bc82-02dd480ae72f', 'ausente',
   'MODOS do bloco de tributos (opcional, nucleo fiscal) nao implementados: nao ha bloco de tributos da obra por perfil (Construtora/Prestadora/Escritorio/Pessoa fisica).'),
  ('99b4c681-872b-40af-a643-4e8b119366cd', 'ausente',
   'Marcar toda simulacao de imposto como estimativa (que nao substitui a apuracao oficial) nao se aplica: nao ha simulacao tributaria da obra para carregar essa marca.'),
  ('b325f364-0aeb-4c76-8931-5d3ed03d0355', 'ausente',
   'Simulador de ISS por municipio e servico (ISS retido x recolhido, responsavel pelo recolhimento, comprovantes) nao existe.'),
  ('b3f8cb81-4d9c-4f11-9de5-965509204212', 'ausente',
   'Distincao entre estimativa, aproveitamento potencial e valor oficialmente apurado, e a regra de que o cadastro da construtora/escritorio nao define por si o responsavel tributario de cada obra, nao estao implementadas (nao ha modulo tributario da obra).'),
  ('b4e45907-aa56-45a2-b040-e8c8f21f4784', 'ausente',
   'ISS: base de regras municipais parametrizada e versionada, analise das notas de servico, deducoes com validacao, estimativa de pendentes, alertas e relatorios por obra/consolidados nao existem.'),
  ('db892eb5-c8ca-4810-b344-cab4eb8fecde', 'ausente',
   'INSS da obra considerando caracteristicas/areas/tipo de construcao, responsavel e contexto da contratacao, com controle de remuneracoes e contribuicoes, nao existe.'),
  ('eaf02c0e-8ee1-4fe2-ae30-6a1bad393cd0', 'ausente',
   'INSS que identifica creditos/ajustes (com validacao), controla retencoes e recolhimentos, aponta documentos/informacoes faltantes e reatualiza a simulacao apos validar dados novos, nao existe.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
