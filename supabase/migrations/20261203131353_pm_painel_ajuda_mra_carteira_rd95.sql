-- RD-95 (CEO 08/10) · P&M · Z2 item 05 (margem real por cliente) — "?" dos 2 novos KPIs de rentabilidade real
-- por cliente no BI da Agência (/dashboard/pm): "MRA média da carteira" e "Clientes abaixo da meta" (3 meses),
-- lidos de fn_pm_rentabilidade_cliente (item 04). O semáforo por cliente já foi entregue na tela de Rentabilidade
-- (#7055); aqui entra só o texto de ajuda dos indicadores agregados da carteira que a tela nova referencia.
-- Diferente do indicador MRA do moat (mês corrente, agregado): este é a média das margens POR cliente nos
-- últimos 3 meses — o texto deixa a distinção clara para o usuário (RD-95 letra e: sem ambiguidade).
-- Aditivo: só texto em erp_ajuda_campo (sem tabela nova, sem RLS, sem dado de cliente). Idempotente (ON CONFLICT chave).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm', 'pm', 'publicado'
FROM (VALUES
 ('pm.painel.kpi_mra_carteira', 'Painel · Rentabilidade por cliente', 'MRA média da carteira',
  'Indicador só de leitura: a média das margens reais por cliente nos últimos 3 meses (receita − custo direto apontado − indiretas rateadas ÷ receita).',
  'Mostra a lucratividade média da carteira olhando cliente a cliente, não só o total — complementa o indicador MRA do moat (que é do mês corrente, agregado).',
  'Dois clientes com margem 27,6% e 22,4% → MRA média da carteira 25,0%.',
  'Confundir com o MRA do moat: aqui é a média das margens POR cliente nos últimos 3 meses; o moat é a margem agregada do mês corrente.',
  31),
 ('pm.painel.kpi_clientes_abaixo_meta', 'Painel · Rentabilidade por cliente', 'Clientes abaixo da meta',
  'Indicador só de leitura: quantos clientes ficaram com margem real abaixo da meta de margem da empresa (30% padrão) nos últimos 3 meses.',
  'Aponta quantos clientes da carteira estão aquém da meta de rentabilidade, para você priorizar renegociação ou revisão de custo.',
  'Carteira com 3 clientes, 2 abaixo de 30% → "Clientes abaixo da meta: 2".',
  'Cliente sem receita no período aparece como "em cálculo" e não entra na contagem (não é "abaixo da meta").',
  32)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
