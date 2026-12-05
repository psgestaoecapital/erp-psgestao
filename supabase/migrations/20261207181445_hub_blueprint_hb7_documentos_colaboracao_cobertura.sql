-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — cluster HB7 Documentos/Colaboracao
-- Telas Ref. mercado 195, 196, 197, 198, 199, 200, 201, 202 (1 requisito essencial cada, nunca auditado).
-- Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo
-- CODIGO/BANCO VIVOS (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  erp_obra_arquivos (obra_id, tipo, nome_arquivo, storage_path, mime_type, tamanho_bytes, hash_sha256):
--    armazena arquivos da obra, SEM coluna de versao, pasta ou aviso de alteracao.
--  erp_contratos_arquivos / erp_cliente_arquivos / erp_catalogo_arquivos: repositorios por area, sem
--    repositorio unico da empresa com versoes.
--  erp_chat_mensagem (canal_id, company_id, user_id, texto, is_ia): comunicador PS por CANAL, sem
--    ancoragem por item (nao ha entity_type/entity_id ligando a RFI ou medicao).
--  NAO existe modulo de RFI, de pranchas/drawings (revisoes, comparacao, marcacoes), de correspondencia
--    formal com aprovacao, de e-mail da obra com endereco proprio, nem visualizador BIM no navegador.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- 195 HB7 Company Documents
  ('4213112a-2956-4dd9-b35b-7b19564e25db', 'parcial',
   'Existem repositorios de arquivos por area (erp_contratos_arquivos, erp_cliente_arquivos, erp_catalogo_arquivos). FALTA o repositorio UNICO da empresa com pastas, VERSOES e aviso de alteracao: nenhuma dessas tabelas versiona nem notifica mudanca.'),
  -- 196 HB7 Conversations
  ('f5e1622c-b43d-4e27-b451-8ddc0d1638ca', 'parcial',
   'O comunicador PS existe em erp_chat_mensagem (canal_id, texto, is_ia). FALTA a conversa ANCORADA POR ITEM (na RFI, na medicao): erp_chat_mensagem so tem canal, sem entity_type/entity_id ligando a mensagem ao registro de origem.'),
  -- 197 HB7 Coordination Issues
  ('9da1febb-4135-45c9-8072-7ef23c1e4223', 'ausente',
   'NAO ha modelo BIM nem registro de problemas de compatibilizacao, e nao ha fluxo que transforme um problema em RFI: nao existe tabela de RFI nem de issues de coordenacao.'),
  -- 198 HB7 Correspondence
  ('3a492b68-141f-491b-95f7-df66f26d5d27', 'ausente',
   'NAO existe correspondencia formal da obra (notificacoes, pedidos de prazo) com fluxo de aprovacao: nenhuma tabela/rotina de correspondencia; o que existe e o chat livre (erp_chat_mensagem).'),
  -- 199 HB7 Documents (Project)
  ('d3211f8c-fd47-4bb9-8b20-54ebba379ad8', 'parcial',
   'erp_obra_arquivos guarda os arquivos da obra com hash_sha256 e tipo. FALTA o GED completo: VERSOES do mesmo documento, PASTAS e AVISO de alteracao — a tabela nao tem coluna de versao nem de pasta.'),
  -- 200 HB7 Drawings
  ('713b3217-a7f8-47c3-b3ba-6f29bed16297', 'ausente',
   'Ha apenas o armazenamento generico de arquivos da obra (erp_obra_arquivos). FALTA todo o modulo de PRANCHAS: revisoes, leitura automatica de numero/titulo, comparacao de revisoes, marcacoes e links entre folhas.'),
  -- 201 HB7 Emails
  ('9de000e6-2f00-47e0-86d4-0e8b1af12c0c', 'ausente',
   'NAO existe e-mail da obra com endereco proprio que registre a comunicacao: nao ha caixa de e-mail por obra nem captura de mensagens para o historico.'),
  -- 202 HB7 Models
  ('4b8d7a0c-6036-4221-9409-35467a2b6087', 'ausente',
   'NAO existe visualizador BIM no navegador: nenhuma rota, biblioteca de modelo 3D/IFC nem armazenamento de modelo para visualizacao sem plugin desktop.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
