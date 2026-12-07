-- P&M · Tela 16 · Cobrança por Etapa — SEED SÓ-DEMO (requisito 9eaa98cd)
--
-- Objetivo: a DEMO P&M (b0700000-0000-4000-a000-000000000002) tem hoje 0 linha em
-- agency_cobranca_etapa, então a tela 16 abre vazia na prova. Esta migration semeia UMA
-- cobrança por etapa de exemplo, para a tela mostrar o fluxo e a auditoria conferir no dado.
--
-- SÓ-DEMO (CEO 21/11): TODA escrita abaixo é guardada por companies.is_demo = true E pelo id
-- fixo da DEMO P&M. Nunca toca empresa real nem dado da Pdois (regra Pdois 00). 100% ADITIVO:
-- só INSERT de linha NOVA em tabela já existente; nenhum UPDATE/DELETE/backfill de linha antiga.
-- Idempotente: se a etapa escolhida já tiver cobrança viva, não cria outra (índice único +
-- guarda NOT EXISTS). Resolve job/etapa dinamicamente, então sobrevive ao fn_demo_reset.
--
-- Fronteira financeira (CEO/Eng. Chefe): a P&M só registra a cobrança vinculada à etapa e
-- emite o evento; o TÍTULO a receber é da GE (fn_receber_criar_com_parcelas_v2), que gateia pelo
-- plano v15_gestao_empresarial_pro. A DEMO P&M hoje tem só o plano v15_pm_grande (sem a GE),
-- então a cobrança nasce com ge_estado = 'sem_modulo_ge' e receber_id = NULL — exatamente o que
-- a RPC fn_agency_cobranca_etapa_gerar devolve nesse caso (provado em ROLLBACK no corpo da PR).

DO $$
DECLARE
  v_company   constant uuid := 'b0700000-0000-4000-a000-000000000002';
  v_is_demo   boolean;
  v_tem_ge    boolean;
  v_uid       uuid;
  v_job       uuid;
  v_etapa     uuid;
  v_cli       uuid;
  v_job_tit   text;
  v_job_num   text;
  v_venc      date := (now()::date + 15);
  v_id        uuid;
BEGIN
  -- GUARDA 1: só a empresa DEMO P&M, e só se for mesmo DEMO.
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_company;
  IF NOT COALESCE(v_is_demo, false) THEN
    RAISE NOTICE 'seed cobranca-etapa ignorado: % nao e empresa DEMO', v_company;
    RETURN;
  END IF;

  -- GUARDA 2 (idempotência): se a DEMO já tem qualquer cobrança por etapa, não semeia de novo.
  IF EXISTS (SELECT 1 FROM public.agency_cobranca_etapa WHERE company_id = v_company) THEN
    RAISE NOTICE 'seed cobranca-etapa ignorado: DEMO % ja possui cobranca(s)', v_company;
    RETURN;
  END IF;

  -- estado do módulo GE desta DEMO (para gravar ge_estado honesto, como faz a RPC viva)
  v_tem_ge := EXISTS (SELECT 1 FROM public.tenant_subscriptions
                       WHERE company_id = v_company
                         AND plan_id = 'v15_gestao_empresarial_pro' AND status = 'active');

  -- usuário DEMO (adm/acesso_total) para o rastro lancado_por (RD-98)
  SELECT uc.user_id INTO v_uid
    FROM public.user_companies uc
    JOIN public.users u ON u.id = uc.user_id
   WHERE uc.company_id = v_company AND u.role IN ('adm','acesso_total')
   ORDER BY uc.user_id
   LIMIT 1;

  -- escolhe UMA etapa de um job real da DEMO, cujo cliente tenha vínculo com a GE,
  -- que ainda não tenha cobrança viva. Determinístico (ORDER BY) e idempotente (NOT EXISTS).
  SELECT e.id, j.id, j.cliente_id, j.titulo, j.numero
    INTO v_etapa, v_job, v_cli, v_job_tit, v_job_num
    FROM public.agency_job_etapa e
    JOIN public.agency_jobs j
      ON j.id = e.job_id AND j.company_id = v_company AND j.excluido_em IS NULL
    JOIN public.agency_clientes ac
      ON ac.id = j.cliente_id AND ac.company_id = v_company AND ac.erp_cliente_id IS NOT NULL
   WHERE e.company_id = v_company
     AND NOT EXISTS (
       SELECT 1 FROM public.agency_cobranca_etapa ce
        WHERE ce.job_etapa_id = e.id AND ce.status <> 'estornada')
   ORDER BY j.numero, e.id
   LIMIT 1;

  IF v_etapa IS NULL THEN
    RAISE NOTICE 'seed cobranca-etapa ignorado: sem etapa elegivel (ja semeado ou sem job/cliente-GE na DEMO)';
    RETURN;
  END IF;

  INSERT INTO public.agency_cobranca_etapa
    (company_id, job_id, job_etapa_id, cliente_id, descricao, valor, vencimento, competencia,
     status, receber_id, ge_estado, lancado_por)
  VALUES
    (v_company, v_job, v_etapa, v_cli,
     format('P&M · %s · cobrança da etapa (exemplo DEMO)',
            COALESCE(NULLIF(btrim(v_job_tit), ''), v_job_num, 'Job')),
     1500.00, v_venc, date_trunc('month', v_venc)::date,
     'lancada', NULL,
     CASE WHEN v_tem_ge THEN 'pendente' ELSE 'sem_modulo_ge' END,
     v_uid)
  RETURNING id INTO v_id;

  -- rastro de auditoria (RD-98), igual ao da RPC viva
  IF v_uid IS NOT NULL THEN
    INSERT INTO public.audit_log_global
      (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES
      (v_company, v_uid, COALESCE((SELECT email FROM public.users WHERE id = v_uid), ''),
       'agency_cobranca_etapa', v_id::text, 'cobranca_etapa_seed_demo', NULL,
       jsonb_build_object('job_etapa_id', v_etapa, 'valor', 1500.00,
                          'vencimento', v_venc, 'origem', 'seed_so_demo_tela16'));
  END IF;

  RAISE NOTICE 'seed cobranca-etapa DEMO ok: id=% job=% etapa=% ge=%',
    v_id, v_job_num, v_etapa, (CASE WHEN v_tem_ge THEN 'pendente' ELSE 'sem_modulo_ge' END);
END $$;
