-- RD-95 · Agro › Pecuária › Rebanho (/dashboard/agro/pecuaria/rebanho): os campos do bloco
-- "Novo animal" não tinham rótulo nem o "?" de ajuda. Esta migration semeia as 3 primeiras
-- chaves (Brinco/identificação, Sexo, Categoria); a mesma PR de tela adiciona o rótulo +
-- <AjudaCampo chave="..."> visível de cada um.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.pecuaria.rebanho.identificacao',
   '/dashboard/agro/pecuaria/rebanho',
   'Novo animal',
   'Brinco / identificação',
   'Número do brinco ou a identificação única do animal. Deixe em branco só se for um controle por lote (vários animais sem brinco individual).',
   'É a chave para achar o animal no histórico (pesagens, sanidade, reprodução) e para a rastreabilidade individual exigida em compra/venda.',
   'Ex.: brinco "2026-0147" ou a marca "BR-17".',
   'Repetir um brinco que já existe na fazenda: dois animais com a mesma identificação embaralham o histórico.',
   'agro', 10, 'publicado'),
  ('agro.pecuaria.rebanho.sexo',
   '/dashboard/agro/pecuaria/rebanho',
   'Novo animal',
   'Sexo',
   'Escolha Macho ou Fêmea. É o sexo biológico do animal, independente da categoria de manejo.',
   'Base para separar matrizes/touros, calcular índices reprodutivos e sugerir as categorias compatíveis.',
   'Ex.: uma novilha é sempre "Fêmea".',
   'Marcar o sexo errado: a categoria sugerida e os relatórios de reprodução ficam inconsistentes.',
   'agro', 11, 'publicado'),
  ('agro.pecuaria.rebanho.categoria',
   '/dashboard/agro/pecuaria/rebanho',
   'Novo animal',
   'Categoria',
   'Classificação de manejo do animal (bezerro, novilha, matriz, touro, boi magro/gordo, descarte etc.), conforme idade, sexo e finalidade.',
   'Define a contagem por categoria, a conversão em unidade animal (UA) e os relatórios de evolução e venda do plantel.',
   'Ex.: fêmea adulta em reprodução → "Matriz"; macho pronto para abate → "Boi gordo".',
   'Deixar a categoria padrão sem conferir: o inventário por categoria e a lotação em UA ficam distorcidos.',
   'agro', 12, 'publicado')
ON CONFLICT (chave) DO NOTHING;
