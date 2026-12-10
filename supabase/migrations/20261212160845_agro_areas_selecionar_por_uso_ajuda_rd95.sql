-- RD-95 · Agro › Áreas (/dashboard/agro/areas): a ação em lote "Selecionar por uso"
-- (botões "todas pastagem", "todas lavoura"…) estava sem "?". A auditoria 10/12 apontou
-- /agro/areas com campo/ação sem ajuda. Esta migration semeia a chave; a tela ganha o
-- <AjudaCampo chave="agro.areas.selecionar_por_uso"> em PR de tela (mesma PR).
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.areas.selecionar_por_uso',
   '/dashboard/agro/areas',
   'Agro',
   'Selecionar por uso',
   'Um atalho: cada botão marca de uma vez todas as áreas ativas daquele uso (pastagem, lavoura, reserva…), para você atribuí-las em lote a uma linha de negócio.',
   'Evita marcar área por área quando você quer alocar um grupo inteiro de uma vez; a seleção alimenta a atribuição em lote ao lado.',
   'Ex.: clicar em "todas pastagem" marca as 12 áreas de pastagem ativas de uma vez.',
   'Esperar que o botão já aloque: ele só MARCA as áreas; a alocação só acontece ao escolher a linha de negócio e confirmar.',
   'agro', 7, 'publicado')
ON CONFLICT (chave) DO NOTHING;
