-- Indústria · Blueprint: completar com as telas de PRODUÇÃO e BI que já existem no código
-- (auditoria diária Eng. Chefe 08/12 — PASSO ZERO, 2a fatia).
-- Sob /dashboard/industrial e /dashboard/inteligencia existem rotas sem requisito no blueprint:
-- planejamento, producao, apontamento, bi-planta, ceo e inteligencia/logistica.
-- (folha, ponto, mao-obra e vagas ficam de fora desta fatia: pessoas/folha estão sob outra frente,
--  aviso do Eng. Chefe 07/12 — entram em fatia própria depois.)
-- Esta migration é ADITIVA e IDEMPOTENTE (INSERT ... WHERE NOT EXISTS por requisito).
-- Só dado de referência global (blueprint_tela_requisito). Nenhuma estrutura, RLS ou dado de cliente
-- é tocado. Nomes GENÉRICOS (regra do genérico / RD-96 — a tela serve qualquer indústria, não só bovino).
-- status_baseline='ausente'; a cobertura é registrada depois por fn_blueprint_cobertura_registrar (RD-38).
-- Code: auditor_pdca_2

INSERT INTO blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, 'ausente'
FROM (VALUES
  -- 87 · Planejamento estratégico (entrada da Indústria)
  ('industria', 87, 'Planejamento estratégico', '/dashboard/industrial/planejamento',
   'A tela de planejamento estrategico e a entrada da Industria, com metas e o plano do periodo por planta', 'tela', 'essencial'),

  -- 88 · Painel de produção (visão geral)
  ('industria', 88, 'Painel de produção', '/dashboard/industrial/producao',
   'O painel de producao mostra a visao geral do periodo com filtro compacto e abas, em estrutura generica (especie/planta como atributo)', 'tela', 'essencial'),
  ('industria', 88, 'Painel de produção', '/dashboard/industrial/producao',
   'Indicador de volume produzido no periodo com o total da empresa e a origem do numero visivel', 'kpi', 'essencial'),

  -- 89 · Apontamento de produção
  ('industria', 89, 'Apontamento de produção', '/dashboard/industrial/apontamento',
   'A tela de apontamento de producao registra o que foi produzido por ordem/lote, com o padrao de ajuda em cada campo (RD-95)', 'tela', 'essencial'),
  ('industria', 89, 'Apontamento de produção', '/dashboard/industrial/apontamento',
   'Incluir, editar e excluir um apontamento ficam visiveis e pedem confirmacao antes de gravar (RD-98)', 'funcao', 'essencial'),

  -- 90 · BI da planta
  ('industria', 90, 'BI da planta', '/dashboard/industrial/bi-planta',
   'O BI da planta mostra a cadeia do insumo ao produto acabado (compra, custo e produto), com filtro por periodo e planta', 'tela', 'essencial'),
  ('industria', 90, 'BI da planta', '/dashboard/industrial/bi-planta',
   'Cada filtro, indicador e grafico do BI tem o "?" de ajuda do padrao da tela (RD-95)', 'guard', 'essencial'),

  -- 91 · Painel do CEO da Indústria (KPIs diários)
  ('industria', 91, 'Painel do CEO da Indústria', '/dashboard/industrial/ceo',
   'O painel do CEO mostra os KPIs diarios da planta (producao, custo e alertas) num so lugar, so com dados da empresa', 'tela', 'essencial'),

  -- 92 · BI de logística (rastreio de frota)
  ('industria', 92, 'BI de logística', '/dashboard/inteligencia/logistica',
   'O BI de logistica mostra a posicao atual e o trajeto da frota nos ultimos 30 dias, lido so pela porta fn_frota_rastreio_painel', 'tela', 'essencial'),
  ('industria', 92, 'BI de logística', '/dashboard/inteligencia/logistica',
   'Estado vazio diz o que fazer quando nao ha rastreador configurado, em vez de BI em branco', 'funcao', 'essencial')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_requisito b
  WHERE b.vertical = v.vertical
    AND b.rota_padrao = v.rota_padrao
    AND b.requisito = v.requisito
);
