-- Reauditoria do Blueprint do Hub de Projetos — tela 328
-- "Hub V30 · Arquitetura de modos de uso e navegacao (governadora)".
-- Dos 16 requisitos essenciais, 6 ja tinham cobertura; esta migration grava os 10 RESTANTES em
-- blueprint_tela_cobertura (aditiva e idempotente), reavaliados pelo BANCO/CODIGO VIVO (RD-38),
-- sem alterar requisito, sem tocar status_baseline e sem tocar em dado de cliente (RD-100).
--
-- Leitura ao vivo (12/2026), por tabela/rota/RPC:
--  companies.tipo_empresa so tem 'filial','matriz','servicos' (nao os 4 modos do Hub); nao ha tabela
--   de modo de uso / preset (so import_preset_mapeamento e fn_projetos_aplicar_preset_bdi, que e BDI).
--  Telas da espinha e dos blocos opcionais existem em system_screens (314 propostas, 316/#7751,
--   318/#7734, 319/#7717, 322/#7750, 324/#7743, 325/#7718, 326/#7745).
--  projetos_obra_medicao tem colunas papel e contrato_ref (os dois lados), mas papel = NULL em todas
--   as linhas (esquema pronto, ainda nao operacional); obra_subempreiteiro_contrato/_medicao existem.
--  Multi-tenant por company_id (RLS) em toda a base; cliente convidado por obra via
--   fn_obra_cliente_acesso_conceder/_listar/_revogar + erp_obra_cliente_acesso; portal no ar
--   (/portal/obras, /dashboard/projetos/obras/[id]/portal-cliente).
--  blueprint_tela_requisito / blueprint_tela_cobertura em uso (regra de entrega CEO 21/11).
--  Documento vigente: erp_documento_vertical hub V32 (registra a decisao dos 4 modos, 20/11).
--
-- Resultado (dos 10 restantes): 0 atendido, 7 parcial, 3 ausente.
-- Placar: atendido = capacidade claramente implementada; parcial = existe mas incompleta; ausente = nao ha.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAL (7) =====
  ('0a0287d3-1b94-4212-a2ba-fd900aca8896', 'parcial',
   'Espinha obrigatoria (314 Obra central, 315 Orcamento EAP, 317 Cronograma, 321 Diario, 318 Fisico-financeiro, 319 Compra/nota com etapa): as telas da espinha existem em system_screens e varias ja foram reauditadas/entregues (318 #7734, 319 #7717). FALTA: nao ha o conceito de "modo de uso" que garanta que TODOS os 4 modos recebam a espinha — as telas existem soltas, nao gated por preset.'),
  ('22fbf557-5222-4111-810f-7af646b0c660', 'parcial',
   'Blocos opcionais com progressive disclosure (316 Viabilidade, 324 Honorarios, 322 Qualidade, 325 Tributos, 326 Portal; liga/desliga pelo preset, nunca somem do codigo): todas as telas opcionais existem (316 #7751, 324 #7743, 322 #7750, 325 #7718, 326 #7745). FALTA: nao ha mecanismo de ligar/desligar bloco por preset nem progressive disclosure por modo — os blocos ficam sempre presentes, sem o "comeca enxuto e cresce".'),
  ('38eab32a-7b27-4f37-9c6a-d22ed3087ac9', 'parcial',
   'Regra central do escopo (vinculo org/obra; dados separados; cliente ve so suas obras liberadas): a separacao multi-tenant por company_id (RLS) existe em toda a base e o cliente convidado ve apenas as obras liberadas via erp_obra_cliente_acesso + portal. FALTA: a "visao consolidada por organizacao com multi-obra" e a liberacao seletiva org<->obra<->cliente ainda nao estao reunidas num mecanismo governador unico — hoje sao pecas separadas (RLS + acesso por obra).'),
  ('6cd039af-1fad-4e77-ba50-7416f0a5a3d7', 'parcial',
   'Papel por obra na Medicao (320: lado contratante OU contratado conforme a obra seja propria ou de quem me contratou; resolve prestadora sem tela nova): o esquema esta pronto — projetos_obra_medicao tem as colunas papel e contrato_ref e ha obra_subempreiteiro_contrato/_medicao (os dois lados). FALTA: papel = NULL em todas as linhas de projetos_obra_medicao (ainda nao populado/wired); a mesma tela ainda nao alterna o lado pela relacao com a obra em producao.'),
  ('765af063-84a3-47c5-a224-0565282306d9', 'parcial',
   'Origem dos modos (escopo original 3 modalidades + prestadora da reuniao 20/11 = 4): a decisao esta registrada no documento mestre vivo do Hub (erp_documento_vertical vertical hub, vigente V32, que incorpora a releitura de 20-21/11). FALTA: os 4 modos ainda nao estao materializados como objeto de configuracao no sistema — e historico/decisao, nao capacidade implementada.'),
  ('7e3a468f-a466-494a-8029-622a339e6488', 'parcial',
   'Regra de entrega (CEO 21/11: toda PR do Hub cita a tela do blueprint e quem publica marca a linha atendido/parcial com evidencia): a infraestrutura existe e esta em uso — blueprint_tela_requisito e blueprint_tela_cobertura sao gravados por reauditoria com rota/PR/funcao como evidencia. FALTA: a marcacao "por quem publica" nao e automatica nem garantida pela esteira; ela depende de reauditoria manual (como esta PR), nao de um gate no merge.'),
  ('9a822d0e-f431-4516-9e38-5cd5bbfe9ccc', 'parcial',
   'Perfil CLIENTE CONVIDADO pelo Portal (326: login, obras autorizadas, acompanhamento, documentos, aprovacoes e chamados): o portal esta no ar (/portal/obras, /portal/obras/[id], /dashboard/projetos/obras/[id]/portal-cliente) e o acesso por obra e concedido/revogado por fn_obra_cliente_acesso_conceder/_revogar (+ erp_obra_cliente_acesso). FALTA: aprovacoes e chamados pelo portal do convidado ainda nao estao comprovadamente completos — login/obras/documentos cobertos, o restante parcial.'),
  -- ===== AUSENTE (3) =====
  ('3b268bb4-b86d-4643-8ac5-6a91a3749128', 'ausente',
   'Preset Pessoa fisica (minha obra + orcamento/cronograma simples + diario + checklist leve + documentos + financeiro basico; sem organizacao/multi-obra/honorarios/incorporacao): NAO existe objeto de preset/modo de uso no banco. companies.tipo_empresa so tem filial/matriz/servicos e nao ha tabela de modo. O preset Pessoa fisica nao esta implementado.'),
  ('408763d9-d5c3-42a5-97ad-2458e9f674fd', 'ausente',
   'Preset Construtora (superset: toda a espinha + medicao lado-contratante + qualidade completa + tributos + portal; incorporacao se incorpora): NAO existe objeto de preset/modo de uso no banco (so o preset de BDI em fn_projetos_aplicar_preset_bdi, que e outra coisa). O preset Construtora nao esta implementado.'),
  ('4897d839-47de-4183-b361-338b01dfce30', 'ausente',
   'Preset Escritorio (obras que projeta/gerencia + honorarios core + projetos/pranchas + cronograma + fiscalizacao/qualidade + medicao lado-fiscal + documentos + portal; oculta incorporacao e compra de material): NAO existe objeto de preset/modo de uso no banco. O preset Escritorio, com seus blocos ligados/ocultos, nao esta implementado.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
