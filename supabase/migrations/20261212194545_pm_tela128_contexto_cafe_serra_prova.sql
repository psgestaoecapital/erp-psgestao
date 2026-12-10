-- P&M · tela 128 (/dashboard/pm/briefings · painel de contexto do cliente) · req 4934fb45
-- "Contexto do cliente sempre puxado no briefing: kit da marca, histórico de jobs aprovados e
--  reprovados, datas comemorativas do segmento."
--
-- O painel de contexto (BriefingContexto.tsx, #6618) já existe e lê: kit da marca
-- (fn_pm_briefing_contexto → fn_agency_marca_ler), histórico de jobs aprovados/reprovados
-- (agency_jobs.aprovado_em_cliente / aprovacao_ajustes_*) e datas comemorativas do segmento
-- (fn_pm_datas_comemorativas). O requisito ficou PARCIAL ("falta prova de uso no DEMO") porque
-- na DEMO P&M NENHUM cliente REALISTA tinha as quatro seções ao mesmo tempo:
--   • "Café Serra Azul" (Alimentação) já tem kit da marca completo e recebe as datas comemorativas
--     gerais do trimestre, mas NÃO tinha nenhum job aprovado nem com ajustes do cliente;
--   • os únicos jobs com histórico de aprovação estavam no cliente de teste do bot, sem kit.
--
-- Esta migration é SÓ-DEMO: semeia 2 jobs de demonstração no cliente "Café Serra Azul" da empresa
-- DEMO P&M (b0700000-…-002) — um APROVADO pelo cliente e um com AJUSTES pedidos pelo cliente — para
-- o painel de contexto mostrar as quatro seções (kit, aprovados, reprovados, datas) num cliente real.
-- NÃO toca empresa de cliente real (guarda is_demo, fail-closed), NÃO altera job existente
-- (ids fixos + ON CONFLICT DO NOTHING) e é idempotente. Sem DDL de estrutura. Padrão provado na
-- migration 20261208000245 (tela 11, já em produção): INSERT-only de novos jobs — não repete o
-- backfill por UPDATE que o revisor barrou na #8406.

BEGIN;

DO $seed$
DECLARE
  v_comp uuid := 'b0700000-0000-4000-a000-000000000002';           -- DEMO P&M (Agência)
  v_cli  uuid := '9c62b44a-c827-48df-9ea4-1037d52909a0';           -- Café Serra Azul (Alimentação, já tem kit)
  v_j_ap uuid := 'b0700011-0000-4000-a000-0000000c5a01';           -- job aprovado pelo cliente
  v_j_aj uuid := 'b0700011-0000-4000-a000-0000000c5a02';           -- job com ajustes pedidos pelo cliente
BEGIN
  -- GUARDA SÓ-DEMO (fail-closed): só semeia se a empresa for DEMO.
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_comp AND is_demo IS TRUE) THEN
    RAISE NOTICE 'empresa % nao e DEMO — seed ignorado', v_comp;
    RETURN;
  END IF;

  -- Só semeia se o cliente-alvo existir na DEMO (fail-closed).
  IF NOT EXISTS (
        SELECT 1 FROM public.agency_clientes
         WHERE id = v_cli AND company_id = v_comp AND excluido_em IS NULL
      ) THEN
    RAISE NOTICE 'cliente % nao encontrado na DEMO % — seed ignorado', v_cli, v_comp;
    RETURN;
  END IF;

  -- job 1 · APROVADO pelo cliente (entra em "últimos aprovados" do painel de contexto)
  INSERT INTO public.agency_jobs (id, company_id, cliente_id, numero, titulo, descricao, status, valor_job,
      aprovacao_origem, aprovado_por_cliente, aprovado_em_cliente, decidido_em)
  VALUES (v_j_ap, v_comp, v_cli, 'JOB-DEMO-CSA1',
      'Post de boas-vindas ao inverno — aprovado pelo cliente',
      'Arte para o feed anunciando o cardápio de inverno. Aprovada pelo cliente sem ajustes.',
      'publicado', 900,
      'cliente', 'Cliente (Café Serra Azul)', now() - interval '6 days', now() - interval '6 days')
  ON CONFLICT (id) DO NOTHING;

  -- job 2 · cliente pediu AJUSTES (entra em "reprovados / com ajustes" do painel de contexto)
  INSERT INTO public.agency_jobs (id, company_id, cliente_id, numero, titulo, descricao, status, valor_job,
      aprovacao_origem, aprovacao_ajustes_texto, aprovacao_ajustes_em, decidido_em)
  VALUES (v_j_aj, v_comp, v_cli, 'JOB-DEMO-CSA2',
      'Cardápio de fim de ano — ajustes pedidos pelo cliente',
      'Peça com o cardápio especial de fim de ano. Cliente pediu ajustes antes de aprovar.',
      'em_producao', 1100,
      'cliente',
      'Deixar o nome dos pratos maior e destacar a opção sem lactose.', now() - interval '3 days',
      now() - interval '3 days')
  ON CONFLICT (id) DO NOTHING;

  -- Trilha no audit_log_global (idempotente): aprovação do cliente (job 1)
  INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  SELECT v_comp, NULL, NULL, 'agency_jobs', v_j_ap::text, 'job_aprovado_cliente',
    jsonb_build_object('status','em_aprovacao','titulo','Post de boas-vindas ao inverno — aprovado pelo cliente'),
    jsonb_build_object('status','publicado','origem','cliente','por','Cliente (Café Serra Azul)')
  WHERE NOT EXISTS (
        SELECT 1 FROM public.audit_log_global
         WHERE registro_id = v_j_ap::text AND acao = 'job_aprovado_cliente'
      );

  -- Trilha no audit_log_global (idempotente): ajustes do cliente (job 2)
  INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  SELECT v_comp, NULL, NULL, 'agency_jobs', v_j_aj::text, 'job_ajustes_cliente',
    jsonb_build_object('status','em_aprovacao','titulo','Cardápio de fim de ano — ajustes pedidos pelo cliente'),
    jsonb_build_object('status','em_producao','origem','cliente',
      'ajustes','Deixar o nome dos pratos maior e destacar a opção sem lactose.')
  WHERE NOT EXISTS (
        SELECT 1 FROM public.audit_log_global
         WHERE registro_id = v_j_aj::text AND acao = 'job_ajustes_cliente'
      );
END;
$seed$;

COMMIT;
