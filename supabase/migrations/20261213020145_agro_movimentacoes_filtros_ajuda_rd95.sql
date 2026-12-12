-- RD-95 · Agro › Movimentações do rebanho (/dashboard/agro/movimentacoes):
-- a barra de filtros não tinha o "?" (AjudaCampo) em nenhum filtro. Esta migration
-- semeia as chaves dos 3 filtros menos óbvios — tipo de movimentação, período (de/até)
-- e "mostrar estornadas"; a mesma PR de tela adiciona os <AjudaCampo chave="..."> ao lado.
-- Os filtros de piquete/lote já têm tooltip (title) e ficam para uma próxima fatia.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.movimentacoes.filtro_tipo',
   '/dashboard/agro/movimentacoes',
   'Agro',
   'Filtro: tipo de movimentação',
   'Escolha qual tipo de movimentação ver: todas, vendas, transferências entre piquetes, entradas ou outros. "Todas" mostra tudo.',
   'Reduz a lista ao que você procura — por exemplo, só as vendas do período para conferir o faturamento do rebanho.',
   'Ex.: escolher "Venda" para revisar só as vendas antes de estornar uma devolução.',
   'Esquecer o filtro em "Venda" e achar que não houve transferências no período — elas estão ocultas pelo filtro.',
   'agro', 1, 'publicado'),
  ('agro.movimentacoes.filtro_periodo',
   '/dashboard/agro/movimentacoes',
   'Agro',
   'Filtro: período (de / até)',
   'A data inicial ("de") e a data final ("até") das movimentações que você quer ver. Deixe em branco para não limitar por data.',
   'Mostra só as movimentações dentro do intervalo — útil para fechar um mês ou conferir uma semana de vendas.',
   'Ex.: de 01/11 até 30/11 para ver todas as movimentações de novembro.',
   'Inverter as datas (de maior que até) devolve lista vazia; a data inicial deve ser menor ou igual à final.',
   'agro', 2, 'publicado'),
  ('agro.movimentacoes.filtro_estornadas',
   '/dashboard/agro/movimentacoes',
   'Agro',
   'Filtro: mostrar estornadas',
   'Marque para incluir na lista as movimentações que já foram estornadas (canceladas). Desmarcado, elas ficam ocultas.',
   'Deixa à vista o que foi desfeito, para auditar estornos ou confirmar que uma venda cancelada não está mais valendo.',
   'Ex.: marcar para localizar a venda estornada ontem e checar o motivo do estorno.',
   'Conferir total de vendas com as estornadas visíveis infla a contagem — as estornadas não contam como venda ativa.',
   'agro', 3, 'publicado')
ON CONFLICT (chave) DO NOTHING;
