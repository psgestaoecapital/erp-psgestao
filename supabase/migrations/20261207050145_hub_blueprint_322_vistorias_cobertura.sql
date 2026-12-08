-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 322
-- "Vistorias, qualidade e decisoes tecnicas" (modelo real dos socios; sem rota dedicada na main).
-- Placar sem cobertura para 6 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Diario de obra (RDO): projetos_obra_rdo (colunas atividades, ocorrencias, fotos[], por obra/OS/data) e
--    src/app/dashboard/projetos/obras/[id]/rdo/page.tsx registram ocorrencias em TEXTO LIVRE com fotos por
--    dia e OS. Cobre em parte o registro de nao conformidade (relato + foto), mas sem estrutura de NC.
--  Revisoes da obra: projetos_obra_revisao (sequencial, origem, motivo, status, valor_anterior/novo,
--    solicitado_por/_em, aprovado_por/_em, observacoes) + fn_obra_revisao_solicitar/aprovar/recusar e
--    src/app/dashboard/projetos/obras/[id]/revisoes/page.tsx registram decisoes de ESCOPO/VALOR com
--    responsavel, data, motivo/justificativa, status e aprovacao. Cobre em parte o historico de decisoes
--    tecnicas, mas sem anexo de documentos e sem ser um registro proprio de decisao tecnica.
--
--  LACUNAS (ausente): nao ha modelos de checklist da organizacao/obra (fundacao, estrutura, imper-
--    meabilizacao, eletrica, hidrossanitario, revestimento, acabamento, vistoria final); nao ha ficha de
--    vistoria no modelo real dos socios (modelo pendente de envio em 20/11); nao ha bloco opcional de
--    qualidade por MODO (Construtora/Prestadora/Escritorio/Pessoa fisica); nao ha formularios/checklists de
--    campo configuraveis pela empresa (campos, foto e assinatura obrigatorias) usados em vistoria, entrega e
--    recebimento. Confirmado por grep em src/app/dashboard/projetos (sem vistoria/checklist/conformidade) e
--    por nenhuma tabela projetos_* de vistoria/checklist/nao-conformidade no banco.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS =====
  ('67f7518e-8884-417b-8d9e-2e88d0be2610', 'parcial',
   'O diario de obra (projetos_obra_rdo; src/app/dashboard/projetos/obras/[id]/rdo/page.tsx) registra OCORRENCIAS em texto livre com FOTOS por dia e OS. FALTA a estrutura de nao conformidade: etapa e ambiente, responsavel e prazo, reinspecao e historico dedicado da NC.'),
  ('167741ad-1277-44aa-a100-8a2d92609e1a', 'parcial',
   'As REVISOES da obra (projetos_obra_revisao: motivo, status, valor_anterior/novo, solicitado_por/_em, aprovado_por/_em, observacoes; fn_obra_revisao_solicitar/aprovar/recusar; src/app/dashboard/projetos/obras/[id]/revisoes/page.tsx) registram decisoes de escopo/valor com responsavel, data, justificativa, status e aprovacao. FALTA anexar documentos e um registro proprio de DECISAO TECNICA (nao so revisao de escopo/valor).'),
  -- ===== AUSENTE =====
  ('a253ba9d-0f5f-468e-b169-4fd8fd0613c8', 'ausente',
   'Nao ha modelos de checklist da organizacao/obra (fundacao, estrutura, impermeabilizacao, eletrica, hidrossanitario, revestimento, acabamento, vistoria final): sem tela em src/app/dashboard/projetos e sem tabela projetos_* de checklist no banco.'),
  ('b8caef0b-6dee-4dcc-88fb-ecc101e6c17c', 'ausente',
   'Nao ha ficha de vistoria no modelo real dos socios (modelo pendente de envio em 20/11): sem tela de vistoria no Hub.'),
  ('47204ee7-afd2-4e5a-a69b-e794b914fa70', 'ausente',
   'Nao ha bloco opcional de qualidade por MODO (Construtora/Prestadora/Escritorio/Pessoa fisica com checklist leve): o Hub nao tem modulo de qualidade/checklist com variacao por modo.'),
  ('8714f9ab-a6cd-45ff-9260-02d8af5f041c', 'ausente',
   'Nao ha formularios/checklists de campo configuraveis pela empresa (modelo proprio, campos, foto e assinatura obrigatorias) usados em vistoria, entrega e recebimento: sem recurso de formulario configuravel no Hub.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
