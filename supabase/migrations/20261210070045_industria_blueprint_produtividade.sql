-- Indústria · Blueprint: completar com as telas de PRODUTIVIDADE que já existem no código
-- (auditoria diária Eng. Chefe 08/12 — PASSO ZERO).
-- O blueprint de Indústria cobria só 10 telas (0, 52, 60, 70-76). Sob /dashboard/produtividade
-- existem rotas sem requisito no blueprint: montar, ficha-tempos, custo-produto, custos-posto,
-- rateio, rendimento, apontamento, tarefas, produtos, indicadores. (A rota /dashboard/produtividade/importar
-- é redirect para a aba de Postos e vagas — não é tela de negócio, fica de fora, como instalar-app no agro.)
-- Esta migration é ADITIVA e IDEMPOTENTE (INSERT ... WHERE NOT EXISTS por requisito).
-- Só dado de referência global (blueprint_tela_requisito). Nenhuma estrutura, RLS ou dado de cliente
-- é tocado. Requisito em 1 frase verificável, na necessidade do usuário de chão de fábrica
-- (RD-96: desenho é nosso). status_baseline='ausente'; a cobertura (atendido/parcial) é registrada
-- depois por fn_blueprint_cobertura_registrar com prova no dado (RD-38), fora desta migration.
-- Code: auditor_pdca_2

INSERT INTO blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, 'ausente'
FROM (VALUES
  -- 77 · Produção · Montar produto (épico de Produção, P1)
  ('industria', 77, 'Produção · Montar produto', '/dashboard/produtividade/montar',
   'A tela de montar produto é a 1a do menu Producao: parte do PRODUTO e monta a estrutura (etapas, insumos e tempos) sem exigir conhecimento tecnico', 'tela', 'essencial'),
  ('industria', 77, 'Produção · Montar produto', '/dashboard/produtividade/montar',
   'Incluir, editar e excluir a estrutura do produto ficam visiveis e pedem confirmacao antes de gravar (RD-98)', 'funcao', 'essencial'),

  -- 78 · Ficha de tempos (tempo padrão por operação)
  ('industria', 78, 'Ficha de tempos do produto', '/dashboard/produtividade/ficha-tempos',
   'A ficha de tempos registra o tempo padrao de cada operacao do produto, entrando pelo produto (nao pelo fluxo)', 'tela', 'essencial'),
  ('industria', 78, 'Ficha de tempos do produto', '/dashboard/produtividade/ficha-tempos',
   'O tempo total do produto e a soma dos tempos das operacoes, com a memoria de calculo visivel', 'kpi', 'essencial'),

  -- 79 · Custo do produto (R$/kg, cascata MP -> MO -> ... -> preço)
  ('industria', 79, 'Produção · Custo do produto', '/dashboard/produtividade/custo-produto',
   'A tela de custo do produto mostra a cascata materia-prima -> mao de obra -> custos indiretos -> preco, com o custo R$/kg por produto', 'tela', 'essencial'),
  ('industria', 79, 'Produção · Custo do produto', '/dashboard/produtividade/custo-produto',
   'O custo R$/kg vem do dado (BOM, ficha de tempos e rateio), sem valor fixo no codigo, e cada parcela da cascata mostra a origem', 'kpi', 'essencial'),

  -- 80 · Custos do posto de trabalho
  ('industria', 80, 'Custos do posto', '/dashboard/produtividade/custos-posto',
   'A tela de custos do posto lista os lancamentos de custo por posto de trabalho, com total da empresa e filtro por periodo', 'tela', 'essencial'),
  ('industria', 80, 'Custos do posto', '/dashboard/produtividade/custos-posto',
   'Excluir um lancamento de custo pede confirmacao e nao apaga dado de outra empresa', 'funcao', 'essencial'),

  -- 81 · Rateio administrativo
  ('industria', 81, 'Rateio administrativo', '/dashboard/produtividade/rateio',
   'A tela de rateio distribui os custos administrativos entre produtos ou postos com a memoria de calculo visivel', 'tela', 'essencial'),

  -- 82 · Rendimento por origem e por corte
  ('industria', 82, 'Rendimento por origem e por corte', '/dashboard/produtividade/rendimento',
   'A tela de rendimento mostra o percentual aproveitado por origem e por corte, com filtro por planta e periodo', 'tela', 'essencial'),

  -- 83 · Apontamento hora a hora
  ('industria', 83, 'Apontamento hora a hora', '/dashboard/produtividade/apontamento',
   'A tela de apontamento registra a producao hora a hora por posto, feita pelo operador no chao de fabrica', 'tela', 'essencial'),
  ('industria', 83, 'Apontamento hora a hora', '/dashboard/produtividade/apontamento',
   'Excluir um lancamento de apontamento pede confirmacao antes de gravar (RD-98)', 'funcao', 'essencial'),

  -- 84 · Tarefas da etapa
  ('industria', 84, 'Tarefas da etapa', '/dashboard/produtividade/tarefas',
   'A tela de tarefas lista as tarefas de cada etapa de producao, com arquivar e marcar como feita', 'tela', 'essencial'),

  -- 85 · Produtos (cadastro industrial)
  ('industria', 85, 'Produtos', '/dashboard/produtividade/produtos',
   'A tela de produtos cadastra os produtos industriais com arquivar, mostrando so os produtos da empresa', 'tela', 'essencial'),

  -- 86 · Indicadores de produtividade
  ('industria', 86, 'Produtividade · Indicadores', '/dashboard/produtividade/indicadores',
   'A tela de indicadores mostra produtividade por posto e por periodo, com a base do kg usada no calculo', 'tela', 'essencial'),
  ('industria', 86, 'Produtividade · Indicadores', '/dashboard/produtividade/indicadores',
   'Cada filtro, indicador e grafico tem o "?" de ajuda do padrao da tela (RD-95)', 'guard', 'essencial')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_requisito b
  WHERE b.vertical = v.vertical
    AND b.rota_padrao = v.rota_padrao
    AND b.requisito = v.requisito
);
