-- Agro · Blueprint: completar com as telas que já existem no código (auditoria diária Eng. Chefe 08/12)
-- PASSO ZERO da auditoria: o blueprint agro tinha só 6 telas (Rebanho, Compra e venda, Pesagem,
-- Custo, Pasto, Dashboard). Existem no repo, sob /dashboard/agro, mais 7 rotas sem requisito no
-- blueprint: reproducao, manejo, confinamento, movimentacoes, areas, pecuaria, bi.
-- Esta migration é ADITIVA e IDEMPOTENTE (INSERT ... WHERE NOT EXISTS por requisito).
-- Só dado de referência global (blueprint_tela_requisito). Nenhuma estrutura, RLS ou dado de cliente
-- é tocado. Requisito descrito em 1 frase verificável, na necessidade do produtor (RD-96: desenho é
-- nosso). status_baseline='ausente'; a cobertura (atendido/parcial) é registrada depois por
-- fn_blueprint_cobertura_registrar com prova no dado (RD-38), fora desta migration.
-- Code: desenvolvedor_4_g

INSERT INTO blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, 'ausente'
FROM (VALUES
  -- 7 · Reprodução (Cria)
  ('agro', 7, 'Reprodução (Cria)', '/dashboard/agro/reproducao',
   'A tela de reprodução registra estação de monta, IATF, gestação e parição por matriz', 'tela', 'essencial'),
  ('agro', 7, 'Reprodução (Cria)', '/dashboard/agro/reproducao',
   'Indicador de taxa de prenhez e intervalo entre partos por lote e categoria', 'kpi', 'diferencial'),

  -- 8 · Manejo e pesagem
  ('agro', 8, 'Manejo e pesagem', '/dashboard/agro/manejo',
   'A tela de manejo mostra o painel com animais pesados nos últimos 30 dias, sem pesagem e peso médio por categoria', 'tela', 'essencial'),
  ('agro', 8, 'Manejo e pesagem', '/dashboard/agro/manejo',
   'Registro de manejo sanitário e de pesagem por lote ou curral, feito pelo celular', 'funcao', 'essencial'),

  -- 9 · Confinamento
  ('agro', 9, 'Confinamento', '/dashboard/agro/confinamento',
   'A tela de confinamento controla dieta, consumo de cocho e conversão alimentar por lote', 'tela', 'essencial'),
  ('agro', 9, 'Confinamento', '/dashboard/agro/confinamento',
   'Indicador de conversão alimentar e custo da arroba produzida no confinamento', 'kpi', 'diferencial'),

  -- 10 · Movimentações do rebanho
  ('agro', 10, 'Movimentações do rebanho', '/dashboard/agro/movimentacoes',
   'A tela de movimentações lista entradas, saídas e transferências do rebanho com filtro por tipo e período', 'tela', 'essencial'),
  ('agro', 10, 'Movimentações do rebanho', '/dashboard/agro/movimentacoes',
   'Estornar uma movimentação de venda devolve o animal ao rebanho e cancela o recebível vinculado, com motivo', 'funcao', 'essencial'),
  ('agro', 10, 'Movimentações do rebanho', '/dashboard/agro/movimentacoes',
   'Editar e excluir uma movimentação ficam visíveis e pedem confirmação antes de gravar', 'funcao', 'essencial'),

  -- 11 · Áreas da propriedade
  ('agro', 11, 'Áreas da propriedade', '/dashboard/agro/areas',
   'A tela de áreas cadastra os piquetes e talhões com uso, área em hectares e posse, sem valores fixos no código', 'tela', 'essencial'),
  ('agro', 11, 'Áreas da propriedade', '/dashboard/agro/areas',
   'O painel de rateio por atividade mostra o percentual calculado de cada área com a memória de cálculo visível', 'kpi', 'essencial'),

  -- 12 · Pecuária de corte
  ('agro', 12, 'Pecuária de corte', '/dashboard/agro/pecuaria',
   'A tela de pecuária de corte mostra o rebanho por categoria com o total de cabeças da empresa', 'tela', 'essencial'),

  -- 13 · BI da pecuária
  ('agro', 13, 'BI da pecuária', '/dashboard/agro/bi',
   'O BI da pecuária mostra rebanho hoje, rebanho por categoria e a evolução mês a mês de cabeças', 'tela', 'essencial'),
  ('agro', 13, 'BI da pecuária', '/dashboard/agro/bi',
   'Gráfico de compras versus vendas por período para acompanhar o giro do rebanho', 'kpi', 'diferencial'),
  ('agro', 13, 'BI da pecuária', '/dashboard/agro/bi',
   'Cada filtro, indicador e gráfico do BI tem o "?" de ajuda do padrão da tela (RD-95)', 'guard', 'essencial')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_requisito b
  WHERE b.vertical = v.vertical
    AND b.rota_padrao = v.rota_padrao
    AND b.requisito = v.requisito
);
