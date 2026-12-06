-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 146
-- "HB2.V · Visualizar a obra" (ref. mercado; imagem ilustrativa por IA, sem rota dedicada na main).
-- Placar sem cobertura para os 9 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026), provada no banco e no codigo:
--  Base de reaproveitamento (Odonto): a previa de imagem ilustrativa por IA JA EXISTE em outro vertical —
--    src/app/api/odonto/smile-gerar/route.ts + src/app/api/odonto/smile-analise/route.ts e o componente
--    src/components/odonto/SmilePreview.tsx (geracao por IA com marca d'agua e privacidade). E a peca que
--    o requisito manda REAPROVEITAR, porem ainda NAO foi ligada a obra/proposta do Hub.
--  Catalogo do Hub: projetos_catalogo/_servicos/_insumos NAO tem atributos de aparencia (cor RAL/NCS/HEX,
--    textura, foto de amostra) — 0 colunas desse tipo no banco; a IA nao tem de onde ler a aparencia dos itens.
--  Recurso de "Visualizar a obra": NAO existe no Hub — sem rota/tela em src/app/dashboard/projetos, sem
--    API de geracao de imagem de ambiente e sem tabela de imagem/render/versoes de obra no banco (so
--    existem erp_obra_planta_ambiente e pe_ambiente, que nao sao geracao de imagem por IA).
--
-- Conclusao: 1 parcial (peca do Odonto disponivel para reaproveitar) + 8 ausente (feature de visualizacao
--  da obra por IA ainda nao construida no Hub).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAL =====
  ('a88230b6-203c-421b-9c01-0e70a625ab25', 'parcial',
   'A peca a REAPROVEITAR existe no Odonto: src/app/api/odonto/smile-gerar/route.ts + src/components/odonto/SmilePreview.tsx (previa de imagem por IA com marca d''agua). FALTA liga-la a obra/proposta do Hub (geracao da imagem ilustrativa da obra), que ainda nao existe.'),
  -- ===== AUSENTES =====
  ('b6083e48-018d-4b64-9402-ae00a3f5c710', 'ausente',
   'Nao ha atributos de aparencia (cor RAL/NCS/HEX, textura, foto de amostra) nos itens do catalogo: 0 colunas desse tipo em projetos_catalogo/projetos_servicos/projetos_insumos. A IA nao tem de onde ler a aparencia.'),
  ('4d57044a-1c9b-4fd4-b72e-5c71c6c9dd21', 'ausente',
   'Nao ha origem da imagem na visita tecnica (celular) ou na proposta com deteccao do tipo de espaco: nao existe recurso de visualizacao da obra no Hub que receba foto do ambiente ou planta.'),
  ('7cdae821-09e8-49fa-b3ab-906eaa48f762', 'ausente',
   'Nao ha modo padrao "so acabamentos" (mantem estrutura/janelas/portas/moveis, card "muda X / mantem resto"): sem recurso de geracao de imagem de obra no Hub.'),
  ('8cb60daf-242f-41dd-be4f-dc5253a80fb5', 'ausente',
   'Nao ha resultado com antes/depois deslizante, faixa de versoes com volta a ultima boa, ajuste de area e variacoes: sem tela de visualizacao da obra no Hub.'),
  ('060d4cce-540f-4d2d-b064-f6b9921bda48', 'ausente',
   'Nao ha imagem gerada da obra para proteger (LGPD): o recurso de visualizacao da obra nao existe no Hub, portanto nao ha imagem de cliente ligada a obra/proposta a guardar pelo prazo do contrato.'),
  ('b5215aa7-c779-45a3-8840-1549540a872f', 'ausente',
   'Nao ha custo por imagem a vista, contador de uso e teto mensal por empresa, nem a regra "falha nao cobra": sem geracao de imagem de obra no Hub.'),
  ('c5992f02-bc05-4195-af10-f1fe04402c23', 'ausente',
   'Nao ha aviso fixo "imagem ilustrativa - medidas e tons reais conforme projeto e amostra" na imagem e na proposta: sem imagem de obra gerada no Hub.'),
  ('2029a961-35c9-470c-a940-59c134e3270e', 'ausente',
   'Nao ha pilotos (piso/rodape e forro/parede/pintura) para validar a qualidade com casos reais: o recurso de visualizacao da obra ainda nao foi construido.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
