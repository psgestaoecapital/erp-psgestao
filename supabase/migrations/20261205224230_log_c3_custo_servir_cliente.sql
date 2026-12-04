-- feat(logistica/bi · C3 fatia 1): "Custo de servir" por cliente (banco)
--
-- Spec PR-C3 (erp_contexto_projeto spec-frota-logistica-v2 / docs/handoff/CODE_MANUAL_logistica_operacao_e_bi.md §2.2 e §3.C):
--   C1 "Custo de entrega por cliente", C2 "Margem depois do frete por cliente" e
--   C3 "Mais caros de atender (quadrante volume x custo %)".
--   "Vendedor: SO os seus clientes, pelo fn_bi_comercial_scope."
--
-- Esta fatia entrega a RPC do nivel CLIENTE (C1+C2+C3). As fatias seguintes somam a aba:
--   custo por vendedor/cidade (C5), pedido minimo por cidade (C6) e a UI no BI Comercial.
--
-- COMO (RD-38): consome a fn_bi_log_custo_nota ja em producao (#7559) — nao duplica o rateio.
--   custo_por_entrega da nota e somado por cliente (= custo logistico do cliente no periodo);
--   faturamento = soma do valor das notas entregues; margem depois do frete = faturamento - custo;
--   custo % = custo / faturamento. O quadrante compara o cliente com a MEDIANA do escopo
--   (volume em kg x custo %): quem esta acima nas duas pontas e "mais caro de atender".
--
-- ESCOPO (fn_bi_comercial_scope, mesma regra da fn_bi_comercial_analise):
--   lider ve a empresa toda; vendedor ve SO os clientes que ele atendeu no periodo (cod da MV).
--
-- 100% ADITIVO. Frioeste (975365cc) SO LEITURA: esta migration NAO escreve em dado de cliente.
-- Guarda: SECURITY DEFINER valida a empresa do usuario (get_user_company_ids); REVOKE anon/PUBLIC.
-- Custo por CLIENTE (nao por pessoa) -> fora do perimetro LGPD de salario/custo-por-pessoa (RH/direcao).
--
-- PROVA RD-38 (Frioeste 975365cc, out/26, BEGIN..ROLLBACK, SELECT equivalente ao corpo):
--   456 clientes; soma do custo logistico por cliente = R$ 69.187,78
--     (= exatamente o total rateado da fn_bi_log_custo_nota de entrega -> conservacao mantida);
--   faturamento das notas entregues = R$ 11.585.223,62; custo = 0,60% do faturamento (so combustivel;
--     o alvo 1,45% inclui manutencao/fixos/equipe, que entram no motor nas fatias seguintes e sobem sozinhos);
--   R$ 0,1875/kg; 456/456 clientes com vendedor casado (o escopo por vendedor funciona).

-- ---------------------------------------------------------------------------
-- Custo de servir por cliente (C1 custo de entrega, C2 margem apos frete, C3 quadrante).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_bi_log_custo_servir(
  p_company_id uuid,
  p_de date,
  p_ate date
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
  v_itens jsonb;
  v_tot   jsonb;
BEGIN
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'acesso negado a empresa %', p_company_id USING ERRCODE = '42501';
  END IF;
  IF p_de IS NULL OR p_ate IS NULL OR p_ate < p_de THEN
    RAISE EXCEPTION 'periodo invalido (de=% ate=%)', p_de, p_ate USING ERRCODE = '22023';
  END IF;

  v_scope := public.fn_bi_comercial_scope(p_company_id);
  IF v_scope->>'modo' = 'sem_acesso' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_comercial');
  END IF;
  -- vendedor ve so os proprios clientes (cod da MV); lider ve todos.
  v_vend := CASE WHEN v_scope->>'modo' = 'vendedor' THEN v_scope->>'cod' END;

  WITH cn AS (
    SELECT * FROM public.fn_bi_log_custo_nota(p_company_id, p_de, p_ate)
  ),
  -- vendedor predominante (maior faturamento) e lista de vendedores por cliente no periodo.
  vend AS (
    SELECT m.cliente_cod,
           (array_agg(m.vendedor ORDER BY m.valor DESC NULLS LAST))[1] AS vendedor,
           array_remove(array_agg(DISTINCT m.vendedor), NULL)          AS vendedores
    FROM public.bi_comercial_venda_item_mv m
    WHERE m.company_id = p_company_id
      AND m.dia BETWEEN p_de AND p_ate
    GROUP BY m.cliente_cod
  ),
  cli AS (
    SELECT cn.cliente_cod,
           max(cn.cliente)                                                     AS cliente,
           v.vendedor,
           v.vendedores,
           sum(cn.kg)                                                          AS kg,
           sum(cn.valor)                                                       AS fat,
           sum(cn.custo_por_entrega)                                           AS custo_log,
           count(DISTINCT cn.dia) FILTER (WHERE cn.custo_por_entrega IS NOT NULL) AS entregas
    FROM cn
    LEFT JOIN vend v ON v.cliente_cod = cn.cliente_cod
    GROUP BY cn.cliente_cod, v.vendedor, v.vendedores
  ),
  cli_scope AS (
    SELECT * FROM cli
    WHERE v_vend IS NULL OR vendedores @> ARRAY[v_vend]
  ),
  -- medianas do escopo para o quadrante (volume em kg x custo %).
  med AS (
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY kg)                           AS kg_med,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY custo_log / NULLIF(fat, 0))   AS pct_med
    FROM cli_scope
    WHERE fat > 0 AND custo_log IS NOT NULL
  )
  SELECT
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'cliente_cod',      c.cliente_cod,
        'cliente',          c.cliente,
        'vendedor',         c.vendedor,
        'kg',               ROUND(c.kg, 0),
        'faturamento',      ROUND(c.fat, 2),
        'custo_log',        ROUND(c.custo_log, 2),
        'custo_pct',        CASE WHEN c.fat > 0 AND c.custo_log IS NOT NULL
                                 THEN ROUND(c.custo_log / c.fat * 100, 2) END,
        'margem_pos_frete', ROUND(c.fat - COALESCE(c.custo_log, 0), 2),
        'entregas',         c.entregas,
        'custo_por_entrega',CASE WHEN c.entregas > 0 THEN ROUND(c.custo_log / c.entregas, 2) END,
        'custo_por_kg',     CASE WHEN c.kg > 0 AND c.custo_log IS NOT NULL
                                 THEN ROUND(c.custo_log / c.kg, 4) END,
        'quadrante',        CASE
            WHEN c.fat <= 0 OR c.custo_log IS NULL THEN 'sem_dado'
            WHEN c.kg >= m.kg_med AND c.custo_log / c.fat >= m.pct_med THEN 'alto_volume_alto_custo'
            WHEN c.kg >= m.kg_med                                     THEN 'alto_volume_baixo_custo'
            WHEN c.custo_log / c.fat >= m.pct_med                     THEN 'baixo_volume_alto_custo'
            ELSE 'baixo_volume_baixo_custo' END
      ) ORDER BY c.custo_log / NULLIF(c.fat, 0) DESC NULLS LAST)
      FROM cli_scope c CROSS JOIN med m
    ), '[]'::jsonb),
    (SELECT jsonb_build_object(
       'n',                count(*),
       'kg',               ROUND(COALESCE(SUM(kg), 0), 0),
       'faturamento',      ROUND(COALESCE(SUM(fat), 0), 2),
       'custo_log',        ROUND(COALESCE(SUM(custo_log), 0), 2),
       'custo_pct',        CASE WHEN SUM(fat) > 0
                                THEN ROUND(SUM(custo_log) / SUM(fat) * 100, 2) END,
       'margem_pos_frete', ROUND(COALESCE(SUM(fat), 0) - COALESCE(SUM(custo_log), 0), 2))
     FROM cli_scope)
  INTO v_itens, v_tot;

  RETURN jsonb_build_object(
    'ok',     true,
    'escopo', v_scope->>'modo',
    'itens',  v_itens,
    'total',  COALESCE(v_tot, '{}'::jsonb)
  );
END;
$$;

-- Guarda de acesso: nunca anon/PUBLIC; so authenticated.
REVOKE ALL ON FUNCTION public.fn_bi_log_custo_servir(uuid, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_bi_log_custo_servir(uuid, date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_log_custo_servir(uuid, date, date) TO authenticated;

COMMENT ON FUNCTION public.fn_bi_log_custo_servir(uuid, date, date) IS
  'C3 custo de servir por cliente: custo de entrega (C1), margem depois do frete (C2) e quadrante volume x custo % (C3). Consome a fn_bi_log_custo_nota (nao duplica o rateio) e aplica o fn_bi_comercial_scope (vendedor ve so os proprios clientes). Conserva: soma do custo por cliente = total rateado de entrega.';
