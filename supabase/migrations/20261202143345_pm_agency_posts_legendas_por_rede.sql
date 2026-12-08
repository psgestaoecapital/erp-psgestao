-- P&M · Legenda por rede (PRIORIDADE 04/07): guarda a legenda gerada por rede no post do planejamento.
-- Aditivo: coluna nova em agency_posts (RLS da tabela já existe — por company_id, migration 20261003120000).
-- Formato: { "instagram": {"texto": "...", "hashtags": "#..."}, "linkedin": {...}, ... }. A legenda única existente
-- (agency_posts.legenda/hashtags) continua valendo; esta coluna é por rede, editável antes da aprovação.
-- CHECK inline no ADD COLUMN IF NOT EXISTS → idempotente (recorrência pula a coluna já existente).
ALTER TABLE public.agency_posts
  ADD COLUMN IF NOT EXISTS legendas_por_rede jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(legendas_por_rede) = 'object');
COMMENT ON COLUMN public.agency_posts.legendas_por_rede IS
  'P&M · Legendas geradas por rede (chave = rede da lista da empresa): {rede: {texto, hashtags}}. Editável antes da aprovação.';
