-- Reauditoria do Blueprint do Hub de Projetos — tela 332
-- "Hub V30 · Sequência dos sócios e pontos a validar" (relatório/meta: 11 requisitos essenciais).
-- O placar estava SEM NENHUMA cobertura (0 linhas em blueprint_tela_cobertura; status_baseline
-- 'ausente' nos 11). Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente),
-- reavaliada pelo BANCO/CODIGO VIVO (RD-38), sem alterar requisito, sem tocar status_baseline e
-- sem tocar em dado de cliente. Referencia os requisitos apenas pelo id (RD-100).
--
-- Leitura ao vivo (12/2026), por tabela/rota/RPC/documento:
--  system_screens: 52 rotas /dashboard/projetos no ar.
--  projetos_obras: colunas orcamento_id e oportunidade_id existentes (ligacao obra<->proposta).
--  system_screens: /dashboard/projetos/propostas (tela 314) no ar.
--  Views v_obra_resultado e v_obra_resultado_alocado (realizado/resultado por obra); tela 318
--   fisico-financeiro em PR #7734. GE e a fonte unica do financeiro (RD-35).
--  projetos_obra_rdo (diario), projetos_obra_calendario (agenda), erp_obra_arquivos (fotos).
--  rbac_papel: 52 papeis; cliente convidado via fn_obra_cliente_acesso_conceder/_listar/_revogar
--   + erp_obra_cliente_acesso.
--  Nenhuma funcao de calculo tributario no modulo projetos (pg_proc = 0); tela 325 em PR #7718.
--  projetos_mao_obra + erp_mao_obra_custo (custos); tela 324 preco/honorarios/prestadores em PR #7743.
--  erp_documento_vertical (hub): documento vigente = V32 ("V31 + releitura dos benchmarks 21/11 +
--   regra de entrega"), status aprovado. O requisito que cita "V31 vigente" esta superado por V32.
--
-- Resultado: 0 atendido, 10 parcial, 1 ausente.
-- Placar: atendido = capacidade claramente implementada; parcial = existe mas incompleta; ausente = nao ha.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAL (10) =====
  ('5b19d621-dd8d-46bc-9b9b-4c43a8066f74', 'parcial',
   'Ponto a validar 1 (mapear recursos existentes antes de cada onda): a infraestrutura de mapa existe — system_screens tem 52 rotas /dashboard/projetos e feature_catalog guarda status/percentual por modulo (RD-26/RD-35). FALTA: "mapear em system_screens e feature_catalog ANTES de cada onda" e um processo, nao uma capacidade de tela; nao ha evidencia de que o mapa esteja completo e consultado a cada onda.'),
  ('06e16967-6b61-43c8-9a38-723f877e4f52', 'parcial',
   'Ponto a validar 2 (obra central nasce da proposta ganha, tela 314): projetos_obras tem as colunas orcamento_id e oportunidade_id (ligacao obra<->proposta) e /dashboard/projetos/propostas esta no ar. FALTA: a criacao automatica da obra a partir da proposta ganha nao esta consolidada e o preenchimento do orcamento_id nas obras ainda e baixo (ligacao existe no esquema, mas pouco usada).'),
  ('e495700e-30e0-4657-8542-6d315d426373', 'parcial',
   'Ponto a validar 3 (GE como fonte unica; Hub le orcado/comprometido/realizado/a incorrer, telas 318/329): as views v_obra_resultado e v_obra_resultado_alocado consolidam realizado/resultado por obra e a GE e a fonte unica do financeiro (RD-35); tela 318 fisico-financeiro em PR #7734. FALTA: as quatro medidas (orcado, comprometido, realizado, a incorrer) ainda nao estao expostas juntas por obra e a tela 329 esta pendente.'),
  ('9fcf1433-b55b-4fe9-9cbf-1f9bc485d30a', 'parcial',
   'Ponto a validar 4 (GPS, audio, fotos e uso offline no app de campo, telas 327/321): projetos_obra_rdo (diario) e erp_obra_arquivos (fotos) existem. FALTA: captura de GPS, audio e uso offline nao estao implementados — o app de campo offline (tela 327) com consentimento de localizacao (tela 321) ainda nao existe.'),
  ('700cbf18-74f1-496e-becb-51032d835e9c', 'parcial',
   'Ponto a validar 5 (10 papeis do Hub, 4 presets de modo e cliente convidado, telas 313/328): rbac_papel tem 52 papeis e o cliente convidado existe via fn_obra_cliente_acesso_conceder/_listar/_revogar + erp_obra_cliente_acesso. FALTA: os 4 presets de modo de uso (tela 328) nao estao modelados como objeto proprio/selecionavel, e nao ha mapa explicito dos 10 papeis do Hub frente aos 52 papeis gerais.'),
  ('b31a747f-8e7d-45e7-8f35-c268c4d1f8be', 'parcial',
   'Fase 1 (Estrutura e navegacao: menu, cadastro mestre de obras, painel, atalhos): o cadastro mestre existe (projetos_obras) e o menu/painel do Hub estao no ar (52 telas em system_screens); a decisao da fase esta registrada no documento mestre vivo (erp_documento_vertical hub V32). FALTA: itens 10/05/01/03 (harmonizados com as Ondas S e M) ainda em andamento, nao concluidos.'),
  ('f7a30ac3-a01a-450d-8784-ac78b7b8c199', 'parcial',
   'Fase 2 (Operacao em campo: agenda, diario de obra, dashboard por obra): projetos_obra_calendario (agenda), projetos_obra_rdo (diario) e v_obra_resultado (base de dashboard por obra) existem. FALTA: a consolidacao das melhorias 02/06 e do nucleo da 07 em uma experiencia de campo unica ainda nao esta fechada.'),
  ('6ef50785-41cf-44b7-8a6f-6c8ca4a530d3', 'parcial',
   'Fase 3 (Gestao economica: melhorias 08/09 e financeiro da 07 — custos, honorarios, prestadores, historico, integracoes): custos existem (projetos_mao_obra + erp_mao_obra_custo) e preco/honorarios/prestadores estao em PR (#7743, tela 324). FALTA: historico economico e integracoes ainda incompletos; conjunto 08/09 nao concluido.'),
  ('f5055223-07a5-4dd0-af40-18feaba29a3b', 'parcial',
   'Fase 4 (Regularizacao e inteligencia: melhoria 11, automacoes, IA, mapeamento fotografico avancado, portal; marca 04): o portal do cliente existe (erp_obra_cliente_acesso + fn_obra_cliente_acesso_*) e ha base de automacao (tela 101). FALTA: IA, mapeamento fotografico avancado e a regularizacao (melhoria 11) ainda ausentes; decisao de marca (04) depende de validar o escopo.'),
  ('ceb21899-b32e-4436-990a-39081fed4697', 'parcial',
   'Ordem de desenvolvimento V31 (substitui V30.4; documento vigente citado como "hub V31"): a sequencia P -> M0 -> A -> ... -> R esta registrada no documento mestre do Hub. ATENCAO: o documento VIGENTE em erp_documento_vertical (vertical hub) e a V32 ("V31 + releitura dos benchmarks 21/11 + regra de entrega", status aprovado) — o requisito aponta V31, que ja foi superado pela V32. A ordem segue valida, mas a referencia de versao esta desatualizada.'),
  -- ===== AUSENTE (1) =====
  ('9acb7255-ad74-4ac0-81ca-8cd438e0e1fc', 'ausente',
   'Ponto a validar 6 (calculos tributarios so como simulacao marcada "estimativa", por regra versionada e revisada, com OK do CEO para nucleo fiscal, tela 325): nao ha nenhuma funcao de calculo tributario no modulo projetos (pg_proc com prefixo tributo em projetos = 0). A tela 325 (financeiro da obra e tributos) esta em PR #7718, ainda nao publicada. Nao existe hoje simulacao tributaria marcada como estimativa nem regra fiscal versionada no Hub — o nucleo fiscal e tratado pela GE.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
