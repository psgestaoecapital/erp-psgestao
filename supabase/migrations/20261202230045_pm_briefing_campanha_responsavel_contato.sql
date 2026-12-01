-- acfa5bf5 · P&M · banco (fatia 2): responsável e contato herdáveis em briefing e campanha
-- PRIORIDADE 08/10 — "Contato e responsável herdados": proposta/fee/briefing/job herdam o
-- contato e o responsável do cliente, já preenchidos e editáveis. agency_jobs e agency_clientes
-- já têm as colunas; aqui espelhamos para agency_briefings e agency_campanhas, que ainda não têm.
--
-- ADITIVO PURO. Colunas NULL, sem DEFAULT de dado e sem backfill.
-- RD PDOIS (msg a19c76aa, CEO 29/11, inviolável): zero impacto no que a Pdois preencheu.
--   - só ACRESCENTA coluna; nenhum UPDATE/DELETE/backfill em linha existente;
--   - coluna nova é NULL -> a tela mostra exatamente o mesmo de hoje;
--   - regra "herda na criação" vale só para registro criado DEPOIS do merge (feito no wiring/tela).
-- Idempotente (IF NOT EXISTS). RLS já ativa e por company_id nas duas tabelas; grants inalterados.

ALTER TABLE public.agency_briefings
  ADD COLUMN IF NOT EXISTS responsavel_id uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS contato text;

ALTER TABLE public.agency_campanhas
  ADD COLUMN IF NOT EXISTS responsavel_id uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS contato text;

COMMENT ON COLUMN public.agency_briefings.responsavel_id IS 'Responsável herdado do cliente da agência (agency_clientes.responsavel_id; fallback vendedor do cadastro geral). Preenchido na criação, editável. acfa5bf5';
COMMENT ON COLUMN public.agency_briefings.contato IS 'Contato herdado do cliente da agência. Preenchido na criação, editável. acfa5bf5';
COMMENT ON COLUMN public.agency_campanhas.responsavel_id IS 'Responsável herdado do cliente da agência (agency_clientes.responsavel_id; fallback vendedor do cadastro geral). Preenchido na criação, editável. acfa5bf5';
COMMENT ON COLUMN public.agency_campanhas.contato IS 'Contato herdado do cliente da agência. Preenchido na criação, editável. acfa5bf5';
