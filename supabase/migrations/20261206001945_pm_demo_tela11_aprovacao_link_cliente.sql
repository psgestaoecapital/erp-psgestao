-- P&M · tela 11 (/dashboard/pm/aprovacao) · req bfc7dc73 "Aprovar job por link do cliente (trilha LGPD)".
-- O código do link público já existe (/p/aprovacao/[token], consentimento, hash, audit_log) e as RPCs estão vivas,
-- mas o requisito ficou PARCIAL na auditoria porque a DEMO P&M não tinha NENHUM job com aprovacao_token nem nenhuma
-- aprovação de cliente — então a funcionalidade não aparecia com dado na DEMO.
--
-- Esta migration é SÓ-DEMO: semeia 3 jobs de demonstração na empresa DEMO P&M (b0700000-…-002), um por estado do
-- fluxo, para a tela mostrar o recurso funcionando. NÃO toca empresa de cliente real (guarda is_demo, fail-closed) e
-- NÃO altera job existente (ids fixos + ON CONFLICT DO NOTHING). Idempotente.
--   job 1: 'em_aprovacao' com link gerado (aguardando o cliente) → dá para abrir /p/aprovacao/<token> e aprovar;
--   job 2: 'publicado' aprovado PELO CLIENTE (aprovacao_origem='cliente') + trilha LGPD + audit_log_global;
--   job 3: 'em_producao' com AJUSTES pedidos pelo cliente + trilha + audit_log_global.
-- As provas (gerar link, aprovar pelo link, pedir ajustes) rodam as RPCs VIVAS sobre o job 1 — ver corpo do PR.

BEGIN;

DO $seed$
DECLARE
  v_comp uuid := 'b0700000-0000-4000-a000-000000000002';
  v_cli  uuid := '975cd2f2-e7f3-47a4-9be3-440e2c12d85e';  -- cliente DEMO P&M
  v_j1   uuid := 'b0700011-0000-4000-a000-000000000001';
  v_j2   uuid := 'b0700011-0000-4000-a000-000000000002';
  v_j3   uuid := 'b0700011-0000-4000-a000-000000000003';
  v_t1   text := 'demo_bfc7dc73_aprov_link_aguardando_cliente_0001';
  v_t2   text := 'demo_bfc7dc73_aprov_link_aprovado_cliente_0002';
  v_t3   text := 'demo_bfc7dc73_aprov_link_ajustes_cliente_0003';
BEGIN
  -- GUARDA SÓ-DEMO (fail-closed): só semeia se a empresa for DEMO.
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = v_comp AND is_demo IS TRUE) THEN
    RAISE NOTICE 'empresa % nao e DEMO — seed ignorado', v_comp;
    RETURN;
  END IF;

  -- job 1 · link gerado, aguardando o cliente aprovar
  INSERT INTO agency_jobs (id, company_id, cliente_id, numero, titulo, descricao, status, valor_job,
      aprovacao_token, aprovacao_token_em)
  VALUES (v_j1, v_comp, v_cli, 'JOB-DEMO-AC1', 'Arte do post — aguardando aprovação do cliente',
      'Peça para feed do Instagram. Link de aprovação enviado ao cliente; aguardando o aceite.',
      'em_aprovacao', 1200,
      v_t1, now())
  ON CONFLICT (id) DO NOTHING;

  -- job 2 · aprovado PELO CLIENTE pelo link (trilha LGPD completa)
  INSERT INTO agency_jobs (id, company_id, cliente_id, numero, titulo, descricao, status, valor_job,
      aprovacao_token, aprovacao_token_em, aprovacao_origem, aprovado_por_cliente, aprovado_em_cliente,
      aprovacao_ip, aprovacao_user_agent, decidido_em)
  VALUES (v_j2, v_comp, v_cli, 'JOB-DEMO-AC2', 'Vídeo reels — aprovado pelo cliente',
      'Reels de 15s para campanha de fim de ano. Aprovado pelo cliente pelo link.',
      'publicado', 2500,
      v_t2, now() - interval '2 days', 'cliente', 'Cliente (link)', now() - interval '1 day',
      '203.0.113.9', 'Mozilla/5.0 (iPhone; demo)', now() - interval '1 day')
  ON CONFLICT (id) DO NOTHING;

  -- job 3 · cliente pediu AJUSTES pelo link
  INSERT INTO agency_jobs (id, company_id, cliente_id, numero, titulo, descricao, status, valor_job,
      aprovacao_token, aprovacao_token_em, aprovacao_origem, aprovacao_ajustes_texto, aprovacao_ajustes_em,
      aprovacao_ip, aprovacao_user_agent, decidido_em)
  VALUES (v_j3, v_comp, v_cli, 'JOB-DEMO-AC3', 'Banner do site — ajustes pedidos pelo cliente',
      'Banner topo do site. Cliente pediu ajustes pelo link.',
      'em_producao', 800,
      v_t3, now() - interval '3 days', 'cliente',
      'Deixar a logo maior e trocar a cor do botão para o verde da marca.', now() - interval '2 days',
      '203.0.113.9', 'Mozilla/5.0 (Android; demo)', now() - interval '2 days')
  ON CONFLICT (id) DO NOTHING;

  -- trilha em audit_log_global (idempotente): aprovação do cliente (job 2)
  INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  SELECT v_comp, NULL, NULL, 'agency_jobs', v_j2::text, 'job_aprovado_cliente',
    jsonb_build_object('status','em_aprovacao','titulo','Vídeo reels — aprovado pelo cliente'),
    jsonb_build_object('status','publicado','origem','cliente','por','Cliente (link)','user_agent','Mozilla/5.0 (iPhone; demo)')
  WHERE NOT EXISTS (SELECT 1 FROM public.audit_log_global WHERE registro_id = v_j2::text AND acao = 'job_aprovado_cliente');

  -- trilha em audit_log_global (idempotente): ajustes do cliente (job 3)
  INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  SELECT v_comp, NULL, NULL, 'agency_jobs', v_j3::text, 'job_ajustes_cliente',
    jsonb_build_object('status','em_aprovacao','titulo','Banner do site — ajustes pedidos pelo cliente'),
    jsonb_build_object('status','em_producao','origem','cliente','por','Cliente (link)',
      'ajustes','Deixar a logo maior e trocar a cor do botão para o verde da marca.')
  WHERE NOT EXISTS (SELECT 1 FROM public.audit_log_global WHERE registro_id = v_j3::text AND acao = 'job_ajustes_cliente');
END;
$seed$;

COMMIT;
