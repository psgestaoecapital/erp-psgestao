-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — cluster HB7 (parte 2) Entrega/RFI/Docs
-- Telas Ref. mercado 204 (Project Archive), 205 (Project Map), 206 (Punch List), 207 (RFIs),
-- 208 (Specifications), 209 (Submittals), 210 (Transmittals), 1 requisito essencial cada, nunca auditado.
-- Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo
-- CODIGO/BANCO VIVOS (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  erp_obra_planta + erp_obra_planta_ambiente: planta da obra com ambientes (sem pino/marcacao de itens).
--  erp_obra_termo_entrega: termo de entrega da obra (nao e pacote ZIP de arquivos).
--  ehs_inspecao_item/_modelo, insp_vistoria: inspecao/vistoria (EHS), nao punch list de entrega.
--  NAO existe tabela/rotina de RFI, de caderno de especificacoes, de submittal (aprovacao de documento
--    tecnico), nem de transmittal (carta de transmissao).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- 204 HB7 Project Archive
  ('4bbe8abb-750f-4768-8fe2-4486bd5a4509', 'ausente',
   'Existe o termo de entrega da obra (erp_obra_termo_entrega), mas NAO ha pacote de entrega (ZIP) dos arquivos da obra sem truncar nomes: nenhuma rotina monta e exporta o acervo da obra compactado.'),
  -- 205 HB7 Project Map
  ('f479c448-0b8b-4a05-84b4-7c71837392b1', 'parcial',
   'Ha a planta da obra com ambientes (erp_obra_planta, erp_obra_planta_ambiente). FALTA o PINO/marcacao de itens (pendencias, fotos, RFI) na planta/mapa da obra: a planta nao ancora itens por coordenada.'),
  -- 206 HB7 Punch List
  ('a248d76c-db35-4db7-84cf-b257582bf559', 'ausente',
   'Ha inspecao/vistoria (ehs_inspecao_item/_modelo, insp_vistoria) voltada a EHS. FALTA a PUNCH LIST de entrega: pendencias com pino na planta, responsavel, prazo e aprovacao final.'),
  -- 207 HB7 RFIs
  ('cede983f-c672-45ab-81c0-ec259c3d2bfa', 'ausente',
   'NAO existe RFI: nenhuma tabela/rotina de pedido de informacao com prazo, "bola com quem", resposta oficial, impacto em custo/prazo e conversao em mudanca.'),
  -- 208 HB7 Specifications
  ('585f9161-bb87-4e83-8ba2-91cf6c56e7ae', 'ausente',
   'NAO existe caderno de especificacoes por secao: "especificacao" aparece apenas como campo de item (insumos/orcamento), sem modulo de caderno para obras maiores.'),
  -- 209 HB7 Submittals
  ('dcc55128-ce6a-438d-912e-54002cbd53ba', 'ausente',
   'NAO existe fluxo de SUBMITTAL (aprovacao de documentos tecnicos), nem geracao por IA a partir das especificacoes: nenhuma tabela/rotina de submittal.'),
  -- 210 HB7 Transmittals
  ('05c15c5d-7bf8-4a23-9145-b5f9ebbb3c55', 'ausente',
   'NAO existe carta de transmissao de documentos (transmittal): nenhuma rotina registra o envio formal de documentos com protocolo.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
