-- PP3 (CEO 29/11) — gravador da nota do padrão de tela medido no navegador.
-- O spec Playwright mede os 6 critérios do RD-106 em cada rota de /dashboard/pm/* e /dashboard/producao na DEMO P&M e
-- chama esta RPC para gravar a nota em erp_auditor_matriz_resultados (mesmo formato que fn_codes_qualidade_vertical lê),
-- para o gráfico "Qualidade por vertical" atualizar. Caminho SEM custo de IA (nenhum request_id_insight / chamada paga).
-- Tabela de operação interna (matriz do auditor), sem dado de cliente. Guarda: service_role ou PS admin (igual à leitura).

CREATE OR REPLACE FUNCTION public.fn_pp3_padrao_registrar(
  p_area_id    text,
  p_company_id uuid,
  p_resultados jsonb,  -- array de { rota_base, rota_completa, modulo_id?, modulo_nome?, screen_id?, score_pct, bugs?[], proximo_passo?, tempo_segundos? }
  p_observacao text DEFAULT 'PP3 padrão de tela (medido no navegador)'
)
RETURNS TABLE(run_id bigint, total integer, media numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_run   bigint;
  v_total integer;
  v_media numeric;
  v_ok    integer;
  v_bug   integer;
BEGIN
  -- Mesma guarda da fn_codes_qualidade_vertical: só service_role (runner da aceitação) ou PS admin gravam.
  IF NOT (auth.role() = 'service_role' OR public.fn_eh_ps_admin()) THEN
    RAISE EXCEPTION 'sem permissão para gravar o padrão de tela' USING ERRCODE = '42501';
  END IF;
  -- Confere o acesso à empresa do registro (service_role/sistema: auth.uid() NULL → fn__guarda_empresa é no-op;
  -- PS admin logado: só grava na empresa a que tem acesso). Grava só na matriz interna do auditor, sem dado de cliente.
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_resultados IS NULL OR jsonb_typeof(p_resultados) <> 'array' THEN
    RAISE EXCEPTION 'p_resultados deve ser um array jsonb';
  END IF;

  SELECT count(*)::int,
         round(avg((e->>'score_pct')::numeric), 0),
         count(*) FILTER (WHERE (e->>'score_pct')::int >= 95)::int,
         count(*) FILTER (WHERE (e->>'score_pct')::int <  95)::int
    INTO v_total, v_media, v_ok, v_bug
  FROM jsonb_array_elements(p_resultados) e
  WHERE (e->>'score_pct') IS NOT NULL;

  IF COALESCE(v_total, 0) = 0 THEN
    RAISE EXCEPTION 'p_resultados sem nenhum score_pct válido';
  END IF;

  INSERT INTO public.erp_auditor_matriz_runs
    (area_id, company_id, modo, status, trigger_origin, iniciado_em, concluido_em,
     total_modulos, resultados_ok, resultados_com_bug, score_medio, observacao, custo_estimado_usd)
  VALUES
    (p_area_id, p_company_id, 'padrao_tela', 'concluido', 'pp3', now(), now(),
     v_total, v_ok, v_bug, v_media, p_observacao, 0)
  RETURNING id INTO v_run;

  INSERT INTO public.erp_auditor_matriz_resultados
    (run_id, modulo_id, modulo_nome, rota_base, rota_completa, screen_id,
     t0_dispatch, status, consultado_em, score_pct, bugs_detectados, proximo_passo, tempo_decorrido_segundos)
  SELECT
    v_run,
    COALESCE(NULLIF(e->>'modulo_id', ''), e->>'rota_base'),
    NULLIF(e->>'modulo_nome', ''),
    e->>'rota_base',
    e->>'rota_completa',
    NULLIF(e->>'screen_id', ''),
    now(), 'completo', now(),
    (e->>'score_pct')::int,
    CASE WHEN jsonb_typeof(e->'bugs') = 'array'
         THEN ARRAY(SELECT jsonb_array_elements_text(e->'bugs')) ELSE NULL END,
    NULLIF(e->>'proximo_passo', ''),
    NULLIF(e->>'tempo_segundos', '')::int
  FROM jsonb_array_elements(p_resultados) e
  WHERE (e->>'score_pct') IS NOT NULL
    AND COALESCE(e->>'rota_base', '') <> ''
    AND COALESCE(e->>'rota_completa', '') <> '';

  RETURN QUERY SELECT v_run, v_total, v_media;
END;
$function$;

COMMENT ON FUNCTION public.fn_pp3_padrao_registrar(text, uuid, jsonb, text) IS
  'PP3 (CEO 29/11): grava a nota do padrão de tela medido no navegador em erp_auditor_matriz_resultados (status completo). Sem custo de IA. Guardada por service_role/PS admin.';

REVOKE ALL ON FUNCTION public.fn_pp3_padrao_registrar(text, uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pp3_padrao_registrar(text, uuid, jsonb, text) TO service_role, authenticated;
