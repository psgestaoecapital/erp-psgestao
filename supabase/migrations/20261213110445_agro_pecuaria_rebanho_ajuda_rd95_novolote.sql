-- RD-95: form "Novo lote" (aba Lotes) de /dashboard/agro/pecuaria/rebanho ganha "?" nos 3 campos
-- (Código do lote, Modo de criação, Fase). Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE).

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.pecuaria.rebanho.lote_codigo',
   '/dashboard/agro/pecuaria/rebanho',
   'Novo lote',
   'Código do lote',
   'Um nome curto e único que identifique o lote de manejo (por área, baia ou objetivo). É assim que o lote aparece nas listas e nos relatórios.',
   'O código é a etiqueta do grupo de animais manejados juntos; sem ele os relatórios de ganho de peso, sanidade e venda por lote ficam sem referência.',
   'Ex.: "Recria 2026", "Lote A", "Baia 3".',
   'Repetir um código que já existe ou deixar em branco: dois lotes iguais embaralham os relatórios do rebanho.',
   'agro', 16, 'publicado'),
  ('agro.pecuaria.rebanho.lote_modo',
   '/dashboard/agro/pecuaria/rebanho',
   'Novo lote',
   'Modo de criação',
   'Como os animais do lote são criados: Pasto, Semiconfinamento ou Confinamento. Define o regime alimentar do grupo.',
   'O modo muda o cálculo de custo (dieta, cocho) e a taxa de ganho esperada; base para comparar desempenho entre lotes.',
   'Ex.: lote de engorda final em cocho → "Confinamento".',
   'Marcar o modo errado: o custo por arroba e a conversão alimentar do lote saem distorcidos.',
   'agro', 17, 'publicado'),
  ('agro.pecuaria.rebanho.lote_fase',
   '/dashboard/agro/pecuaria/rebanho',
   'Novo lote',
   'Fase',
   'Fase do ciclo de produção do lote: Cria, Recria, Engorda ou Terminação. Opcional, mas recomendado para agrupar animais na mesma etapa.',
   'A fase organiza o manejo e os indicadores por etapa do ciclo; relatórios de desempenho comparam lotes na mesma fase.',
   'Ex.: bezerros desmamados em crescimento → "Recria".',
   'Misturar fases no mesmo lote (cria com terminação): os indicadores do lote perdem o sentido.',
   'agro', 18, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
