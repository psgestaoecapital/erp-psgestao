-- RD-95 · Agro › Manejo de Pasto (/dashboard/agro/pasto): a auditoria de 10/12 apontou a
-- tela com indicador sem "?". O indicador de topo "Taxa de lotação geral" (UA/ha e % da
-- capacidade) não tinha ajuda. Esta migration semeia a chave; a mesma PR de tela adiciona o
-- <AjudaCampo chave="agro.pasto.taxa_lotacao">.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.pasto.taxa_lotacao',
   '/dashboard/agro/pasto',
   'Agro',
   'Taxa de lotação geral',
   'Nada a preencher: é o resultado. Mostra quantas UA (unidades animal) a fazenda carrega por hectare e o quanto isso representa da capacidade de suporte dos pastos.',
   'Diz se o pasto está folgado, no ponto ou superlotado — base para decidir entrada/saída de lote, descanso e ajuste de capacidade antes de degradar a forrageira.',
   'Ex.: 1,8 UA/ha com capacidade 2,0 → 90% da capacidade (no limite; planeje a saída do próximo lote).',
   'Confiar no número com UA ainda em valores padrão: confirme as UA por categoria com seu técnico, senão a taxa não reflete a fazenda.',
   'agro', 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
