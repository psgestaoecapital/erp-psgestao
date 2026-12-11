-- P&M · tela 11 (Aprovação Cliente) · req c3e03273 / e975cb2f · SÓ-DEMO · /dashboard/pm/aprovacao
--
-- O front do lembrete automático de aprovação já está na main (#8498: painel de lembretes + prazo + vencimento,
-- backend fn_pm_aprovacao_lembrete_gerar #8253). Mas a DEMO P&M tinha 9 jobs em_aprovacao e NENHUM com
-- aprovacao_prazo — então o painel de lembretes e os selos de vencimento apareciam vazios e a prova do requisito
-- ("Aprovação por link com prazo, lembrete e vencimento") não aparecia na tela.
--
-- Esta migration SÓ-DEMO semeia o prazo de aprovação em 3 jobs em_aprovacao da DEMO P&M (is_demo=true, id
-- b0700000-0000-4000-a000-000000000002), em estados relativos à data do deploy para cobrir os três casos da tela:
--   1) prazo no próximo dia útil  → entra na janela de 1 dia útil → fn_pm_aprovacao_lembrete_gerar gera o aviso;
--   2) prazo = hoje               → selo "vence hoje" no cartão do job;
--   3) prazo = hoje + 3           → selo "aprovar até / vence em 3 dias".
-- Também preenche aprovacao_token (quando nulo) para o estado honesto "link já enviado ao cliente" que o lembrete exige.
--
-- Segurança: escreve APENAS na empresa DEMO (guarda company_id = id da DEMO, que é is_demo=true), nunca em dado de
-- cliente real. ADITIVA (só preenche onde está nulo) e IDEMPOTENTE (só semeia na primeira vez, quando a DEMO ainda
-- não tem nenhum prazo de aprovação). Atualiza somente aprovacao_prazo e aprovacao_token — colunas que NÃO disparam
-- nenhum gatilho de agency_jobs (os gatilhos são de status / data_prazo / busca_texto), então roda sem sessão no
-- deploy-migrations sem risco de abortar (lição das #8246/#8406).

DO $$
DECLARE
  v_company uuid := 'b0700000-0000-4000-a000-000000000002';
  v_hoje    date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF EXISTS (SELECT 1 FROM public.companies WHERE id = v_company AND is_demo)
     AND NOT EXISTS (
       SELECT 1 FROM public.agency_jobs
        WHERE company_id = v_company AND excluido_em IS NULL
          AND status = 'em_aprovacao' AND aprovacao_prazo IS NOT NULL
     ) THEN
    WITH alvo AS (
      SELECT id, row_number() OVER (ORDER BY created_at DESC, id) AS rn
        FROM public.agency_jobs
       WHERE company_id = v_company AND excluido_em IS NULL
         AND status = 'em_aprovacao' AND aprovacao_prazo IS NULL
       ORDER BY created_at DESC, id
       LIMIT 3
    )
    UPDATE public.agency_jobs j
       SET aprovacao_prazo = CASE a.rn
             WHEN 1 THEN public.fn_proximo_dia_util(v_hoje + 1)
             WHEN 2 THEN v_hoje
             ELSE v_hoje + 3
           END,
           aprovacao_token = COALESCE(j.aprovacao_token, 'demo-' || replace(j.id::text, '-', ''))
      FROM alvo a
     WHERE j.id = a.id
       AND j.company_id = v_company;   -- reforço da guarda DEMO
  END IF;
END $$;
