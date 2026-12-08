-- HUB · Obras · Cronograma (tela 317): ajuda "?" (RD-95) do novo painel "Linha de balanço".
-- Aditiva e idempotente: só insere a chave se ainda não existir.
-- Não altera estrutura nem dado de cliente (apenas o catálogo de ajuda da interface).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical)
SELECT
  'projetos.cronograma.linha_balanco',
  '/dashboard/projetos/obras/[id]/cronograma',
  'Cronograma da obra',
  'Linha de balanço',
  'Nada a preencher: a linha de balanço é montada sozinha a partir das datas (início e fim) e do % de avanço de cada serviço do cronograma.',
  'Mostra, de relance, quando cada serviço acontece ao longo dos meses: serviços nas linhas, meses nas colunas e uma barra colorida no período de cada um. A cor indica a situação (não iniciado, em andamento ou concluído pelo % lançado), ajudando a ver como as atividades se encavalam no tempo e onde a obra concentra esforço.',
  'Um serviço de 10/mar a 20/mai aparece com a barra preenchida de março a maio; se já está com 100% de avanço, a barra fica verde.',
  'Ler a barra como quantidade de trabalho do mês: ela indica apenas o período em que o serviço acontece, não o volume físico-financeiro (esse está na curva física-financeira mensal).',
  'hub_projetos'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'projetos.cronograma.linha_balanco'
);
