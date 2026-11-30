-- RD-95/RD-106 · P&M Briefings: ajuda "?" dos indicadores novos da FaixaKpi.
-- A faixa de KPIs da tela de Briefings passou para o kit (FaixaKpi). "Abertos" (novo ou em análise) e
-- "Aprovados" substituem os antigos "Briefings"/"Pendentes"; "Viraram job" segue com a chave existente.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.briefing.kpi_abertos',
   '/dashboard/pm/briefings',
   'Briefings · Indicadores',
   'Abertos',
   'Indicador calculado: briefings ainda em andamento (status Novo ou Em análise), antes de aprovar ou virar job.',
   'Mostra o que ainda está em elaboração com o cliente, para a equipe não deixar briefing parado.',
   'Ex.: 4 briefings abertos pedem retomada antes de virar job.',
   'Confundir com o total: aqui não entram os já aprovados nem os que viraram job.',
   'pm', 80, 'publicado'),
  ('pm.briefing.kpi_aprovados',
   '/dashboard/pm/briefings',
   'Briefings · Indicadores',
   'Aprovados',
   'Indicador calculado: briefings com status Aprovado, prontos para virar job.',
   'Aponta o que o cliente já validou e está pronto para produção.',
   'Ex.: 2 briefings aprovados aguardam virar job.',
   'Esquecer de transformar o aprovado em job: use o botão "Virar job" no item.',
   'pm', 81, 'publicado')
ON CONFLICT (chave) DO NOTHING;
