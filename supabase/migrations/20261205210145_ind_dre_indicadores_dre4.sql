-- DRE gerencial Indústria · DRE-4 (fatia 1): indicadores financeiros do DRE
-- Ponto de equilíbrio (R$), margem de segurança (%) e grau de alavancagem
-- operacional (GAO), por mês e no período, a partir do mesmo agregado que a
-- grade do DRE (fn_psgc_dre_horizontal) já usa: psgc_dre + psgc_contas.dre_grupo.
-- Aditiva: só cria uma função nova de leitura. Mesma guarda do drill do DRE
-- (fn__guarda_empresa + fn__dre_pode_ver) — detalhe gerencial é só da direção.
-- Nada é gravado; nenhum dado de cliente é alterado.

CREATE OR REPLACE FUNCTION public.fn_ind_dre_indicadores(
  p_company_id uuid,
  p_mes_ini date,
  p_mes_fim date,
  p_regime text DEFAULT 'competencia')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_regime text := COALESCE(NULLIF(btrim(p_regime),''),'competencia');
  v_ini    date := date_trunc('month', p_mes_ini)::date;
  v_fim    date := date_trunc('month', p_mes_fim)::date;
  v_meses  jsonb;
  v_per    jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__dre_pode_ver(p_company_id) THEN
    RAISE EXCEPTION 'dre_acesso_negado: os indicadores do DRE gerencial são só da direção';
  END IF;

  -- Agregação por mês, espelhando a lógica de grupos da grade do DRE.
  WITH base AS (
    SELECT to_char(make_date(d.ano,d.mes,1),'YYYY-MM') AS ym,
           c.dre_grupo,
           SUM(CASE WHEN d.source ILIKE '%receber%'
                     AND c.dre_grupo IN ('NAO_OPER','RESULT_FIN') THEN -d.valor
                    ELSE d.valor END) AS v
    FROM public.psgc_dre d
    JOIN public.psgc_contas c ON c.codigo = d.psgc_codigo
    WHERE d.company_id = p_company_id
      AND COALESCE(d.regime,'competencia') = v_regime
      AND d.ano >= 2024
      AND make_date(d.ano,d.mes,1) BETWEEN v_ini AND v_fim
      AND c.dre_grupo <> 'NEUTRO'
    GROUP BY 1, 2
  ),
  piv AS (
    SELECT ym,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='ROB'),0)            AS rob,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='DEDUCOES'),0)       AS ded,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='IMPOSTOS_VENDA'),0) AS imp,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='CMV'),0)            AS cmv,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='DESP_VARIAVEL'),0)  AS dv,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='DESP_FIXA'),0)      AS df,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='DEPREC_AMORT'),0)   AS dep
    FROM base GROUP BY ym
  ),
  ind AS (
    SELECT ym, rob, ded, imp, cmv, dv, df, dep,
      (rob-ded-imp)               AS rol,
      (rob-ded-imp-cmv-dv)        AS mc,
      (rob-ded-imp-cmv-dv-df)     AS ebitda,
      (rob-ded-imp-cmv-dv-df-dep) AS ebit
    FROM piv
  )
  SELECT jsonb_agg(linha ORDER BY ym)
    INTO v_meses
  FROM (
    SELECT ym, jsonb_build_object(
      'ym', ym,
      'rol', round(rol,2),
      'mc', round(mc,2),
      'desp_fixa', round(df,2),
      -- MC% em fração da ROL (NULL quando ROL<=0: indicador perde sentido)
      'mc_pct', CASE WHEN rol > 0 THEN round(mc/rol*100,2) END,
      'ebitda', round(ebitda,2),
      'ebit', round(ebit,2),
      -- Ponto de equilíbrio (faturamento) = despesas fixas ÷ MC%.
      -- Só quando MC>0; com MC<=0 não há volume de venda que cubra o fixo.
      'ponto_equilibrio_rs', CASE WHEN mc > 0 AND rol > 0 THEN round(df/(mc/rol),2) END,
      -- Margem de segurança = (ROL − Ponto de equilíbrio) ÷ ROL (em %).
      'margem_seguranca_pct', CASE WHEN mc > 0 AND rol > 0
                                   THEN round((rol - df/(mc/rol))/rol*100,2) END,
      -- Grau de alavancagem operacional = MC ÷ EBIT (NULL quando EBIT=0).
      'gao', CASE WHEN ebit <> 0 THEN round(mc/ebit,2) END
    ) AS linha
    FROM ind
  ) t;

  -- Período (soma dos meses) — PE/MS/GAO recalculados sobre os totais.
  WITH base AS (
    SELECT c.dre_grupo,
           SUM(CASE WHEN d.source ILIKE '%receber%'
                     AND c.dre_grupo IN ('NAO_OPER','RESULT_FIN') THEN -d.valor
                    ELSE d.valor END) AS v
    FROM public.psgc_dre d
    JOIN public.psgc_contas c ON c.codigo = d.psgc_codigo
    WHERE d.company_id = p_company_id
      AND COALESCE(d.regime,'competencia') = v_regime
      AND d.ano >= 2024
      AND make_date(d.ano,d.mes,1) BETWEEN v_ini AND v_fim
      AND c.dre_grupo <> 'NEUTRO'
    GROUP BY c.dre_grupo
  ),
  piv AS (
    SELECT
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='ROB'),0)            AS rob,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='DEDUCOES'),0)       AS ded,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='IMPOSTOS_VENDA'),0) AS imp,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='CMV'),0)            AS cmv,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='DESP_VARIAVEL'),0)  AS dv,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='DESP_FIXA'),0)      AS df,
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='DEPREC_AMORT'),0)   AS dep
    FROM base
  ),
  ind AS (
    SELECT rob,ded,imp,cmv,dv,df,dep,
      (rob-ded-imp) rol, (rob-ded-imp-cmv-dv) mc,
      (rob-ded-imp-cmv-dv-df) ebitda, (rob-ded-imp-cmv-dv-df-dep) ebit
    FROM piv
  )
  SELECT jsonb_build_object(
    'rol', round(rol,2),
    'mc', round(mc,2),
    'desp_fixa', round(df,2),
    'mc_pct', CASE WHEN rol > 0 THEN round(mc/rol*100,2) END,
    'ebitda', round(ebitda,2),
    'ebit', round(ebit,2),
    'ponto_equilibrio_rs', CASE WHEN mc > 0 AND rol > 0 THEN round(df/(mc/rol),2) END,
    'margem_seguranca_pct', CASE WHEN mc > 0 AND rol > 0
                                 THEN round((rol - df/(mc/rol))/rol*100,2) END,
    'gao', CASE WHEN ebit <> 0 THEN round(mc/ebit,2) END
  ) INTO v_per
  FROM ind;

  RETURN jsonb_build_object(
    'ok', true,
    'regime', v_regime,
    'mes_ini', v_ini,
    'mes_fim', v_fim,
    'meses', COALESCE(v_meses, '[]'::jsonb),
    'periodo', COALESCE(v_per, '{}'::jsonb)
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_ind_dre_indicadores(uuid, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ind_dre_indicadores(uuid, date, date, text) TO authenticated, service_role;
