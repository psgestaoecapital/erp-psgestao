-- RD-95/RD-106 · P&M Painel 5× (tela 134, requisito f45e761d): ajuda "?" da leitura "Por etapa".
-- A visão "Por etapa" passa a medir o tempo real de permanência dos jobs em cada etapa do fluxo
-- (fn_pm_tempo_etapa_pessoa, pela mudança de situação) e, para quem pode ver folha, o custo da etapa
-- (tempo × custo/hora real). Estas chaves alimentam o AjudaCampo das colunas novas da tela.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.prod5x.etapa_horas',
   '/dashboard/pm/produtividade-5x',
   'Produtividade 5x',
   'Horas na etapa',
   'Você não preenche: é o tempo total que os trabalhos ficaram em cada etapa do fluxo (aguardando, em produção, em aprovação, concluída), somado no período. Medido pela mudança de situação de cada trabalho.',
   'Mostra onde as horas da equipe se concentram no fluxo. A etapa que mais consome tempo é a primeira candidata a ganhar com a IA.',
   'Ex.: 120 h em "em produção" no mês.',
   'Confundir com as horas confirmadas do apontamento: aqui é o tempo de permanência em cada etapa, não o lançamento de horas da pessoa.',
   'pm', 10, 'publicado'),
  ('pm.prod5x.etapa_pct',
   '/dashboard/pm/produtividade-5x',
   'Produtividade 5x',
   '% do tempo',
   'Você não preenche: é a fatia que a etapa representa do tempo total de todas as etapas no período.',
   'Ajuda a enxergar rápido onde está o gargalo. A etapa com maior percentual do tempo é onde a hora manual mais pesa.',
   'Ex.: "em produção" = 55% do tempo.',
   'Esperar que os percentuais somem com os de outra visão: aqui o total considera todas as pessoas juntas, por etapa.',
   'pm', 11, 'publicado'),
  ('pm.prod5x.etapa_custo',
   '/dashboard/pm/produtividade-5x',
   'Produtividade 5x',
   'Custo na etapa',
   'Você não preenche: é o tempo de cada pessoa na etapa vezes o custo real da hora dela (folha), somado. Só aparece para quem pode ver custo.',
   'Mostra quanto de folha cada etapa consome no período. É a conta que a IA pode reduzir ao tirar a hora manual daquela etapa.',
   'Ex.: R$ 6.200,00 em "em produção" no mês.',
   'Tratar como economia garantida: é o custo atual da etapa; a economia depende de quanto da hora manual a IA realmente tira.',
   'pm', 12, 'publicado')
ON CONFLICT (chave) DO NOTHING;
