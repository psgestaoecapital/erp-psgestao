-- RADAR LEGISLATIVO · Decreto 13.194/2026 art. 606 — estoque de abertura em 31/12/2026
-- para o CRÉDITO DE TRANSIÇÃO da Reforma Tributária (IBS/CBS). Prazo: 31/12/2026.
--
-- Esta migration SÓ ACRESCENTA uma função de LEITURA (SECURITY DEFINER) que devolve a
-- posição de estoque de uma empresa em uma data (saldo físico por produto + custo unitário
-- conhecido na data + valor). Aditiva, não altera estrutura, não escreve em dado de cliente,
-- não toca na Pdois (CEO 29/11). RD-38: lógica provada na DEMO Comércio GE (ver corpo da PR).
--
-- Regra de saldo: mesma convenção da fn_estoque_saldo_por_local viva
--   entrada/ajuste_positivo = +   ·   saida/venda/ajuste_negativo = -
-- Custo na data: último custo_unitário > 0 conhecido até a data, por produto (último movimento).
-- Saldo NEGATIVO é anomalia de dado (mais saída que entrada) e NÃO é estoque de abertura: a
-- função marca cada linha com `positivo` para o relatório somar só o estoque físico (saldo > 0).
--
-- Guarda multi-tenant: a empresa recebida tem de estar no escopo do usuário (get_user_company_ids()).
-- REVOKE anon/PUBLIC; GRANT EXECUTE só para authenticated.

CREATE OR REPLACE FUNCTION public.fn_fiscal_estoque_abertura(
  p_company_id uuid,
  p_data       date DEFAULT DATE '2026-12-31'
)
RETURNS TABLE(
  produto_id      uuid,
  saldo           numeric,
  custo_unitario  numeric,
  valor_total     numeric,
  positivo        boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  -- valida a empresa recebida: só empresa do escopo do usuário autenticado
  IF p_company_id IS NULL
     OR NOT (p_company_id IN (SELECT get_user_company_ids())) THEN
    RAISE EXCEPTION 'empresa fora do escopo do usuario'
      USING ERRCODE = '42501';
  END IF;

  IF p_data IS NULL THEN
    RAISE EXCEPTION 'informe a data da posicao de estoque'
      USING ERRCODE = '22004';
  END IF;

  RETURN QUERY
  WITH mov AS (
    SELECT m.produto_id,
           m.tipo,
           m.quantidade,
           m.custo_unitario,
           m.data_movimento
    FROM erp_estoque_movimentacoes m
    WHERE m.company_id = p_company_id
      AND m.produto_id IS NOT NULL
      -- posição no fim do dia p_data (horário de Brasília)
      AND (m.data_movimento AT TIME ZONE 'America/Sao_Paulo')::date <= p_data
  ),
  saldo_cte AS (
    SELECT mv.produto_id,
           SUM(
             CASE
               WHEN mv.tipo IN ('entrada', 'ajuste_positivo') THEN mv.quantidade
               WHEN mv.tipo IN ('saida', 'venda', 'ajuste_negativo') THEN -mv.quantidade
               ELSE 0
             END
           )::numeric AS saldo
    FROM mov mv
    GROUP BY mv.produto_id
  ),
  custo_cte AS (
    SELECT DISTINCT ON (mv.produto_id)
           mv.produto_id,
           mv.custo_unitario
    FROM mov mv
    WHERE mv.custo_unitario IS NOT NULL
      AND mv.custo_unitario > 0
    ORDER BY mv.produto_id, mv.data_movimento DESC
  )
  SELECT s.produto_id,
         s.saldo,
         COALESCE(c.custo_unitario, 0)::numeric                       AS custo_unitario,
         ROUND(s.saldo * COALESCE(c.custo_unitario, 0), 2)::numeric   AS valor_total,
         (s.saldo > 0)                                                AS positivo
  FROM saldo_cte s
  LEFT JOIN custo_cte c ON c.produto_id = s.produto_id
  WHERE s.saldo <> 0
  ORDER BY (s.saldo > 0) DESC, valor_total DESC;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_estoque_abertura(uuid, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_estoque_abertura(uuid, date) TO authenticated;

COMMENT ON FUNCTION public.fn_fiscal_estoque_abertura(uuid, date) IS
  'Posição de estoque de abertura por produto em uma data (saldo + custo + valor), base do '
  'crédito de transição da Reforma Tributária (Decreto 13.194/2026 art. 606). '
  'Leitura, SECURITY DEFINER, guarda por get_user_company_ids(). positivo=false é anomalia de dado.';
