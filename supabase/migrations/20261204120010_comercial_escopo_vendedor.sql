-- Comercial · escopo do vendedor (P0 CEO 02/12) — fechar vazamento do app dos vendedores.
--
-- Achado em 02/12 (prova no dado, empresa Frioeste, simulando a sessão do vendedor 80012):
--   fn_bi_comercial_totais   -> devolvia R$ 12.035.108,82 (empresa TODA) ao vendedor; o dele e R$ 116.250,10
--   fn_com_venda_item        -> devolvia 5.050 linhas de venda da empresa toda; as do 80012 sao 31
--   fn_bi_comercial_produtos -> devolvia 116 produtos da empresa toda
--
-- Regra do CEO: cada vendedor ve SOMENTE os proprios dados; o lider ve tudo. A guarda de escopo ja existe
-- (public.fn_bi_comercial_scope) e ja e usada por base/kpis/serie/pareto/analise/ranking. Esta migration
-- estende a MESMA guarda para totais e produtos, tranca fn_com_venda_item (so funcoes internas/service_role)
-- e restringe a classificacao de produto ao lider. Aditiva: nenhum dado de cliente e alterado.
--
-- fn_bi_comercial_scope(company) -> jsonb {modo}: 'sem_acesso' | 'lider' | 'vendedor'(+cod,cods[]).
--   lider      -> empresa toda
--   vendedor   -> WHERE vendedor = ANY(cods)   (proprio codigo + equipe abaixo, recursivo)
--   sem_acesso -> {ok:false, erro:'sem_acesso_comercial'}  (fail-closed)

-- =====================================================================================================
-- 1) fn_bi_comercial_totais: aplica o escopo (antes agregava a empresa toda para qualquer logado).
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_bi_comercial_totais(p_company_id uuid, p_de date, p_ate date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE
  v_scope jsonb;
  v_modo  text;
  v_cods  text[];
BEGIN
  -- guarda de empresa (isolamento multi-tenant) + guarda de escopo comercial (fail-closed)
  IF p_company_id IS NULL OR NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  v_scope := public.fn_bi_comercial_scope(p_company_id);
  v_modo  := v_scope->>'modo';
  v_cods  := ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_scope->'cods', '[]'::jsonb)));
  IF v_modo IS NULL OR v_modo = 'sem_acesso' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_comercial');
  END IF;

  RETURN (
    SELECT jsonb_build_object(
      'ok', true,
      'modo', v_modo,
      'faturamento_total', round(COALESCE(sum(m.valor), 0), 2),
      'kg_total', round(COALESCE(sum(m.kg), 0), 3),
      'com_selecao_valor', round(COALESCE(sum(m.valor) FILTER (WHERE c.status = 'entra'), 0), 2),
      'com_selecao_kg', round(COALESCE(sum(m.kg) FILTER (WHERE c.status = 'entra'), 0), 3),
      'fora_valor', round(COALESCE(sum(m.valor) FILTER (WHERE c.status = 'fora'), 0), 2),
      'a_classificar_valor', round(COALESCE(sum(m.valor) FILTER (WHERE COALESCE(c.status, 'a_classificar') = 'a_classificar'), 0), 2),
      'linhas', count(*))
      FROM public.bi_comercial_venda_item_mv m
      LEFT JOIN public.bi_comercial_produto_classificacao c
             ON c.company_id = m.company_id AND c.cod_produto = m.produto_cod
     WHERE m.company_id = p_company_id AND m.dia BETWEEN p_de AND p_ate
       AND (v_modo = 'lider' OR m.vendedor = ANY(v_cods)));
END
$fn$;

REVOKE ALL ON FUNCTION public.fn_bi_comercial_totais(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_comercial_totais(uuid, date, date) TO authenticated, service_role;

-- =====================================================================================================
-- 2) fn_bi_comercial_produtos: aplica o escopo (antes somava produtos da empresa toda).
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_bi_comercial_produtos(p_company_id uuid, p_de date, p_ate date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE
  v_tf text[]; v_tv text[];
  v_scope jsonb; v_modo text; v_cods text[];
BEGIN
  IF p_company_id IS NULL OR NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  v_scope := public.fn_bi_comercial_scope(p_company_id);
  v_modo  := v_scope->>'modo';
  v_cods  := ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_scope->'cods', '[]'::jsonb)));
  IF v_modo IS NULL OR v_modo = 'sem_acesso' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_comercial');
  END IF;

  SELECT array_agg(cod_tipo_mv) INTO v_tf FROM public.fn_comercial_tipos_efetivos(p_company_id, 'venda_faturamento');
  SELECT array_agg(cod_tipo_mv) INTO v_tv FROM public.fn_comercial_tipos_efetivos(p_company_id, 'entra_volume');

  RETURN jsonb_build_object('ok', true, 'modo', v_modo, 'produtos', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'cod_produto', s.produto_cod, 'desc_produto', s.desc_produto,
             'status', COALESCE(s.clas_status, 'a_classificar'),
             'kg', round(s.kg, 3), 'valor_total', round(s.valor_total, 2))
             ORDER BY s.valor_total DESC NULLS LAST)
      FROM (
        SELECT m.produto_cod, max(m.produto) AS desc_produto, max(c.status) AS clas_status,
               COALESCE(sum(m.kg)    FILTER (WHERE v_tv IS NULL OR trim(f.raw->>'COD_TIPO_MV') = ANY (v_tv)), 0) AS kg,
               COALESCE(sum(m.valor) FILTER (WHERE v_tf IS NULL OR trim(f.raw->>'COD_TIPO_MV') = ANY (v_tf)), 0) AS valor_total
          FROM public.bi_comercial_venda_item_mv m
          LEFT JOIN public.ind_atak_fato f
                 ON f.company_id = m.company_id AND f.dominio = 'comercial_venda_item' AND f.chave_fato = m.fato_id
          LEFT JOIN public.bi_comercial_produto_classificacao c
                 ON c.company_id = m.company_id AND c.cod_produto = m.produto_cod
         WHERE m.company_id = p_company_id AND m.dia BETWEEN p_de AND p_ate
           AND (v_modo = 'lider' OR m.vendedor = ANY(v_cods))
         GROUP BY m.produto_cod
         HAVING COALESCE(sum(m.valor) FILTER (WHERE v_tf IS NULL OR trim(f.raw->>'COD_TIPO_MV') = ANY (v_tf)), 0) <> 0
             OR COALESCE(sum(m.kg)    FILTER (WHERE v_tv IS NULL OR trim(f.raw->>'COD_TIPO_MV') = ANY (v_tv)), 0) <> 0
      ) s), '[]'::jsonb));
END
$fn$;

REVOKE ALL ON FUNCTION public.fn_bi_comercial_produtos(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_comercial_produtos(uuid, date, date) TO authenticated, service_role;

-- =====================================================================================================
-- 3) fn_bi_comercial_produto_classificar: SO o lider classifica (e configuracao da empresa, nao do vendedor).
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_bi_comercial_produto_classificar(p_company_id uuid, p_cod_produto text, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE
  v_modo text;
BEGIN
  IF p_company_id IS NULL OR NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  -- Classificar produto (entra/fora da selecao) e decisao de empresa -> somente o lider comercial.
  v_modo := public.fn_bi_comercial_scope(p_company_id)->>'modo';
  IF COALESCE(v_modo, '') <> 'lider' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'somente_lider');
  END IF;
  IF p_status NOT IN ('entra', 'fora', 'a_classificar') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'status_invalido');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bi_comercial_item_mv WHERE company_id = p_company_id AND cod_produto = p_cod_produto) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'produto_nao_encontrado');
  END IF;
  INSERT INTO public.bi_comercial_produto_classificacao (company_id, cod_produto, status, atualizado_em, atualizado_por)
  VALUES (p_company_id, p_cod_produto, p_status, now(), auth.uid())
  ON CONFLICT (company_id, cod_produto)
  DO UPDATE SET status = EXCLUDED.status, atualizado_em = now(), atualizado_por = EXCLUDED.atualizado_por;
  RETURN jsonb_build_object('ok', true, 'cod_produto', p_cod_produto, 'status', p_status);
END
$fn$;

REVOKE ALL ON FUNCTION public.fn_bi_comercial_produto_classificar(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_comercial_produto_classificar(uuid, text, text) TO authenticated, service_role;

-- =====================================================================================================
-- 4) fn_com_venda_item: TRANCAR. E a venda crua, linha a linha, sem escopo de vendedor. So pode ser
--    chamada pelas funcoes internas SECURITY DEFINER (base/painel, que aplicam escopo) e pelo service_role.
--    Qualquer logado que a chamasse direto lia a venda da empresa toda (5.050 linhas no achado). REVOKE.
-- =====================================================================================================
REVOKE EXECUTE ON FUNCTION public.fn_com_venda_item(uuid, date, date) FROM authenticated, anon, PUBLIC;
