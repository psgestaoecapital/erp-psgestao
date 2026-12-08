-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11) · 05/07 — RD-95: "?" dos 2 indicadores novos do Painel de Jobs
-- que lerão fn_pm_tempo_padrao_entrega (#6623, já em produção): o TEMPO PADRÃO por tipo de entrega
-- (mediana + faixa P25–P75 das horas confirmadas nas últimas 4 semanas) e o ALERTA quando o job passa de
-- 80% desse padrão. Esta é a fatia de BANCO (ajuda); a fatia de TELA (coluna + selo no cartão do job) vem
-- em PR separada (regra Eng. Chefe 29/11: banco numa PR, tela em outra), referenciando estas chaves.
-- ADITIVA (RD-94.1-c): só texto de ajuda novo em erp_ajuda_campo; não altera tabela/função nem toca dado de
-- cliente. Idempotente (ON CONFLICT (chave) DO NOTHING). Regra Pdois respeitada: nenhuma linha existente muda.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.painel_jobs.col_tempo_padrao', 'Painel de Jobs · Coluna', 'Tempo padrão',
  'Nada a preencher: é calculado. Mostra a mediana e a faixa (P25–P75) das horas confirmadas por entrega concluída deste tipo de serviço nas últimas 4 semanas.',
  'Dá uma referência realista de quanto costuma levar cada tipo de entrega, a partir do seu próprio histórico, para estimar prazo, equipe e preço — e para comparar o job em andamento com o padrão.',
  'Em "Post para redes", padrão 3h10 (2h40–3h50): metade das entregas fica perto de 3h10 e a maioria entre 2h40 e 3h50.',
  'Esperar um número com poucas entregas: abaixo de 5 entregas confirmadas no período aparece "dados insuficientes", não um padrão inventado.',
  30, '/dashboard/pm/painel-jobs'),
 ('pm.painel_jobs.col_alerta_tempo', 'Painel de Jobs · Coluna', 'Alerta de tempo',
  'Nada a preencher: o job entra em alerta quando as horas já apontadas passam de 80% do tempo padrão do tipo de entrega.',
  'Avisa cedo que o job está consumindo mais tempo que o normal para aquele tipo de entrega, antes de estourar o orçamento de horas.',
  'Padrão 3h10 e já há 2h40 apontadas (84% do padrão) → o job aparece em alerta.',
  'Tratar o alerta como estouro: 80% é só um aviso de atenção; o job ainda está dentro do padrão.',
  31, '/dashboard/pm/painel-jobs')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
