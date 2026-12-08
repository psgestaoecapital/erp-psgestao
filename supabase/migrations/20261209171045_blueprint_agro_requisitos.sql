-- Blueprint vivo: requisitos da vertical AGRO (pecuária) em blueprint_tela_requisito.
-- Origem: auditoria da Estância Umuarama (07/12) — não existia nenhum requisito de agro.
-- Telas: Rebanho, Compra e venda, Pesagem, Custo, Pasto, Dashboard da Fazenda.
-- Data-only, aditiva e idempotente: INSERT ... WHERE NOT EXISTS por (vertical, tela_num, requisito).
-- A necessidade é descrita em 1 frase verificável, em texto próprio (RD-96, nada copiado de concorrente).
-- Domínios (check constraints): prioridade in (essencial, diferencial); status_baseline in (atendido, parcial, ausente, travado);
--   tipo in (bloco, campo, funcao, guard, kpi, modo, regra, tela, visual).

INSERT INTO public.blueprint_tela_requisito
  (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, v.status_baseline, v.evidencia_baseline
FROM (
  VALUES
  -- Tela 1 · Rebanho
  ('agro', 1, 'Rebanho', '/dashboard/agro/rebanho',
   'Cada animal tem data de nascimento e, quando comprado, peso e valor de entrada registrados',
   'campo', 'essencial', 'ausente', 'auditoria 07/12: 0 data_nascimento; 44 comprados sem valor nem peso'),
  ('agro', 1, 'Rebanho', '/dashboard/agro/rebanho',
   'Ajuste retroativo permite informar valor e peso de compra dos animais já cadastrados sem esses dados',
   'funcao', 'diferencial', 'ausente', 'auditoria 07/12: sem caminho para completar os 44 animais'),

  -- Tela 2 · Compra e venda
  ('agro', 2, 'Compra e venda', '/dashboard/agro/mercado',
   'Compra de animais é lançada como movimentação de entrada em lote com preço total, peso, frete, comissão e fornecedor',
   'funcao', 'essencial', 'ausente', 'auditoria 07/12: compra não vira movimentação com valor/peso'),
  ('agro', 2, 'Compra e venda', '/dashboard/agro/mercado',
   'Compra de animal gera ou vincula a conta a pagar correspondente no financeiro (GE), sem redigitar',
   'funcao', 'essencial', 'ausente', 'auditoria 07/12: Agro e GE não conversam na compra'),
  ('agro', 2, 'Compra e venda', '/dashboard/agro/mercado',
   'Simulador calcula o preço máximo de compra por kg e por cabeça para a margem desejada, com ponto de equilíbrio',
   'kpi', 'essencial', 'ausente', 'auditoria 07/12: /agro/mercado era placeholder'),
  ('agro', 2, 'Compra e venda', '/dashboard/agro/mercado',
   'Simulador mostra a sensibilidade do resultado à variação de GMD e de preço de venda',
   'kpi', 'diferencial', 'ausente', 'auditoria 07/12: sem análise de sensibilidade'),
  ('agro', 2, 'Compra e venda', '/dashboard/agro/mercado',
   'Venda do animal gera o recebível correspondente no financeiro (GE) e as divergências são listadas',
   'funcao', 'essencial', 'ausente', 'auditoria 07/12: 117 vendas no Agro x só 37 receber no GE'),

  -- Tela 3 · Pesagem
  ('agro', 3, 'Pesagem', '/dashboard/agro/pesagem-visao',
   'Pesagem é registrada em lote por curral ou lote, pelo celular, e gera o evento de ganho de peso automaticamente',
   'funcao', 'essencial', 'ausente', 'auditoria 07/12: 0 pesagens, 0 producao_evento'),
  ('agro', 3, 'Pesagem', '/dashboard/agro/pesagem-visao',
   'GMD (ganho médio diário) é calculado por lote e por categoria a partir das pesagens registradas',
   'kpi', 'essencial', 'ausente', 'auditoria 07/12: indicador de recria/engorda lê producao_evento vazio'),

  -- Tela 4 · Custo
  ('agro', 4, 'Custo', '/dashboard/agro/custo-arroba',
   'Botão importa os custos do financeiro (GE) por competência, de forma idempotente (não duplica ao reimportar)',
   'funcao', 'essencial', 'ausente', 'auditoria 07/12: R$ 458 mil de custo pecuário nunca importado ao módulo de custo'),
  ('agro', 4, 'Custo', '/dashboard/agro/custo-arroba',
   'Mapa de categoria para apropriação separa custo direto (2.x) de administrativo rateado (4.x)',
   'campo', 'essencial', 'ausente', 'auditoria 07/12: custo sem apropriação por atividade'),
  ('agro', 4, 'Custo', '/dashboard/agro/custo-arroba',
   'Rateio entre Gado e Soja por regra configurável distribui o custo comum por atividade',
   'campo', 'essencial', 'ausente', 'auditoria 07/12: sem rateio Gado x Soja'),
  ('agro', 4, 'Custo', '/dashboard/agro/custo-arroba',
   'Custo por cabeça/dia e por UA/dia é exibido por lote',
   'kpi', 'essencial', 'ausente', 'auditoria 07/12: custo por cabeça inexistente'),
  ('agro', 4, 'Custo', '/dashboard/agro/custo-arroba',
   'Depreciação de pastagem aparece como linha de custo própria, separada de custo direto e administrativo',
   'kpi', 'diferencial', 'ausente', 'CEO 07/12: amortização da reforma de piquete no custo do gado'),

  -- Tela 5 · Pasto
  ('agro', 5, 'Pasto', '/dashboard/agro/pasto',
   'Piquete mostra a data da reforma, o custo total, o custo por hectare e a amortização restante',
   'campo', 'diferencial', 'ausente', 'CEO 07/12: 5.04 Reforma de pastagens sem vínculo ao piquete'),
  ('agro', 5, 'Pasto', '/dashboard/agro/pasto',
   'Projeto de investimento (reforma de piquete) vincula a área e o orçamento previsto e acompanha previsto x realizado',
   'funcao', 'diferencial', 'ausente', 'CEO 07/12: sem centro de custo tipo investimento ligado à área'),
  ('agro', 5, 'Pasto', '/dashboard/agro/pasto',
   'Ao concluir o projeto, o custo é amortizado em N meses (padrão 60, editável) e passa a entrar no custo do gado',
   'funcao', 'diferencial', 'ausente', 'CEO 07/12: amortização de pastagem não existe'),

  -- Tela 6 · Dashboard da Fazenda
  ('agro', 6, 'Dashboard da Fazenda', '/dashboard/agro/dashboard',
   'Dashboard mostra a despesa por atividade (Gado, Soja, EXTRA) com valor real, nunca R$ 0,00 quando há lançamento no período',
   'kpi', 'essencial', 'ausente', 'auditoria 07/12: Dashboard mostra Soja/EXTRA/Gado com R$ 0,00'),
  ('agro', 6, 'Dashboard da Fazenda', '/dashboard/agro/dashboard',
   'O rateio por centro de custo (DIR_GADO, DIR_SOJA, COMUM, EXTRA) alimenta o resultado por atividade',
   'campo', 'diferencial', 'ausente', 'CEO 07/12: nenhum pagar usa centro_custo_id ainda')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline)
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito b
  WHERE b.vertical = v.vertical
    AND b.tela_num = v.tela_num
    AND b.requisito = v.requisito
);
