-- PM · Aprovação do cliente (tela 123) · req 2100bc4f "Aprovação multi-etapa com aprovador externo (cliente) sem
-- licença e lembrete de prazo." — Fatia: HISTÓRICO DE RODADAS (Code: desenvolvedor_5_g).
-- O fluxo público por token (fn_pm_job_aprovar_publico / fn_pm_job_solicitar_ajustes_publico) já REGISTRA cada
-- decisão do cliente em audit_log_global, mas a agência só via o ÚLTIMO estado (colunas do job). Esta fatia expõe
-- TODAS as rodadas (pedido de ajustes, aprovação, link gerado) para a agência, sem tocar o fluxo anon (zero regressão):
--   · fn_pm_job_aprovacao_historico(job): leitura das rodadas do audit_log_global, guardada pela empresa do job.
-- Aditiva. SECURITY DEFINER com guarda fn_agency_assert. Não altera as RPCs do cliente nem dado de cliente real.
-- Semente só na DEMO P&M (is_demo): 2 rodadas de ajustes num job com link, para a prova RD-38. Idempotente.

-- ── 1) Histórico das rodadas de aprovação de um job (para a agência) ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_pm_job_aprovacao_historico(p_job_id uuid)
RETURNS TABLE(acao text, por text, texto text, em timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_comp uuid;
BEGIN
  SELECT company_id INTO v_comp FROM public.agency_jobs WHERE id = p_job_id;
  IF v_comp IS NULL THEN
    RETURN;  -- job inexistente: nada a mostrar
  END IF;
  PERFORM public.fn_agency_assert(v_comp);  -- só a própria empresa lê o histórico

  RETURN QUERY
    SELECT a.acao,
           COALESCE(a.valor_novo->>'por', '')::text  AS por,
           COALESCE(a.valor_novo->>'ajustes', '')::text AS texto,
           a.created_at AS em
    FROM public.audit_log_global a
    WHERE a.company_id = v_comp
      AND a.tabela = 'agency_jobs'
      AND a.registro_id = p_job_id::text
      AND a.acao IN ('job_link_aprovacao_gerado', 'job_ajustes_cliente', 'job_aprovado_cliente')
    ORDER BY a.created_at;
END $$;
REVOKE ALL ON FUNCTION public.fn_pm_job_aprovacao_historico(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_aprovacao_historico(uuid) TO authenticated, service_role;

-- ── 2) Ajuda "?" (RD-95) do histórico de rodadas ──────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum) VALUES
  ('pm.aprovacao.historico', '/dashboard/pm/aprovacao', 'Aprovação do cliente', 'pm', 'publicado', 60,
   'Histórico de rodadas', 'Nada a preencher: lista cada rodada da aprovação (link enviado, ajustes pedidos, aprovação) com quem e quando.',
   'Mostra as idas e vindas com o cliente numa linha do tempo — quantas rodadas de ajuste houve até aprovar.',
   'Link enviado → Ajustes pedidos (2×) → Aprovado pelo cliente.',
   'Confundir a última decisão com a única: o histórico guarda todas as rodadas.')
ON CONFLICT (chave) DO NOTHING;

-- ── 3) Semente DEMO (prova RD-38): 2 rodadas de ajustes no job com link da DEMO P&M. Guardada por is_demo. ─────────
-- Não muda o status do job; só registra, no log, rodadas que a agência passa a ver no histórico. Idempotente
-- (marcada com origem 'semente_demo'; só insere se ainda não existir a marca naquele job).
INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo, created_at)
SELECT j.company_id, NULL, NULL, 'agency_jobs', j.id::text, 'job_ajustes_cliente',
       jsonb_build_object('status','em_aprovacao','titulo', j.titulo),
       jsonb_build_object('status','em_producao','origem','cliente','por','Cliente (link)',
                          'ajustes', r.texto, 'semente_demo', true),
       r.em
FROM public.agency_jobs j
JOIN public.companies c ON c.id = j.company_id AND c.is_demo = true
JOIN (VALUES
  ('Deixar a legenda mais curta e trocar a trilha sonora.', timestamptz '2026-12-03 02:10:00+00'),
  ('A chamada final ficou boa; só ajustar a cor do CTA para o tom da marca.', timestamptz '2026-12-03 15:40:00+00')
) AS r(texto, em) ON true
WHERE j.id = 'ec3df7a6-e7b6-4aad-afe3-79b01bfb68c2'
  AND NOT EXISTS (
    SELECT 1 FROM public.audit_log_global a
     WHERE a.registro_id = j.id::text AND a.acao = 'job_ajustes_cliente'
       AND (a.valor_novo->>'semente_demo')::boolean IS TRUE
  );
