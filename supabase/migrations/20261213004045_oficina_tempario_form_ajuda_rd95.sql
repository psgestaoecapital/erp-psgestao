-- RD-95 · Oficina › Tempário (/dashboard/oficina/tempario): o formulário "Novo / Editar serviço"
-- tinha os campos Serviço, Categoria e Tempo (h) SEM o "?" de ajuda. Esta migration semeia as três
-- chaves; a mesma PR de tela adiciona os <AjudaCampo chave="..."> correspondentes.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('oficina.tempario.nome',
   '/dashboard/oficina/tempario',
   'Oficina',
   'Serviço',
   'O nome do serviço como o cliente e o mecânico vão reconhecer. Seja específico: inclua a peça e o lado quando fizer diferença.',
   'Identifica a linha do tempário; é o que aparece no orçamento e na OS ao escolher este serviço.',
   'Ex.: "Troca de pastilhas dianteiras" em vez de só "Freio".',
   'Nome genérico demais ("revisão") faz dois serviços diferentes virarem o mesmo e embaralha o tempo médio.',
   'oficina', 1, 'publicado'),
  ('oficina.tempario.categoria',
   '/dashboard/oficina/tempario',
   'Oficina',
   'Categoria',
   'A família do serviço (freios, suspensão, motor…). Escolha a que melhor agrupa este serviço.',
   'Organiza o tempário por grupo e deixa o filtro de categoria achar o serviço mais rápido na hora de orçar.',
   'Ex.: "Troca de pastilhas dianteiras" na categoria "Freios".',
   'Deixar tudo na mesma categoria tira a utilidade do filtro e do agrupamento na lista.',
   'oficina', 2, 'publicado'),
  ('oficina.tempario.tempo',
   '/dashboard/oficina/tempario',
   'Oficina',
   'Tempo (h)',
   'O tempo-padrão do serviço em hora centesimal: 1,5 = 1h30. Use o tempo que a oficina costuma gastar de verdade.',
   'É multiplicado pelo custo-hora para formar o preço da mão de obra na prévia e no orçamento.',
   'Ex.: 1,5 para um serviço de uma hora e meia; 0,5 para trinta minutos.',
   'Digitar 1,30 querendo 1h30: em hora centesimal 1h30 é 1,5 (30 min = 0,5 h), não 1,30.',
   'oficina', 3, 'publicado')
ON CONFLICT (chave) DO NOTHING;
