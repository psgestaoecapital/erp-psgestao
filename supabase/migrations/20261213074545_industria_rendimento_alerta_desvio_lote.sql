-- Indústria · Tela 60 (Rendimento por origem e por corte) · req 913e0654/f8857818
-- ALERTA DE DESVIO DE RENDIMENTO POR LOTE (limite configurável).
-- Reaproveita fn_prod_rendimento_por_lote (RD-26): calcula esperado/real por saída e sinaliza o
-- lote cujo rendimento real de um corte sai da faixa do padrão (|diff_pp| > tolerância configurada).
-- NÚCLEO GENÉRICO: nada de bovino/frigorífico no código. Aditiva. Acima do tip da main, janela now+2d.
-- Tabela de config sem acesso direto (RLS ligada, sem policy, REVOKE anon/authenticated): só as RPCs.
-- check-fn-guards: toda SECURITY DEFINER valida a planta (fn_prod_assert_planta) e a escrita grava autoria por auth.uid().

-- 1. Tolerância do alerta por planta (quantos pontos percentuais o real pode se afastar do padrão)
CREATE TABLE IF NOT EXISTS public.prod_rendimento_alerta_config (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  plant_id uuid NOT NULL,
  tolerancia_pct numeric NOT NULL DEFAULT 5 CHECK (tolerancia_pct > 0 AND tolerancia_pct <= 100),
  atualizado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, plant_id)
);
ALTER TABLE public.prod_rendimento_alerta_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_rendimento_alerta_config FROM anon, authenticated;

-- 2. Ler a tolerância vigente (padrão 5 pp quando a empresa ainda não configurou)
CREATE OR REPLACE FUNCTION public.fn_prod_rendimento_alerta_config_get(p_company_id uuid, p_plant_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v numeric; v_default boolean := false;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT tolerancia_pct INTO v FROM public.prod_rendimento_alerta_config
   WHERE company_id = p_company_id AND plant_id = p_plant_id;
  IF v IS NULL THEN v := 5; v_default := true; END IF;
  RETURN jsonb_build_object('ok', true, 'tolerancia_pct', v, 'padrao', v_default);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_rendimento_alerta_config_get(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_rendimento_alerta_config_get(uuid, uuid) TO authenticated;

-- 3. Gravar a tolerância (escrita confere empresa/planta e grava autoria por auth.uid())
CREATE OR REPLACE FUNCTION public.fn_prod_rendimento_alerta_config_salvar(p_company_id uuid, p_plant_id uuid, p_tolerancia_pct numeric)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_uid uuid := auth.uid();
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_usuario'); END IF;
  IF p_tolerancia_pct IS NULL OR p_tolerancia_pct <= 0 OR p_tolerancia_pct > 100 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tolerancia_invalida');
  END IF;
  INSERT INTO public.prod_rendimento_alerta_config (company_id, plant_id, tolerancia_pct, atualizado_por, updated_at)
       VALUES (p_company_id, p_plant_id, p_tolerancia_pct, v_uid, now())
  ON CONFLICT (company_id, plant_id) DO UPDATE
       SET tolerancia_pct = EXCLUDED.tolerancia_pct, atualizado_por = v_uid, updated_at = now();
  RETURN jsonb_build_object('ok', true, 'tolerancia_pct', p_tolerancia_pct);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_rendimento_alerta_config_salvar(uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_rendimento_alerta_config_salvar(uuid, uuid, numeric) TO authenticated;

-- 4. Alertas de desvio por lote: lê o rendimento por lote já existente e sinaliza o que sai da faixa
CREATE OR REPLACE FUNCTION public.fn_prod_rendimento_lote_alertas(p_company_id uuid, p_plant_id uuid, p_data_ini date, p_data_fim date)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_tol numeric; v_lotes jsonb; v_alertas jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT tolerancia_pct INTO v_tol FROM public.prod_rendimento_alerta_config
   WHERE company_id = p_company_id AND plant_id = p_plant_id;
  v_tol := COALESCE(v_tol, 5);

  v_lotes := public.fn_prod_rendimento_por_lote(p_company_id, p_plant_id, p_data_ini, p_data_fim);
  IF COALESCE((v_lotes->>'ok')::boolean, false) IS NOT TRUE THEN
    RETURN v_lotes;  -- propaga erro de período
  END IF;

  SELECT COALESCE(jsonb_agg(a ORDER BY (a->>'data'), (a->>'lote'), (a->>'diff_pct')::numeric), '[]'::jsonb)
    INTO v_alertas
    FROM (
      SELECT jsonb_build_object(
        'lote', lote->>'lote', 'data', lote->>'data',
        'origem_codigo', orig->>'origem_codigo', 'origem_nome', orig->>'origem_nome',
        'corte_codigo', sa->>'codigo', 'corte_nome', sa->>'nome',
        'padrao_pct', (sa->>'padrao_pct')::numeric,
        'real_pct', (sa->>'real_pct')::numeric,
        'diff_pct', (sa->>'diff_pct')::numeric,
        'diff_kg', (sa->>'diff_kg')::numeric,
        'diff_rs', (sa->>'diff_rs')::numeric,
        'direcao', CASE WHEN (sa->>'diff_pct')::numeric < 0 THEN 'abaixo' ELSE 'acima' END
      ) AS a
      FROM jsonb_array_elements(v_lotes->'lotes') lote,
           jsonb_array_elements(lote->'origens') orig,
           jsonb_array_elements(orig->'saidas') sa
      WHERE sa->>'diff_pct' IS NOT NULL
        AND abs((sa->>'diff_pct')::numeric) > v_tol
    ) z;

  RETURN jsonb_build_object('ok', true,
    'periodo', jsonb_build_object('ini', p_data_ini, 'fim', p_data_fim),
    'tolerancia_pct', v_tol,
    'total', jsonb_array_length(v_alertas),
    'alertas', v_alertas);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_rendimento_lote_alertas(uuid, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_rendimento_lote_alertas(uuid, uuid, date, date) TO authenticated;

-- 5. SÓ-DEMO: um lote com desvio para o alerta ser demonstrável (a DEMO estava 100% no padrão).
--    Origem 283 (Bola sem alcatra) entrada 100 kg; corte 47 (Coxão mole) produziu 22 kg = 22% vs padrão 29% → -7 pp (> 5 pp).
--    Guardado por companies.is_demo; idempotente (NOT EXISTS pela chave_fato).
DO $seed$
DECLARE v_demo uuid := 'b0700000-0000-4000-a000-000000000005';
BEGIN
  IF EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_demo AND c.is_demo IS TRUE) THEN
    INSERT INTO public.ind_atak_fato (company_id, cod_filial, dominio, chave_fato, raw)
    SELECT v_demo, 'DEMO', 'producao_frigorifico', x.chave_fato, x.raw
    FROM (VALUES
      ('F630|DEMODESVIO60|283|0|DEMO|PS',
        jsonb_build_object('TURNO','1','QTDE_KG',100,'QTDE_UN',100,'NUM_DOCTO','DEMODESVIO60',
          'CHAVE_FATO','F630|DEMODESVIO60|283','COD_FILIAL','DEMO','FONTE_DEMO',true,
          'PERFIL_TMV','PCP0301','COD_PRODUTO','283','COD_TIPO_MV','F630','DATA_ESTOQUE','2026-12-11',
          'DESC_PRODUTO_EST','BOLA SEM ALCATRA')),
      ('F621|DEMODESVIO60|47|0|DEMO|PS',
        jsonb_build_object('TURNO','1','QTDE_KG',22,'QTDE_UN',22,'NUM_DOCTO','DEMODESVIO60',
          'CHAVE_FATO','F621|DEMODESVIO60|47','COD_FILIAL','DEMO','FONTE_DEMO',true,
          'PERFIL_TMV','PCP0302','COD_PRODUTO','47','COD_TIPO_MV','F621','DATA_ESTOQUE','2026-12-11',
          'DESC_PRODUTO_EST','COXAO MOLE'))
    ) AS x(chave_fato, raw)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.ind_atak_fato f WHERE f.company_id = v_demo AND f.chave_fato = x.chave_fato
    );
  END IF;
END $seed$;
