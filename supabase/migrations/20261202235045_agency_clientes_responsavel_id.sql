-- P&M · Contato e responsável herdados (acfa5bf5) — FATIA BANCO
-- Decisão do Eng. Chefe (msg f9e1e262, item 1): a agência passa a ter um
-- responsável próprio por cliente. A fonte é agency_clientes.responsavel_id;
-- quando nulo, a leitura cai em erp_clientes.vendedor_id do cadastro geral
-- ligado (erp_cliente_id). A herança para briefing/job novo fica na fatia TELA.
--
-- ADITIVA: só ACRESCENTA coluna/constraint. Nenhum UPDATE/DELETE em linha de
-- cliente real. A semeadura abaixo atinge SOMENTE a empresa DEMO P&M.
--
-- REGRA PDOIS (msg a19c76aa, company_id 36b69d77-b4ea-414b-8519-2ff6621c8de7):
-- coluna nova é NULL (não muda o que a tela mostra hoje) e a semeadura exclui a
-- Pdois. Prova BEGIN/ROLLBACK na DEMO antes do PR:
--   demo_seeded=4156 demo_total=4156 | pdois_hash_igual=t | pdois_responsavel_setados=0
-- (coluna nula + seed DEMO-only = zero impacto no que a Pdois preencheu).

-- 1) Coluna nova, nula, FK para users (idempotente)
ALTER TABLE public.agency_clientes
  ADD COLUMN IF NOT EXISTS responsavel_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.agency_clientes'::regclass
      AND conname  = 'agency_clientes_responsavel_id_fkey'
  ) THEN
    ALTER TABLE public.agency_clientes
      ADD CONSTRAINT agency_clientes_responsavel_id_fkey
      FOREIGN KEY (responsavel_id) REFERENCES public.users(id) ON DELETE SET NULL;
  END IF;
END $$;

COMMENT ON COLUMN public.agency_clientes.responsavel_id IS
  'Responsável da agência pelo cliente (FK users). Fonte da herança de responsável em briefing/job novos; quando nulo, a leitura cai em erp_clientes.vendedor_id do cadastro geral ligado (erp_cliente_id).';

-- 2) Semeadura SOMENTE da DEMO P&M (b0700000-0000-4000-a000-000000000002).
--    Idempotente (só onde ainda está nulo). NUNCA toca empresa real.
UPDATE public.agency_clientes
   SET responsavel_id = '4a3b3c86-e1a0-412c-9d0b-ac22f35c2abb'  -- usuário "Administrador" da DEMO P&M (agency_equipe)
 WHERE company_id = 'b0700000-0000-4000-a000-000000000002'
   AND responsavel_id IS NULL;
