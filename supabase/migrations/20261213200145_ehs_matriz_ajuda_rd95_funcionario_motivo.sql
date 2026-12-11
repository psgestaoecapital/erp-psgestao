-- RD-95: dois elementos da Matriz de Conformidade (EHS) ganham "?" (ajuda de campo).
-- Tela: /dashboard/ehs/matriz. Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE).
-- 1) Coluna "Funcionário" (primeira coluna da grade, com atalho para a ficha).
-- 2) "Motivo" da dispensa de documento no modal da célula (campo textarea).

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.matriz.coluna_funcionario',
   '/dashboard/ehs/matriz',
   'Matriz de Conformidade',
   'Funcionário (coluna)',
   'Não preenche: é a primeira coluna da matriz, com o nome de cada funcionário. Clique no nome para abrir a ficha completa da pessoa.',
   'Identifica a linha de cada pessoa na grade e dá o atalho para a ficha do funcionário (cargo, setor, tomadora e todos os documentos num lugar só).',
   'Ex.: abaixo do nome aparecem o cargo e a empresa tomadora; clique no nome para ver a ficha com todos os documentos.',
   'Procurar a pessoa só pela cor da célula em vez de pela coluna de nome: use os filtros de setor/cargo para afunilar e achar quem você precisa.',
   'compliance', 8, 'publicado'),
  ('ehs.matriz.dispensa_motivo',
   '/dashboard/ehs/matriz',
   'Matriz de Conformidade',
   'Motivo da dispensa',
   'Escreva por que aquele documento não se aplica àquela pessoa. É opcional, mas recomendado para deixar o registro claro.',
   'Guarda a justificativa de ter marcado o documento como "não se aplica", para auditoria e para a equipe entender a decisão depois.',
   'Ex.: "cargo isento por convenção coletiva" ou "função não exige NR-35".',
   'Dispensar sem motivo: meses depois ninguém lembra por que o documento foi dispensado e a cobrança pode ter sido tirada por engano.',
   'compliance', 9, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
