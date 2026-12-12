-- RD-95: form "Novo animal" de /dashboard/agro/pecuaria/rebanho ganha "?" nos 3 campos restantes
-- (Origem, Lote, Fornecedor). Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE).

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.pecuaria.rebanho.origem',
   '/dashboard/agro/pecuaria/rebanho',
   'Novo animal',
   'Origem',
   'Como o animal entrou no rebanho: "Nascido" (cria da própria fazenda) ou "Comprado" (veio de fora). Ao escolher "Comprado", aparece o campo do fornecedor.',
   'Separa a cria própria do animal adquirido: base para o custo de aquisição, a rastreabilidade de compra e os índices de natalidade do rebanho.',
   'Ex.: bezerro nascido na fazenda → "Nascido"; lote de garrotes comprado em leilão → "Comprado".',
   'Marcar "Nascido" num animal comprado: o custo de aquisição some e a natalidade fica inflada.',
   'agro', 13, 'publicado'),
  ('agro.pecuaria.rebanho.lote',
   '/dashboard/agro/pecuaria/rebanho',
   'Novo animal',
   'Lote',
   'Opcional: vincule o animal a um lote de manejo já cadastrado (mesma fase e objetivo). Deixe "— sem lote —" se ainda não quer agrupar; crie o lote na aba Lotes.',
   'O lote junta animais manejados juntos; relatórios de ganho de peso, sanidade e venda saem por lote, não só por animal.',
   'Ex.: vincule o bezerro ao lote "Recria 2026" para acompanhar o ganho de peso do grupo.',
   'Jogar animais de fases diferentes no mesmo lote (bezerro com boi de abate): os indicadores do lote perdem o sentido.',
   'agro', 14, 'publicado'),
  ('agro.pecuaria.rebanho.fornecedor',
   '/dashboard/agro/pecuaria/rebanho',
   'Novo animal',
   'Fornecedor',
   'De quem o animal foi comprado (nome do vendedor, fazenda ou leilão). Aparece só quando a origem é "Comprado".',
   'Registra a procedência da compra: base para a rastreabilidade sanitária (GTA), a conferência do custo de aquisição e o histórico de fornecedores.',
   'Ex.: "Fazenda Boa Vista" ou "Leilão Agropecuária 03/2026".',
   'Deixar o fornecedor em branco num animal comprado: a procedência some e a rastreabilidade sanitária fica incompleta.',
   'agro', 15, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
