-- Pauta P&M · barra "Filtrar por": campo Período (pedido da Pdois 01/12 15:17 — "precisa ter o campo período também").
-- Usa os filtros que já existem (data_tipo/data_de/data_ate em fn__pauta_filtrar). ADITIVA: só a ajuda "?" (RD-95).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('pm.pauta.barra.periodo', '/dashboard/pm/pauta', 'Filtros', 'Período (barra)',
  'Escolha qual data vale (prazo, criação, entrega ou conclusão) e o intervalo "de" e "até".',
  'Mostra só os jobs daquele período, sem abrir o painel de filtros.',
  'Prazo de 01/12 até 07/12 → os jobs que vencem nesta semana.',
  'Preencher só o "de" traz tudo dali para frente; use o X da etiqueta do período para tirar o filtro.', 'pm', 34, 'publicado')
ON CONFLICT (chave) DO NOTHING;
