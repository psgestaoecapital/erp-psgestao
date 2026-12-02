-- RD-95/RD-106 · P&M Propostas: ajuda "?" dos dois indicadores novos da FaixaKpi.
-- A faixa de KPIs da tela de Propostas passou para o kit (FaixaKpi) e ganhou "Aceitas no mês"
-- (aprovadas com data de aprovação no mês atual) e "Taxa de aceite" (aprovadas / aprovadas+recusadas).
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.propostas.kpi_aceitas_mes',
   '/dashboard/pm/propostas',
   'Propostas · Indicadores',
   'Aceitas no mês',
   'Indicador calculado: propostas aprovadas cuja data de aprovação cai no mês atual.',
   'Mostra o quanto foi fechado neste mês, independente de quando a proposta foi criada. Serve para acompanhar o ritmo de vendas do período.',
   'Ex.: 3 propostas aprovadas em dezembro aparecem aqui.',
   'Confundir com o total de aprovadas: aqui conta só o mês corrente, pela data de aprovação.',
   'pm', 80, 'publicado'),
  ('pm.propostas.kpi_taxa_aceite',
   '/dashboard/pm/propostas',
   'Propostas · Indicadores',
   'Taxa de aceite',
   'Indicador calculado: porcentagem de propostas aprovadas sobre as que já tiveram decisão (aprovadas + recusadas).',
   'Mede o sucesso das propostas decididas. Propostas ainda em aberto (rascunho/enviada) não entram na conta até serem decididas.',
   'Ex.: 6 aprovadas e 2 recusadas = 75% de taxa de aceite.',
   'Esperar 100% com muitas propostas em aberto: só as decididas contam; as em aberto ficam de fora.',
   'pm', 81, 'publicado')
ON CONFLICT (chave) DO NOTHING;
