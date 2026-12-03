-- feat(logistica/motor · C1 fatia3): bridge carga -> nota/cliente com kg pela MV de vendas
--
-- Spec PR-C1 (erp_contexto_projeto spec-frota-logistica-v2 / CODE_MANUAL_logistica_operacao_e_bi.md):
--   "carga -> nota/cliente; ... kg pela MV de vendas (nunca PESO_LIQUIDO do item)".
-- A fatia1 (fn_bi_log_carga) agrega por CARGA e DEIXOU o kg de fora de proposito
--   ("o kg vem da MV de vendas no C2"), porque PESO_LIQUIDO do item repete o peso da nota e dobra o kg.
-- Esta fatia entrega a ponte ATOMICA por (carga, nota): cliente, cidade, kg e faturamento vindos da
--   MV oficial de vendas (bi_comercial_venda_item_mv), que ja consolida o item sem dupla contagem.
--   E a base que o rateio de custo por nota (bi_log_custo_nota) e o "custo de servir" (C3) precisam.
--
-- 100% ADITIVO. Frioeste (975365cc) SO LEITURA: esta migration NAO escreve nada em dado de cliente.
-- Guarda: SECURITY DEFINER valida a empresa do usuario (get_user_company_ids); REVOKE anon/PUBLIC.
--
-- PROVA RD-38 (Frioeste 975365cc, out/26, SELECT equivalente ao corpo da funcao):
--   1.976 linhas (uma por nota), 154 cargas, 1.976 notas, 456 clientes,
--   635.647,05 kg, R$ 11.585.223,62 de faturamento, 65 notas sem carga.
--   kg pela MV (nunca PESO_LIQUIDO do item); o valor consolida 5.118 itens sem dupla contagem.

-- ---------------------------------------------------------------------------
-- Bridge por (carga, nota): uma linha por nota dentro de cada carga, com o kg e o faturamento
-- consolidados pela MV de vendas. carga = chave da propria MV (casa com fn_bi_log_carga por carga).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_bi_log_carga_nota(
  p_company_id uuid,
  p_de date,
  p_ate date
)
RETURNS TABLE(
  carga        text,
  nota         text,
  dia          date,
  cliente_cod  text,
  cliente      text,
  cidade       text,
  transportador text,
  itens        bigint,
  kg           numeric,
  valor        numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'acesso negado a empresa %', p_company_id USING ERRCODE = '42501';
  END IF;
  IF p_de IS NULL OR p_ate IS NULL OR p_ate < p_de THEN
    RAISE EXCEPTION 'periodo invalido (de=% ate=%)', p_de, p_ate USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    NULLIF(m.carga, '')                                 AS carga,
    m.nota,
    min(m.dia)                                          AS dia,
    m.cliente_cod,
    max(m.cliente)                                      AS cliente,
    max(m.cidade)                                       AS cidade,
    max(m.transportador)                                AS transportador,
    count(*)                                            AS itens,
    round(coalesce(sum(m.kg), 0)::numeric, 2)           AS kg,
    round(coalesce(sum(m.valor), 0)::numeric, 2)        AS valor
  FROM public.bi_comercial_venda_item_mv m
  WHERE m.company_id = p_company_id
    AND m.dia BETWEEN p_de AND p_ate
    AND m.nota IS NOT NULL
  GROUP BY NULLIF(m.carga, ''), m.nota, m.cliente_cod
  ORDER BY NULLIF(m.carga, '') NULLS LAST, m.nota;
END;
$$;

-- Guarda de acesso: nunca anon/PUBLIC; so authenticated.
REVOKE ALL ON FUNCTION public.fn_bi_log_carga_nota(uuid, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_bi_log_carga_nota(uuid, date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_log_carga_nota(uuid, date, date) TO authenticated;

COMMENT ON FUNCTION public.fn_bi_log_carga_nota(uuid, date, date) IS
  'C1 motor de logistica: ponte carga -> nota/cliente com kg e faturamento pela MV oficial de vendas (bi_comercial_venda_item_mv), sem dupla contagem de PESO_LIQUIDO. Base do rateio de custo por nota e do custo de servir (C3).';
