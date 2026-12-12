-- RD-95: três elementos do bloco "Elegíveis" da tela de Pausas Técnicas (NR-36) ganham "?".
-- Tela: /dashboard/ehs/pausas-tecnicas. Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE).
-- Apenas ajuda de campo (texto de interface); NÃO altera regra/cálculo de pausas NR-36.
-- 1) "Marcar por função" — marcar em massa quem é elegível a pausa por função + o tipo (térmica/psico).
-- 2) Coluna "Psico (NR-36)" — elegibilidade à pausa psicofisiológica.
-- 3) Coluna "Térmica (253)" — elegibilidade à pausa térmica do Art. 253 da CLT.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('compliance.pausas.elegiveis.marcar_funcao',
   '/dashboard/ehs/pausas-tecnicas',
   'Pausas · Elegíveis',
   'Marcar por função',
   'Escolha uma função e o tipo de pausa e clique em "Marcar todos dessa função" para marcar de uma vez todos os colaboradores daquela função como elegíveis.',
   'Agiliza a elegibilidade em massa: em vez de marcar pessoa por pessoa, você define quem tem direito à pausa por função. Só quem está elegível entra na apuração.',
   'Ex.: selecionar "Abatedor de aves" + "Psicofisiológica (NR-36)" e marcar todos dessa função de uma vez.',
   'Marcar função e esquecer de clicar no botão: a seleção só vale depois de "Marcar todos dessa função". Confira o tipo (térmica x psico) antes de aplicar.',
   'compliance', 30, 'publicado'),
  ('compliance.pausas.elegiveis.col_psico',
   '/dashboard/ehs/pausas-tecnicas',
   'Pausas · Elegíveis',
   'Elegível à pausa psicofisiológica (NR-36)',
   'Marque quando o colaborador tem direito à pausa psicofisiológica da NR-36 (trabalho em frigorífico/abate com exigência repetitiva).',
   'Define se a pessoa entra no cálculo da pausa psicofisiológica. Sem a marca, a apuração não cobra essa pausa dela.',
   'Ex.: operadores de linha de produção com movimento repetitivo costumam ser elegíveis.',
   'Marcar todo mundo por padrão: a elegibilidade segue a função e a exposição; marque só quem realmente se enquadra na NR-36.',
   'compliance', 31, 'publicado'),
  ('compliance.pausas.elegiveis.col_termica',
   '/dashboard/ehs/pausas-tecnicas',
   'Pausas · Elegíveis',
   'Elegível à pausa térmica (Art. 253 da CLT)',
   'Marque quando o colaborador trabalha em ambiente artificialmente frio e tem direito à pausa térmica do Art. 253 da CLT.',
   'Define se a pessoa entra no cálculo da pausa térmica (20 min a cada 1h40 em câmara fria, conforme a regra configurada).',
   'Ex.: quem opera dentro de câmaras frias e túneis de congelamento costuma ser elegível.',
   'Confundir com a pausa psico: a térmica é por FRIO (Art. 253); a psico é por esforço repetitivo (NR-36). Um colaborador pode ter direito às duas.',
   'compliance', 32, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
