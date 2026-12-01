-- Z2 06/06 (CEO 28/11) — demonstrabilidade do sinal "fees no vermelho" no BI da Agência (rota /dashboard/pm).
-- A fn_pm_fee_sinal e a KPI "Fees no vermelho (margem < meta)" já estão em produção, mas a DEMO P&M não tinha
-- nenhum fee deficitário, então a KPI mostrava sempre 0 e o caminho vermelho não era demonstrável.
-- Este seed cria 1 job no mês corrente sob um fee recorrente ativo da DEMO, com custo de horas que derruba a
-- margem do fee abaixo da meta (receita 1800 - custo 1600 = margem 200 -> 11,1% < 20% = vermelho).
--
-- SÓ-DEMO: toda escrita é guardada por companies.is_demo = true e pelo id canônico da DEMO P&M
-- (b0700000-0000-4000-a000-000000000002). Aditivo e idempotente (ids fixos, ON CONFLICT). Não cria estrutura,
-- não toca dado de cliente real, não move dinheiro. custo_total do apontamento é coluna GERADA (horas x custo_hora).
--
-- Prova RD-38 (BEGIN/ROLLBACK em produção, antes deste arquivo):
--   ANTES : fn_pm_fee_sinal(DEMO).resumo = {verde:6, vermelho:0}
--   DEPOIS: fn_pm_fee_sinal(DEMO).resumo = {verde:5, vermelho:1};
--           fee alvo = {receita:1800, custo_real:1600, margem:200, margem_pct:0.1111, sinal:"vermelho", n_jobs:1}
DO $$
DECLARE
  v_company uuid := 'b0700000-0000-4000-a000-000000000002';  -- DEMO P&M
  v_fee     uuid := '10596276-3625-4440-8ba1-20d689e0e37e';  -- fee recorrente ativo (fee_mensal 1800)
  v_cliente uuid := '849c2360-501e-4e62-b4d9-879531a5d0ab';  -- cliente do fee
  v_user    uuid := '74cf7dfa-4af5-4ef5-bd58-6a2166ea4cfa';  -- colaborador DEMO com apontamentos
  v_job     uuid := 'b0700f00-0000-4000-a000-00000000fee1';
  v_ts      uuid := 'b0700f00-0000-4000-a000-00000000fee2';
  v_dia     date := (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')) + interval '5 days')::date;
BEGIN
  -- guarda SÓ-DEMO: só executa em empresa DEMO
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_company AND c.is_demo IS TRUE) THEN
    RAISE NOTICE 'empresa % não é DEMO — seed ignorado', v_company;
    RETURN;
  END IF;

  -- o fee alvo precisa existir, ser recorrente e ativo (senão não há o que demonstrar)
  IF NOT EXISTS (
    SELECT 1 FROM public.agency_contratos ct
     WHERE ct.id = v_fee AND ct.company_id = v_company
       AND ct.tipo = 'recorrente' AND ct.status = 'ativo'
  ) THEN
    RAISE NOTICE 'fee % ausente ou inativo na DEMO — seed ignorado', v_fee;
    RETURN;
  END IF;

  -- job de demonstração sob o fee, no mês corrente
  INSERT INTO public.agency_jobs
    (id, company_id, cliente_id, contrato_id, titulo, descricao, status, valor_job, created_at, updated_at)
  VALUES
    (v_job, v_company, v_cliente, v_fee,
     'DEMO · Job do fee (demonstra sinal vermelho)',
     'Seed de demonstração: o custo das horas acima da meta derruba a margem do fee para o vermelho.',
     'em_producao', 0, (v_dia::timestamptz), now())
  ON CONFLICT (id) DO UPDATE
    SET company_id  = EXCLUDED.company_id,
        cliente_id  = EXCLUDED.cliente_id,
        contrato_id = EXCLUDED.contrato_id,
        status      = EXCLUDED.status,
        created_at  = EXCLUDED.created_at,
        updated_at  = now(),
        excluido_em = NULL;

  -- apontamento de horas com custo (custo_total gerado = 20h x 80 = 1600)
  INSERT INTO public.agency_timesheet
    (id, company_id, job_id, user_id, cliente_id, data, horas, custo_hora, etapa_tipo, descricao, origem, confianca, aprovado)
  VALUES
    (v_ts, v_company, v_job, v_user, v_cliente, v_dia, 20, 80, 'job',
     'Horas de demonstração (fee deficitário)', 'manual', 'alta', true)
  ON CONFLICT (id) DO UPDATE
    SET company_id  = EXCLUDED.company_id,
        job_id      = EXCLUDED.job_id,
        cliente_id  = EXCLUDED.cliente_id,
        data        = EXCLUDED.data,
        horas       = EXCLUDED.horas,
        custo_hora  = EXCLUDED.custo_hora,
        etapa_tipo  = EXCLUDED.etapa_tipo,
        aprovado    = EXCLUDED.aprovado,
        excluido_em = NULL;
END $$;
