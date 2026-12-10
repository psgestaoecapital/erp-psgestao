-- P&M · tela 126 (Leads) · req e4923987 · SÓ-DEMO — prova do formulário público de lead na DEMO P&M
--
-- Prova do requisito e4923987 (formulário público que cria lead com origem 'formulario'): deixa 1 LINK ATIVO
-- na DEMO P&M e 1 LEAD criado pelo próprio endpoint público fn_pm_lead_form_submeter (como se alguém tivesse
-- preenchido a página /p/lead/[token]). Usa as funções já em produção (token_gerar/submeter); nada de novo.
--
-- SÓ-DEMO: toda escrita é guardada por companies.is_demo = true e pelo id fixo da DEMO P&M
-- (b0700000-0000-4000-a000-000000000002). Idempotente (re-roda sem duplicar). Nenhum dado de cliente real.

DO $do$
DECLARE
  v_demo   uuid := 'b0700000-0000-4000-a000-000000000002';
  v_token  text := md5('demo-pm-lead-form-token-e4923987');  -- 32 hex, determinístico (reprodutível)
  v_tid    uuid;
  v_r      jsonb;
BEGIN
  -- Backstop SÓ-DEMO: só age se a empresa existir e for DEMO.
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_demo AND is_demo = true) THEN
    RAISE NOTICE 'DEMO P&M ausente ou não-demo; seed ignorado.';
    RETURN;
  END IF;

  -- 1) Link ATIVO (idempotente pelo token determinístico) ------------------------------------------------
  INSERT INTO public.agency_lead_form_token (company_id, token, ativo, limite_hora, rotulo)
  VALUES (v_demo, v_token, true, 20, 'Campanha de exemplo (DEMO)')
  ON CONFLICT (token) DO UPDATE SET ativo = true
  RETURNING id INTO v_tid;

  -- 2) Lead criado pelo endpoint público, só se ainda não houver lead de formulário vindo deste token -----
  IF NOT EXISTS (
    SELECT 1 FROM public.agency_lead_form_submissao s WHERE s.token_id = v_tid
  ) THEN
    v_r := public.fn_pm_lead_form_submeter(
      v_token,
      'Marina Exemplo',
      'marina.exemplo@demo.local',
      '(11) 90000-0000',
      'Loja Exemplo ME',
      'Vi o anúncio e quero um orçamento de social media.'
    );
    RAISE NOTICE 'fn_pm_lead_form_submeter → %', v_r;
  END IF;
END
$do$;
