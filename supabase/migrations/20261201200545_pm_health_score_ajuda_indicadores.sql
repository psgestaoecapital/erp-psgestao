-- P&M · Health Score: ajuda de campo ("?") dos 4 indicadores da faixa de KPIs no topo da tela (RD-95/RD-106).
-- A tela ganha a FaixaKpi (kit): Clientes com nota, Score médio, Saudáveis (>=80) e Em risco (<40), todos
-- derivados do ranking já carregado (fn_agency_score_calcular) — nada de consulta nova. Só texto novo, aditivo
-- e idempotente (RD-97): nenhuma linha existente é alterada; ON CONFLICT não toca o que já há.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('pm.health_score.kpi_clientes', '/dashboard/pm/health-score', 'Health Score · Indicadores', 'Clientes com nota',
   'Nada a preencher: é a contagem dos clientes ativos que têm base suficiente para calcular o score no período escolhido.',
   'Mostra, de relance, para quantos clientes a nota de saúde está calculável agora — os sem base ficam fora e aparecem em "Sem dados suficientes".',
   '18 clientes com nota.',
   'Estranhar um número menor que o total de clientes: só entram aqui os que têm prazo, receita/custo, recebimento ou atividade no período.',
   'pm', 0),
  ('pm.health_score.kpi_media', '/dashboard/pm/health-score', 'Health Score · Indicadores', 'Score médio',
   'Nada a preencher: é a média das notas (0 a 100) dos clientes com nota no período.',
   'Dá o termômetro geral da carteira — a média sobe quando mais clientes entregam no prazo, pagam em dia e têm margem saudável.',
   'Score médio 72,4.',
   'Comparar médias de períodos diferentes sem notar que a janela de tempo (90/180/365 dias) muda o cálculo.',
   'pm', 0),
  ('pm.health_score.kpi_saudaveis', '/dashboard/pm/health-score', 'Health Score · Indicadores', 'Saudáveis',
   'Nada a preencher: é quantos clientes estão com nota 80 ou mais (faixa verde do semáforo).',
   'Mostra o tamanho da parte saudável da carteira — clientes com relação em dia, que puxam o resultado para cima.',
   '7 saudáveis.',
   'Achar que "saudável" é a maioria: compare sempre com o total de clientes com nota ao lado.',
   'pm', 0),
  ('pm.health_score.kpi_risco', '/dashboard/pm/health-score', 'Health Score · Indicadores', 'Em risco',
   'Nada a preencher: é quantos clientes estão com nota abaixo de 40 (faixa vermelha do semáforo).',
   'Aponta onde agir primeiro — os clientes mais frágeis (atraso, margem apertada ou pagamento em atraso) que precisam de atenção.',
   '2 em risco.',
   'Ignorar o número por ser pequeno: um cliente em risco costuma valer uma conversa antes de virar perda.',
   'pm', 0)
ON CONFLICT (chave) DO NOTHING;
