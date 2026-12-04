-- =============================================================================
-- DRE Indústria · DRE-2d · colunas mês -> dia
-- Spec: docs/handoff/CODE_MANUAL_dre_industria_granular.md (§5 "Clicar no
--       cabeçalho do mês -> as colunas viram os dias daquele mês").
--
-- Os fatos já são DIÁRIOS em public.ind_dre_fato (coluna `data`). A grade mensal
-- lê public.psgc_dre (mensal) via fn_psgc_dre_horizontal; para abrir os dias de
-- um mês, esta RPC agrega os MESMOS fatos classificados por DIA, dobrando a conta
-- custom no código-pai EXATAMENTE como fn_ind_dre_para_psgc faz para o mensal.
-- Assim a soma dos dias de uma conta = o valor mensal daquela conta no psgc_dre
-- (invariante DRE x dia = 0). Prova (Frioeste, out/26) no corpo da PR: diff=0,00
-- em todas as contas (1.1 receita 11.585.223,62; 4.1 gado 7.914.974,33; etc.).
--
-- Aditiva: só CREATE OR REPLACE de função NOVA. Não toca tabela, policy nem dado.
-- Guarda: fn__guarda_empresa + fn__dre_pode_ver (só direção/admin/serviço).
-- REVOKE anon/PUBLIC; GRANT authenticated, service_role.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_ind_dre_fato_dia(
  p_company_id uuid, p_ano integer, p_mes integer, p_regime text DEFAULT 'competencia')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_ini    date := make_date(p_ano, p_mes, 1);
  v_regime text := CASE WHEN lower(coalesce(p_regime, 'competencia')) = 'caixa'
                        THEN 'caixa' ELSE 'competencia' END;
  v_celulas jsonb;
  v_dias    jsonb;
BEGIN
  -- guarda: com usuário logado, só a própria empresa; no serviço (sem usuário) passa.
  PERFORM public.fn__guarda_empresa(p_company_id);
  -- ver o detalhamento do DRE gerencial é só da direção (dono da conta), admin ou serviço.
  IF NOT public.fn__dre_pode_ver(p_company_id) THEN
    RAISE EXCEPTION 'dre_acesso_negado: o detalhamento diario do DRE gerencial é so da direcao';
  END IF;

  -- uma célula por (conta efetiva x dia do mês), só classificados.
  -- Mesma regra de agregação da fn_ind_dre_para_psgc: conta custom entra no
  -- código-pai (pai_psgc_codigo) para bater com a grade/psgc_dre.
  SELECT jsonb_agg(c ORDER BY (c->>'psgc_codigo'), (c->>'dia')::int)
  INTO v_celulas
  FROM (
    SELECT jsonb_build_object(
             'psgc_codigo', coalesce(f.psgc_codigo, cc.pai_psgc_codigo),
             'dia',         extract(day from f.data)::int,
             'valor',       round(sum(f.valor), 2),
             'valor_abs',   round(sum(f.valor_abs), 2),
             'itens',       count(*)::int
           ) AS c
    FROM public.ind_dre_fato f
    LEFT JOIN public.psgc_contas_custom cc ON cc.id = f.psgc_custom_id
    WHERE f.company_id = p_company_id
      AND f.mes = v_ini
      AND f.regime = v_regime
      AND NOT f.nao_classificado
      AND (f.psgc_codigo IS NOT NULL OR f.psgc_custom_id IS NOT NULL)
    GROUP BY coalesce(f.psgc_codigo, cc.pai_psgc_codigo), extract(day from f.data)
  ) g;

  -- dias com movimento classificado no mês (cabeçalho das colunas-dia).
  SELECT jsonb_agg(d ORDER BY d) INTO v_dias
  FROM (
    SELECT DISTINCT extract(day from f.data)::int AS d
    FROM public.ind_dre_fato f
    WHERE f.company_id = p_company_id
      AND f.mes = v_ini
      AND f.regime = v_regime
      AND NOT f.nao_classificado
  ) dd;

  RETURN jsonb_build_object(
    'status',  'ok',
    'ano',     p_ano,
    'mes',     p_mes,
    'regime',  v_regime,
    'dias',    coalesce(v_dias, '[]'::jsonb),
    'celulas', coalesce(v_celulas, '[]'::jsonb)
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_ind_dre_fato_dia(uuid, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ind_dre_fato_dia(uuid, integer, integer, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_ind_dre_fato_dia(uuid, integer, integer, text) IS
  'DRE gerencial granular (DRE-2d): abre as colunas-dia de um mês a partir de ind_dre_fato. '
  'Dobra conta custom no código-pai como fn_ind_dre_para_psgc; soma dos dias = valor mensal do psgc_dre.';
