-- RD-95/RD-106 · P&M Leads: ajuda "?" dos dois indicadores novos da FaixaKpi do funil.
-- A faixa de KPIs da tela de Leads passou para o kit (FaixaKpi) e ganhou "Conversão" (ganhos / total)
-- e "Parados +7 dias" (leads abertos sem movimento há mais de 7 dias). Indicadores novos exigem "?" (RD-95).
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.leads.kpi_conversao',
   '/dashboard/pm/leads',
   'Leads · Indicadores',
   'Conversão',
   'Indicador calculado: porcentagem de leads ganhos sobre o total de leads do filtro atual (período, origem, responsável).',
   'Mostra, de tudo que entrou no funil, quanto virou negócio fechado. Serve para medir a eficiência da prospecção e comparar origens ou responsáveis.',
   'Ex.: 8 ganhos em 40 leads = 20% de conversão.',
   'Comparar conversão de períodos com volumes muito diferentes: poucos leads fazem a % oscilar bastante.',
   'pm', 80, 'publicado'),
  ('pm.leads.kpi_parados7',
   '/dashboard/pm/leads',
   'Leads · Indicadores',
   'Parados +7 dias',
   'Indicador calculado: quantos leads ainda abertos estão na mesma etapa há mais de 7 dias (sem movimento).',
   'Aponta os leads esquecidos no funil, para a equipe retomar o contato antes de esfriarem. Quanto menor, melhor.',
   'Ex.: 5 leads parados há mais de 7 dias pedem um follow-up hoje.',
   'Ignorar o número alto: lead parado tende a esfriar; priorize mover ou perder com motivo.',
   'pm', 81, 'publicado')
ON CONFLICT (chave) DO NOTHING;
