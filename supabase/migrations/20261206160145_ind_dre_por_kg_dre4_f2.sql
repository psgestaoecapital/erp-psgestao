-- DRE gerencial Indústria · DRE-4 (fatia 2): métricas por kg vendido.
-- Receita, custo (CMV) e margem de contribuição em R$/kg, e o ponto de
-- equilíbrio em kg vendidos, por mês e no período. Mesmo agregado da grade do
-- DRE (psgc_dre + psgc_contas.dre_grupo) usado por fn_ind_dre_indicadores
-- (DRE-4 f1), cruzado com o volume FÍSICO de vendas (bi_comercial_venda_item_mv).
--
-- Aditiva: cria UMA função nova de leitura. Mesma guarda do DRE
-- (fn__guarda_empresa + fn__dre_pode_ver) — detalhe gerencial é só da direção.
-- Nada é gravado; nenhum dado de cliente é alterado. Set-based, sem chamada de
-- função por linha e sem varredura fora de company_id + período (incidente 03/10).
--
-- kg é volume FÍSICO de vendas (competência da MV); o R$ segue o regime pedido.
-- Os R$ reutilizam exatamente a mesma lógica/sinais da fn_ind_dre_indicadores já
-- publicada, então os números batem com a grade e os indicadores do DRE.

CREATE OR REPLACE FUNCTION public.fn_ind_dre_por_kg(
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
  v_fim_dia date := (date_trunc('month', p_mes_fim) + interval '1 month - 1 day')::date;
  v_meses  jsonb;
  v_per    jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__dre_pode_ver(p_company_id) THEN
    RAISE EXCEPTION 'dre_acesso_negado: as métricas por kg do DRE gerencial são só da direção';
  END IF;

  -- -------- por mês --------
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
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='DESP_FIXA'),0)      AS df
    FROM base GROUP BY ym
  ),
  kg AS (
    SELECT to_char(date_trunc('month', vi.dia),'YYYY-MM') AS ym,
           SUM(vi.kg) AS kg
    FROM public.bi_comercial_venda_item_mv vi
    WHERE vi.company_id = p_company_id
      AND vi.dia BETWEEN v_ini AND v_fim_dia
    GROUP BY 1
  ),
  m AS (
    SELECT p.ym, p.rob, p.ded, p.imp, p.cmv, p.dv, p.df, COALESCE(k.kg,0) AS kg,
           (p.rob-p.ded-p.imp)              AS rol,
           (p.rob-p.ded-p.imp-p.cmv-p.dv)   AS mc
    FROM piv p LEFT JOIN kg k ON k.ym = p.ym
  )
  SELECT jsonb_agg(linha ORDER BY ym) INTO v_meses
  FROM (
    SELECT ym, jsonb_build_object(
      'ym', ym,
      'kg_vendido', round(kg,2),
      'rob', round(rob,2),
      'rol', round(rol,2),
      'cmv', round(cmv,2),
      'mc',  round(mc,2),
      -- Receita/custo/margem por kg vendido (NULL quando não houve volume).
      'receita_rs_kg', CASE WHEN kg > 0 THEN round(rob/kg,4) END,
      'custo_rs_kg',   CASE WHEN kg > 0 THEN round(cmv/kg,4) END,
      'mc_rs_kg',      CASE WHEN kg > 0 THEN round(mc/kg,4) END,
      -- Ponto de equilíbrio em kg = (despesas fixas ÷ MC%) ÷ preço médio R$/kg.
      -- Só quando MC>0, ROL>0 e houve volume; senão não há volume que cubra o fixo.
      'ponto_equilibrio_kg', CASE WHEN mc > 0 AND rol > 0 AND kg > 0
                                  THEN round((df/(mc/rol))/(rob/kg),1) END
    ) AS linha
    FROM m
  ) t;

  -- -------- período (soma) --------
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
      COALESCE(SUM(v) FILTER (WHERE dre_grupo='DESP_FIXA'),0)      AS df
    FROM base
  ),
  kg AS (
    SELECT SUM(vi.kg) AS kg
    FROM public.bi_comercial_venda_item_mv vi
    WHERE vi.company_id = p_company_id
      AND vi.dia BETWEEN v_ini AND v_fim_dia
  ),
  ind AS (
    SELECT p.rob,p.ded,p.imp,p.cmv,p.dv,p.df, COALESCE(k.kg,0) AS kg,
      (p.rob-p.ded-p.imp) AS rol, (p.rob-p.ded-p.imp-p.cmv-p.dv) AS mc
    FROM piv p CROSS JOIN kg k
  )
  SELECT jsonb_build_object(
    'kg_vendido', round(kg,2),
    'rob', round(rob,2),
    'rol', round(rol,2),
    'cmv', round(cmv,2),
    'mc',  round(mc,2),
    'receita_rs_kg', CASE WHEN kg > 0 THEN round(rob/kg,4) END,
    'custo_rs_kg',   CASE WHEN kg > 0 THEN round(cmv/kg,4) END,
    'mc_rs_kg',      CASE WHEN kg > 0 THEN round(mc/kg,4) END,
    'ponto_equilibrio_kg', CASE WHEN mc > 0 AND rol > 0 AND kg > 0
                                THEN round((df/(mc/rol))/(rob/kg),1) END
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

REVOKE ALL ON FUNCTION public.fn_ind_dre_por_kg(uuid, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ind_dre_por_kg(uuid, date, date, text) TO authenticated, service_role;
