-- RD-95 · Indústria › Lançar produção do dia (/dashboard/industrial/producao-dia): o MODO
-- CONECTADO ganha a ação "Sincronizar do sistema de produção" (puxa os movimentos já importados
-- do sistema vinculado para o modelo canônico, via fn_prod_producao_dia_sync_conectado, #8500).
-- Toda ação de tela precisa do "?" (RD-95); aqui fica a ajuda do botão de sincronizar.
-- RD-100: no texto visível usamos "sistema de produção" (termo genérico), nunca o nome do fornecedor.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('industria.producao_dia.sincronizar',
   '/dashboard/industrial/producao-dia',
   'Indústria · Produção do dia',
   'Sincronizar do sistema de produção',
   'Botão para trazer os lançamentos da data escolhida que já vieram do sistema de produção integrado da empresa (produção e consumo).',
   'No modo conectado, a produção vem do sistema vinculado. Sincronizar atualiza a lista do dia com a última informação importada, sem redigitar — é idempotente, pode clicar quantas vezes quiser.',
   'Ex.: ao fim do turno, clicar para conferir se os apontamentos do dia já chegaram do sistema de produção.',
   'Se não aparecer nada, o dia ainda não foi importado do sistema de produção (ou a data está errada) — os lançamentos feitos aqui no modo próprio não são afetados pela sincronização.',
   'industria', 30, 'publicado')
ON CONFLICT (chave) DO NOTHING;
