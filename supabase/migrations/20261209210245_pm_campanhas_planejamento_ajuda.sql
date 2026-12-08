-- P&M · tela 126 / Campanhas (/dashboard/pm/campanhas) · req 4313d344 fatia 2 — ajuda RD-95 do painel
-- "Planejamento por objetivo" (só leitura; usa fn_pm_campanha_planejamento, já na main). Aditiva, idempotente.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/campanhas', 'pm', 'publicado'
FROM (VALUES
 ('pm.campanhas.planejamento', 'Campanhas · Planejamento', 'Planejamento por objetivo',
  'Painel de leitura: não se preenche. Agrupa as campanhas pelo objetivo que você escreveu em cada uma e mostra orçamento, prazo e leads.',
  'Deixa ver, por objetivo, quanto está investido, quanto tempo falta e quantos leads cada campanha gerou no período — para decidir onde reforçar, sem IA paga.',
  'Dois objetivos ("Vendas de verão" e "Lançamento fitness") aparecem como dois blocos, cada um com suas campanhas e o custo por lead.',
  'Campanha sem objetivo escrito cai no bloco "Sem objetivo definido" — preencha o objetivo na campanha para ela entrar no grupo certo.',
  40),
 ('pm.campanhas.plan_col_campanha', 'Campanhas · Planejamento', 'Campanha',
  'Coluna de leitura: nome e período (início → fim) da campanha dentro do objetivo.',
  'Identifica cada campanha do grupo e a janela em que os leads são contados.',
  '"Campanha de Verão 2026 · 01/12/2026 → 31/12/2026".',
  'Campanha sem início/fim não conta leads na janela nem calcula dias restantes.',
  41),
 ('pm.campanhas.plan_col_dias', 'Campanhas · Planejamento', 'Dias restantes',
  'Coluna de leitura: dias que faltam até o fim da campanha (0 quando já terminou).',
  'Mostra a urgência de cada campanha para priorizar o esforço antes do prazo.',
  'Campanha que termina em 5 dias mostra "5 dia(s)".',
  'Sem data de fim, aparece "—": defina o fim para ver o prazo.',
  42),
 ('pm.campanhas.plan_col_orcamento', 'Campanhas · Planejamento', 'Orçamento',
  'Coluna de leitura: orçamento informado na campanha.',
  'Base do custo por lead e do total investido por objetivo.',
  'Orçamento de R$ 20.000,00 na campanha.',
  'Orçamento em branco conta como R$ 0,00 e zera o custo por lead.',
  43),
 ('pm.campanhas.plan_col_leads', 'Campanhas · Planejamento', 'Leads na janela',
  'Coluna de leitura: quantos leads foram criados no período (início → fim) da campanha.',
  'Mede o retorno de captação da campanha no próprio prazo dela.',
  'Uma campanha com 8 leads criados entre o início e o fim mostra "8".',
  'Leads criados fora do período da campanha não entram nesta conta.',
  44),
 ('pm.campanhas.plan_col_cpl', 'Campanhas · Planejamento', 'Custo por lead',
  'Coluna de leitura: orçamento dividido pelos leads na janela.',
  'Compara a eficiência de captação entre campanhas e objetivos.',
  'Orçamento R$ 20.000,00 e 8 leads → "R$ 2.500,00" por lead.',
  'Sem leads na janela, aparece "—" (não dá para dividir por zero).',
  45)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
