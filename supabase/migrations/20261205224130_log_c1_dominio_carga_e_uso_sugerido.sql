-- feat(logistica/motor · C1): fundacao do motor de custo — dominio de cargas do ATAK + sugestao de uso da frota
--
-- Decisao Eng. Chefe (caixa, opcao B): nao esperar a lista manual das 12 placas.
-- O dominio de cargas do ATAK (NUM_CARGA / SERIE_CARGA / PLACA1 / DATA_MOVTO / COD_FUNCIONARIO1)
-- JA esta no banco dentro de ind_atak_fato (dominio 'comercial_venda_item'), importado para a Frioeste.
-- Frota de ENTREGAS = veiculo que aparece como PLACA1 em carga nos ultimos 90 dias.
--
-- 100% ADITIVO. Frioeste (975365cc) SO LEITURA: esta migration NAO escreve nada em dado de cliente.
-- A coluna erp_hub_frota_veiculo.uso ja existe (nullable); a sugestao aqui e CALCULADA e so vira
-- valor quando o usuario confirmar na tela da Frota (nada gravado por migration).
--
-- Guarda: SECURITY DEFINER com validacao de empresa do usuario (get_user_company_ids) e REVOKE anon/PUBLIC.

-- indice de desempenho para o recorte de cargas por empresa + data (alvo <= 1,5 s no mes)
CREATE INDEX IF NOT EXISTS idx_ind_atak_venda_item_carga
  ON public.ind_atak_fato (company_id, ((raw ->> 'DATA_MOVTO')))
  WHERE dominio = 'comercial_venda_item';

-- ---------------------------------------------------------------------------
-- 1) Dominio de cargas do ATAK: uma linha por carga (NUM_CARGA + SERIE_CARGA + data + placa)
--    kg NAO vem daqui (PESO_LIQUIDO do item repete o peso da nota e dobra o kg): o kg vem da MV de vendas no C2.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_bi_log_carga(
  p_company_id uuid,
  p_de date,
  p_ate date
)
RETURNS TABLE(
  num_carga          text,
  serie_carga        text,
  data_movto         date,
  placa1             text,
  placa1_canonica    text,
  cod_motorista      text,
  cod_transportador  text,
  nome_transportador text,
  notas              bigint,
  clientes           bigint,
  itens              bigint,
  cidades            text[]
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
  WITH it AS (
    SELECT
      NULLIF(f.raw ->> 'NUM_CARGA', '')          AS num_carga,
      NULLIF(f.raw ->> 'SERIE_CARGA', '')        AS serie_carga,
      (f.raw ->> 'DATA_MOVTO')::timestamp::date  AS data_movto,
      NULLIF(f.raw ->> 'PLACA1', '')             AS placa1,
      NULLIF(f.raw ->> 'COD_FUNCIONARIO1', '')   AS cod_motorista,
      NULLIF(f.raw ->> 'COD_TRANSPORTADOR1', '') AS cod_transportador,
      NULLIF(f.raw ->> 'NOME_TRANSPORTADOR', '') AS nome_transportador,
      NULLIF(f.raw ->> 'NUM_DOCTO', '')          AS num_docto,
      NULLIF(f.raw ->> 'COD_CLI_FOR', '')        AS cod_cliente,
      NULLIF(f.raw ->> 'CIDADE', '')             AS cidade
    FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id
      AND f.dominio = 'comercial_venda_item'
      AND (f.raw ->> 'DATA_MOVTO')::timestamp::date BETWEEN p_de AND p_ate
      AND NULLIF(f.raw ->> 'NUM_CARGA', '') IS NOT NULL
  )
  SELECT
    it.num_carga,
    it.serie_carga,
    it.data_movto,
    max(it.placa1)                                   AS placa1,
    public.fn_frota_placa_canonica(max(it.placa1))   AS placa1_canonica,
    max(it.cod_motorista)                            AS cod_motorista,
    max(it.cod_transportador)                        AS cod_transportador,
    max(it.nome_transportador)                       AS nome_transportador,
    count(DISTINCT it.num_docto)                     AS notas,
    count(DISTINCT it.cod_cliente)                   AS clientes,
    count(*)                                         AS itens,
    array_agg(DISTINCT it.cidade) FILTER (WHERE it.cidade IS NOT NULL) AS cidades
  FROM it
  GROUP BY it.num_carga, it.serie_carga, it.data_movto;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2) Sugestao de uso da frota (entrega / boiadeiro / apoio / agregado).
--    SO SUGERE: a tela da Frota confirma e grava o valor (nada e gravado aqui).
--    Regra desta fatia: PLACA1 em carga nos ultimos 90 dias -> sugere 'entrega'.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_log_frota_uso_sugerido(
  p_company_id uuid
)
RETURNS TABLE(
  veiculo_id   uuid,
  placa        text,
  marca        text,
  modelo       text,
  tipo         text,
  uso_atual    text,
  uso_sugerido text,
  cargas_90d   bigint,
  base         text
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

  RETURN QUERY
  WITH cargas AS (
    SELECT
      public.fn_frota_placa_canonica(NULLIF(f.raw ->> 'PLACA1', '')) AS placa_canon,
      count(DISTINCT (coalesce(f.raw ->> 'NUM_CARGA', '') || '|' || coalesce(f.raw ->> 'SERIE_CARGA', ''))) AS cargas
    FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id
      AND f.dominio = 'comercial_venda_item'
      AND (f.raw ->> 'DATA_MOVTO')::timestamp::date >= (current_date - 90)
      AND NULLIF(f.raw ->> 'PLACA1', '') IS NOT NULL
    GROUP BY 1
  )
  SELECT
    v.id,
    v.placa,
    v.marca,
    v.modelo,
    v.tipo,
    v.uso AS uso_atual,
    CASE WHEN coalesce(c.cargas, 0) > 0 THEN 'entrega' END AS uso_sugerido,
    coalesce(c.cargas, 0) AS cargas_90d,
    CASE WHEN coalesce(c.cargas, 0) > 0
         THEN 'apareceu como PLACA1 em ' || c.cargas || ' carga(s) nos ultimos 90 dias'
         ELSE 'sem carga nos ultimos 90 dias'
    END AS base
  FROM public.erp_hub_frota_veiculo v
  LEFT JOIN cargas c
    ON c.placa_canon IS NOT NULL
   AND c.placa_canon = public.fn_frota_placa_canonica(v.placa)
  WHERE v.company_id = p_company_id
    AND v.excluido_em IS NULL
  ORDER BY coalesce(c.cargas, 0) DESC, v.placa;
END;
$$;

-- Guarda de acesso: nunca anon/PUBLIC; so authenticated.
REVOKE ALL ON FUNCTION public.fn_bi_log_carga(uuid, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_bi_log_carga(uuid, date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_log_carga(uuid, date, date) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_log_frota_uso_sugerido(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_log_frota_uso_sugerido(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_log_frota_uso_sugerido(uuid) TO authenticated;

COMMENT ON FUNCTION public.fn_bi_log_carga(uuid, date, date) IS
  'C1 motor de logistica: dominio de cargas do ATAK (comercial_venda_item) agregado por carga. kg vem da MV de vendas, nunca do PESO_LIQUIDO do item.';
COMMENT ON FUNCTION public.fn_log_frota_uso_sugerido(uuid) IS
  'C1 motor de logistica: sugere o uso do veiculo (entrega se aparece como PLACA1 em carga nos ultimos 90 dias). Apenas sugestao; a confirmacao e gravada pela tela da Frota.';
