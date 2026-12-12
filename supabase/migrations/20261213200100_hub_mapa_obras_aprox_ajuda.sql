-- Hub de Projetos · Mapa de obras: texto do "?" (RD-95) da legenda de posição aproximada (centro da cidade) — pedido do
-- CEO em 11/12/2026: as obras sem GPS também aparecem no mapa, no centro da cidade, com marcador vazado. Só dado,
-- aditivo e idempotente. A base de municípios é pública (IBGE) e fica em public/dados, fora do banco.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT 'projetos.mapa.legenda_aprox', '/dashboard/projetos/mapa', 'Mapa de obras', 'hub_projetos', 'publicado', 15, 1,
  'Ponto cheio × ponto vazado',
  'Não se preenche. Ponto cheio: a obra tem GPS gravado e está no lugar exato. Ponto vazado: ainda sem GPS — o ponto fica no centro da cidade informada no cadastro (com um pequeno afastamento para não sobrepor os da mesma cidade).',
  'Mostra já hoje a distribuição das obras pelas cidades, mesmo antes de a equipe gravar o GPS de cada uma.',
  'Obra em São José do Cedro sem GPS: aparece vazada no centro de São José do Cedro. Depois de "Capturar localização da obra", vira ponto cheio no endereço certo.',
  'Usar o ponto vazado como endereço da obra: ele é só a cidade. Obra sem cidade no cadastro não aparece no mapa — preencha a cidade ou grave o GPS.'
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = 'projetos.mapa.legenda_aprox');
