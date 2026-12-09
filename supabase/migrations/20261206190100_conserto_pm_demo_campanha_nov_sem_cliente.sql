-- conserto-main · pm · DEMO P&M (b0700000-...0002)
-- SÓ-DEMO · idempotente · UPDATE-only em dado de DEMONSTRAÇÃO (nunca empresa real)
--
-- Problema (portão vermelho 04/12 22:57, run 47431344006):
--   A migration 20261204190545_pm_tela135_seed_tempo_padrao_demo semeia 5 jobs
--   históricos ("Post feed — campanha novembro #1..#5", status 'concluida') para dar
--   amostra ao tempo-padrão (tela 135), mas INSERE sem cliente_id. Esses jobs passam a
--   aparecer na Pauta (fn_pauta_listar) com cliente = null e quebram a aceitação @pos:
--     e2e/jornadas/aceitacao/pm-demo-pauta.spec.ts:47 ("todo job da página tem cliente")
--     e2e/jornadas/aceitacao/pm-c-fluxo-job.spec.ts (Pauta não renderiza o job alvo)
--   Nenhuma relação com a PR do SHA que falhou (#7215, DRE financeiro): é dado de DEMO.
--
-- Conserto: atribui um cliente de DEMONSTRAÇÃO existente ("Café Serra Azul") aos 5 jobs.
--   Um job de P&M real sempre tem cliente; esta é a correção honesta do dado, sem tocar
--   em nenhuma verificação de teste.
--
-- Segurança:
--  * Guardada por companies.is_demo = true (nunca empresa real / agência piloto).
--  * Alvo preso aos 5 ids-semente (b0730135-...0001..0005) E cliente_id IS NULL.
--  * UPDATE de cliente_id só dispara trg_agency_jobs_busca_texto (rebuild de busca_texto);
--    os gatilhos de status/bot disparam apenas em UPDATE OF status (não aqui).
--  * Idempotente: re-rodar não altera nada (WHERE cliente_id IS NULL); se os jobs não
--    existirem (ambiente sem a 20261204190545), é no-op.
--
-- Prova RD-38 (produção, antes = 5, depois = 0 jobs de DEMO sem cliente):
--   SELECT count(*) FROM agency_jobs
--    WHERE company_id='b0700000-0000-4000-a000-000000000002'
--      AND excluido_em IS NULL AND cliente_id IS NULL;   -- antes: 5  → depois: 0

DO $$
DECLARE
  v_company constant uuid := 'b0700000-0000-4000-a000-000000000002'; -- DEMO P&M
  v_cliente constant uuid := '9c62b44a-c827-48df-9ea4-1037d52909a0'; -- "Café Serra Azul" (DEMO)
  v_is_demo boolean;
BEGIN
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_company;
  IF NOT COALESCE(v_is_demo, false) THEN
    RAISE NOTICE 'empresa % não é DEMO; conserto de cliente ignorado', v_company;
    RETURN;
  END IF;

  -- só atribui se o cliente de demonstração existe nesta DEMO
  IF NOT EXISTS (SELECT 1 FROM public.agency_clientes c WHERE c.id = v_cliente AND c.company_id = v_company) THEN
    RAISE NOTICE 'cliente de demonstração % ausente na DEMO %; conserto ignorado', v_cliente, v_company;
    RETURN;
  END IF;

  UPDATE public.agency_jobs j
     SET cliente_id = v_cliente
   WHERE j.company_id = v_company
     AND j.cliente_id IS NULL
     AND j.id IN (
       'b0730135-0000-4000-a000-000000000001',
       'b0730135-0000-4000-a000-000000000002',
       'b0730135-0000-4000-a000-000000000003',
       'b0730135-0000-4000-a000-000000000004',
       'b0730135-0000-4000-a000-000000000005');
END $$;
