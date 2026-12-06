-- Blueprint vivo (revenda_veiculos) — ORDEM eng_chefe (caixa aud8claudeps #cbd7fdf4, 05/12):
--   "Faltam no blueprint: /dashboard/revenda/negociacao (lista de negociações) e
--    /dashboard/revenda/precificacao (precificação em lote do pátio) — criar as telas com requisitos
--    e status pelo código. Só migration de dados de blueprint."
--
-- As telas 8 (Precificação do veículo, /veiculo/[id]/precificacao) e 9 (Negociação, /negociacao/[id])
-- já existem no blueprint; faltavam as LISTAS/fila do pátio. Aqui entram como telas 18 e 19.
--
-- AVALIAÇÃO PELO CÓDIGO (RD-38, lido nos arquivos abaixo, sem abrir tela — economia CEO 29/11):
--   src/app/dashboard/revenda/negociacao/page.tsx  (147 linhas)
--   src/app/dashboard/revenda/precificacao/page.tsx (75 linhas)
-- status_baseline = atendido | parcial | ausente, com evidência do próprio código.
--
-- Dados de blueprint apenas (sem DDL de estrutura, sem RLS, sem dado de cliente). Idempotente pela
-- UNIQUE (vertical, tela_num, requisito): ON CONFLICT reavalia status/evidência sem duplicar.

INSERT INTO public.blueprint_tela_requisito
  (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline, validado_em, validado_por)
VALUES
  -- ===== TELA 18 · Negociações (fila) · /dashboard/revenda/negociacao =====
  ('revenda_veiculos', 18, 'Negociações (fila)', '/dashboard/revenda/negociacao',
   'Fila de negociações da empresa, agrupada por estado (Abertas/Fechadas/Perdidas)', 'tela', 'essencial',
   'atendido', 'page.tsx: veic_negociacao por company_id, agrupado em grupos aberta/fechada/perdida com contagem', now(), 'aud8claudeps'),
  ('revenda_veiculos', 18, 'Negociações (fila)', '/dashboard/revenda/negociacao',
   'Nova negociação a partir de um veículo do pátio (disponível/reservado)', 'funcao', 'essencial',
   'atendido', 'abrirNovo lista veic_veiculo situacao in (disponivel,reservado); criar faz insert em veic_negociacao e navega ao detalhe', now(), 'aud8claudeps'),
  ('revenda_veiculos', 18, 'Negociações (fila)', '/dashboard/revenda/negociacao',
   'Cartão mostra veículo, cliente, vendedor, validade/motivo da perda e preço líquido (pedido − desconto)', 'campo', 'essencial',
   'atendido', 'cartão renderiza marca/modelo, cliente_nome, vendedor_nome, validade (abertas), motivo_perda (perdidas) e preco_pedido − desconto', now(), 'aud8claudeps'),
  ('revenda_veiculos', 18, 'Negociações (fila)', '/dashboard/revenda/negociacao',
   'Abrir uma negociação existente ao tocar no cartão', 'funcao', 'essencial',
   'atendido', 'router.push(/dashboard/revenda/negociacao/{id})', now(), 'aud8claudeps'),
  ('revenda_veiculos', 18, 'Negociações (fila)', '/dashboard/revenda/negociacao',
   'Lista só as negociações da empresa selecionada (recorte por empresa)', 'guard', 'essencial',
   'atendido', 'load: .eq(company_id, companyId); guarda "Selecione uma empresa específica" quando sel não é empresa', now(), 'aud8claudeps'),
  ('revenda_veiculos', 18, 'Negociações (fila)', '/dashboard/revenda/negociacao',
   'Estados vazios (por grupo e sem veículo no pátio) e carregando', 'modo', 'essencial',
   'atendido', '"Nenhuma." por grupo, "Nenhum veículo disponível/reservado no pátio." no modal e "Carregando…"', now(), 'aud8claudeps'),
  ('revenda_veiculos', 18, 'Negociações (fila)', '/dashboard/revenda/negociacao',
   'Busca/filtro por cliente, veículo ou vendedor', 'funcao', 'essencial',
   'ausente', 'nenhum campo de busca ou filtro na lista — só o agrupamento fixo por estado', now(), 'aud8claudeps'),
  ('revenda_veiculos', 18, 'Negociações (fila)', '/dashboard/revenda/negociacao',
   'Indicadores do topo (nº em aberto, valor em negociação, taxa de fechamento)', 'kpi', 'diferencial',
   'ausente', 'sem faixa de KPI no topo — só os três grupos com contagem', now(), 'aud8claudeps'),
  ('revenda_veiculos', 18, 'Negociações (fila)', '/dashboard/revenda/negociacao',
   'Padrão de tela PS (RD-106: kit comum, tokens, sem cor cravada)', 'visual', 'essencial',
   'ausente', 'usa paleta hex local (const C={esp:#3D2314,…}); sem PaginaPremium/FaixaKpi/TabelaPremium do kit comum', now(), 'aud8claudeps'),
  ('revenda_veiculos', 18, 'Negociações (fila)', '/dashboard/revenda/negociacao',
   'Ajuda "?" por campo/indicador/ação (RD-95)', 'campo', 'essencial',
   'ausente', 'nenhum <AjudaCampo> na tela', now(), 'aud8claudeps'),

  -- ===== TELA 19 · Precificação do pátio (fila) · /dashboard/revenda/precificacao =====
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Lista cada carro do pátio com mínimo × anunciado × lucro projetado × dias parado', 'tela', 'essencial',
   'atendido', 'page.tsx: veic_veiculo situacao in (disponivel,reservado,em_preparacao) por empresa; cartão com mínimo/anunciado/lucro/dias', now(), 'aud8claudeps'),
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Números da fonte única fn_veic_conta_do_carro, sem cálculo na tela (RD-65)', 'regra', 'essencial',
   'atendido', 'uma chamada rpc(fn_veic_conta_do_carro) por carro; a tela só exibe anunciado/preco_minimo/lucro_real_projetado/dias_parado', now(), 'aud8claudeps'),
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Diz "não configurado"/"sem preço" quando falta dado (RD-51)', 'regra', 'essencial',
   'atendido', 'brl() devolve "não configurado" para null; anunciado null mostra "sem preço"', now(), 'aud8claudeps'),
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Tocar abre a precificação do veículo (cenários, giro, recusa de item)', 'funcao', 'essencial',
   'atendido', 'router.push(/dashboard/revenda/veiculo/{id}/precificacao)', now(), 'aud8claudeps'),
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Lista só os carros da empresa selecionada (recorte por empresa)', 'guard', 'essencial',
   'atendido', 'load: .eq(company_id, companyId); guarda "Selecione uma empresa específica" quando sel não é empresa', now(), 'aud8claudeps'),
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Estados vazio ("Nenhum carro no pátio") e carregando', 'modo', 'essencial',
   'atendido', '"Nenhum carro no pátio." e "Carregando…"', now(), 'aud8claudeps'),
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Precificação em lote: selecionar vários carros e aplicar reajuste/margem/preço de uma vez', 'funcao', 'essencial',
   'ausente', 'a lista só navega por carro; não há seleção múltipla nem ação em lote (o "em lote" pedido pela ordem)', now(), 'aud8claudeps'),
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Filtro/ordenação (por dias parado, lucro, marca)', 'funcao', 'diferencial',
   'ausente', 'ordem fixa por modelo (.order(modelo)); sem filtro nem escolha de ordenação', now(), 'aud8claudeps'),
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Indicadores do topo (nº de carros, capital parado, lucro projetado total, carros sem preço)', 'kpi', 'diferencial',
   'ausente', 'sem faixa de KPI — só a lista de cartões', now(), 'aud8claudeps'),
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Padrão de tela PS (RD-106: kit comum, tokens, sem cor cravada)', 'visual', 'essencial',
   'ausente', 'usa paleta hex local (const C={esp:#3D2314,…}); sem PaginaPremium/TabelaPremium do kit comum', now(), 'aud8claudeps'),
  ('revenda_veiculos', 19, 'Precificação do pátio (fila)', '/dashboard/revenda/precificacao',
   'Ajuda "?" por indicador/ação (RD-95)', 'campo', 'essencial',
   'ausente', 'nenhum <AjudaCampo> na tela', now(), 'aud8claudeps')
ON CONFLICT (vertical, tela_num, requisito) DO UPDATE SET
  tela_nome          = EXCLUDED.tela_nome,
  rota_padrao        = EXCLUDED.rota_padrao,
  tipo               = EXCLUDED.tipo,
  prioridade         = EXCLUDED.prioridade,
  status_baseline    = EXCLUDED.status_baseline,
  evidencia_baseline = EXCLUDED.evidencia_baseline,
  validado_em        = EXCLUDED.validado_em,
  validado_por       = EXCLUDED.validado_por;
