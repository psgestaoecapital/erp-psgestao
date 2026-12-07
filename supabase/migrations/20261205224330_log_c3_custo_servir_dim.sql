-- feat(logistica/bi · C3 fatia 2): custo de servir por VENDEDOR (C5) e por CIDADE + pedido minimo (C6)
--
-- Spec PR-C3 (spec-frota-logistica-v2 §2.2 e §3.C):
--   C5 "Custo logistico por vendedor e por cidade" (C1 agregado);
--   C6 "Pedido minimo viavel por cidade" = custo medio por entrega na cidade / meta %.
--
-- Complementa a fatia 1 (fn_bi_log_custo_servir, nivel cliente). Mesma base e mesmo escopo:
--   consome a fn_bi_log_custo_nota (#7559, nao duplica o rateio); vendedor pelo join da MV;
--   aplica o fn_bi_comercial_scope (vendedor ve so os clientes que atendeu no periodo).
--
-- META % DO PEDIDO MINIMO: parametro p_meta_pct (fracao, ex. 0.015 = 1,5%). NAO cria cadastro novo
--   (log_config nao existe); a tela passa a meta e, quando houver cadastro, vira a fonte. Sem meta -> null.
--
-- 100% ADITIVO. Frioeste (975365cc) SO LEITURA: nao escreve em dado de cliente. Custo por vendedor/cidade
--   (nao por pessoa com salario) -> fora do perimetro LGPD de salario/custo-por-pessoa.
-- Guarda: SECURITY DEFINER valida a empresa (get_user_company_ids); REVOKE anon/PUBLIC.
--
-- PROVA RD-38 (Frioeste 975365cc, out/26, BEGIN..ROLLBACK, SELECT equivalente ao corpo):
--   dimensao CIDADE: 84 cidades; soma custo_log = R$ 69.187,78 (conserva vs. rateio de entrega);
--     pedido minimo = custo medio por entrega na cidade / meta (p_meta_pct, ex. 0.015).
--   dimensao VENDEDOR: 10 vendedores; soma custo_log = R$ 69.187,78 (mesma conservacao).

CREATE OR REPLACE FUNCTION public.fn_bi_log_custo_servir_dim(
  p_company_id uuid,
  p_de date,
  p_ate date,
  p_dimensao text DEFAULT 'cidade',
  p_meta_pct numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_scope jsonb;
  v_vend  text;
  v_dim   text;
  v_itens jsonb;
  v_tot   jsonb;
BEGIN
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'acesso negado a empresa %', p_company_id USING ERRCODE = '42501';
  END IF;
  IF p_de IS NULL OR p_ate IS NULL OR p_ate < p_de THEN
    RAISE EXCEPTION 'periodo invalido (de=% ate=%)', p_de, p_ate USING ERRCODE = '22023';
  END IF;
  v_dim := lower(COALESCE(p_dimensao, 'cidade'));
  IF v_dim NOT IN ('cidade', 'vendedor') THEN
    RAISE EXCEPTION 'dimensao invalida (use cidade|vendedor): %', p_dimensao USING ERRCODE = '22023';
  END IF;
  IF p_meta_pct IS NOT NULL AND p_meta_pct <= 0 THEN
    RAISE EXCEPTION 'meta %% invalida (>0): %', p_meta_pct USING ERRCODE = '22023';
  END IF;

  v_scope := public.fn_bi_comercial_scope(p_company_id);
  IF v_scope->>'modo' = 'sem_acesso' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_comercial');
  END IF;
  v_vend := CASE WHEN v_scope->>'modo' = 'vendedor' THEN v_scope->>'cod' END;

  WITH cn AS (
    SELECT * FROM public.fn_bi_log_custo_nota(p_company_id, p_de, p_ate)
  ),
  vend AS (
    SELECT m.cliente_cod,
           (array_agg(m.vendedor ORDER BY m.valor DESC NULLS LAST))[1] AS vendedor,
           array_remove(array_agg(DISTINCT m.vendedor), NULL)          AS vendedores
    FROM public.bi_comercial_venda_item_mv m
    WHERE m.company_id = p_company_id
      AND m.dia BETWEEN p_de AND p_ate
    GROUP BY m.cliente_cod
  ),
  base AS (
    SELECT
      CASE v_dim
        WHEN 'vendedor' THEN COALESCE(NULLIF(btrim(v.vendedor), ''), '(sem vendedor)')
        ELSE COALESCE(NULLIF(upper(btrim(split_part(cn.cidade, '/', 1))), ''), '(sem cidade)')
      END AS chave,
      cn.cliente_cod, cn.dia, cn.kg, cn.valor, cn.custo_por_entrega
    FROM cn
    LEFT JOIN vend v ON v.cliente_cod = cn.cliente_cod
    WHERE v_vend IS NULL OR v.vendedores @> ARRAY[v_vend]
  ),
  agg AS (
    SELECT chave,
           count(DISTINCT cliente_cod)                                        AS n_clientes,
           count(DISTINCT (cliente_cod, dia)) FILTER (WHERE custo_por_entrega IS NOT NULL) AS entregas,
           sum(kg)                                                            AS kg,
           sum(valor)                                                         AS fat,
           sum(custo_por_entrega)                                             AS custo_log
    FROM base
    GROUP BY chave
  )
  SELECT
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'chave',            a.chave,
        'n_clientes',       a.n_clientes,
        'entregas',         a.entregas,
        'kg',               ROUND(a.kg, 0),
        'faturamento',      ROUND(a.fat, 2),
        'custo_log',        ROUND(a.custo_log, 2),
        'custo_pct',        CASE WHEN a.fat > 0 AND a.custo_log IS NOT NULL
                                 THEN ROUND(a.custo_log / a.fat * 100, 2) END,
        'margem_pos_frete', ROUND(a.fat - COALESCE(a.custo_log, 0), 2),
        'custo_por_entrega',CASE WHEN a.entregas > 0 THEN ROUND(a.custo_log / a.entregas, 2) END,
        'custo_por_kg',     CASE WHEN a.kg > 0 AND a.custo_log IS NOT NULL
                                 THEN ROUND(a.custo_log / a.kg, 4) END,
        -- C6 pedido minimo (so cidade e so com meta): custo medio por entrega / meta %.
        'pedido_minimo',    CASE WHEN v_dim = 'cidade' AND p_meta_pct IS NOT NULL
                                  AND a.entregas > 0 AND a.custo_log IS NOT NULL
                                 THEN ROUND((a.custo_log / a.entregas) / p_meta_pct, 2) END
      ) ORDER BY a.custo_log DESC NULLS LAST)
      FROM agg a
    ), '[]'::jsonb),
    (SELECT jsonb_build_object(
       'n',                count(*),
       'kg',               ROUND(COALESCE(SUM(kg), 0), 0),
       'faturamento',      ROUND(COALESCE(SUM(fat), 0), 2),
       'custo_log',        ROUND(COALESCE(SUM(custo_log), 0), 2),
       'custo_pct',        CASE WHEN SUM(fat) > 0
                                THEN ROUND(SUM(custo_log) / SUM(fat) * 100, 2) END)
     FROM agg)
  INTO v_itens, v_tot;

  RETURN jsonb_build_object(
    'ok',       true,
    'dimensao', v_dim,
    'escopo',   v_scope->>'modo',
    'meta_pct', p_meta_pct,
    'itens',    v_itens,
    'total',    COALESCE(v_tot, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_bi_log_custo_servir_dim(uuid, date, date, text, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_bi_log_custo_servir_dim(uuid, date, date, text, numeric) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_log_custo_servir_dim(uuid, date, date, text, numeric) TO authenticated;

COMMENT ON FUNCTION public.fn_bi_log_custo_servir_dim(uuid, date, date, text, numeric) IS
  'C3 custo de servir por dimensao: vendedor (C5) ou cidade + pedido minimo (C6 = custo medio por entrega / meta %). Consome a fn_bi_log_custo_nota (nao duplica o rateio) e aplica o fn_bi_comercial_scope. Conserva: soma do custo por dimensao = total rateado de entrega.';
