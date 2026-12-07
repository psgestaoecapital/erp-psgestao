-- BI Logística — resumo agregado NO BANCO (uma só fonte por período).
-- Motivo (P0): a aba "BI Logística" somava faturamento/kg/notas/cargas no cliente,
-- reduzindo sobre o SETOF de fn_bi_log_carga_nota — cortado em 1.000 linhas pela
-- camada REST. Frioeste nov/26 tinha 1.740 notas agrupadas → a tela mostrava só as
-- 1.000 primeiras (1.000 notas / 77 cargas / 189.460 kg / R$ 6.000.747), e R$/kg,
-- R$/entrega e % do faturamento saíam errados (1,50% em vez de 0,83%).
-- Correção: esta função devolve UM objeto já agregado no servidor (sem SETOF, sem
-- corte), com a MESMA semântica de agrupamento do fn_bi_log_carga_nota, e inclui o
-- combustível (total/entrega/litros) para o % do faturamento usar uma só base.
-- Aditiva: NÃO altera fn_bi_log_carga_nota (segue servindo a tabela de detalhe).

CREATE OR REPLACE FUNCTION public.fn_bi_log_resumo(p_company_id uuid, p_de date, p_ate date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'acesso negado a empresa %', p_company_id USING ERRCODE = '42501';
  END IF;
  IF p_de IS NULL OR p_ate IS NULL OR p_ate < p_de THEN
    RAISE EXCEPTION 'periodo invalido (de=% ate=%)', p_de, p_ate USING ERRCODE = '22023';
  END IF;

  WITH g AS (
    -- Mesmo agrupamento de fn_bi_log_carga_nota (carga, nota, cliente_cod).
    SELECT NULLIF(m.carga, '')            AS carga,
           m.nota                         AS nota,
           m.cliente_cod                  AS cliente_cod,
           count(*)                       AS itens,
           coalesce(sum(m.kg), 0)::numeric    AS kg,
           coalesce(sum(m.valor), 0)::numeric AS valor
    FROM public.bi_comercial_venda_item_mv m
    WHERE m.company_id = p_company_id
      AND m.dia BETWEEN p_de AND p_ate
      AND m.nota IS NOT NULL
    GROUP BY NULLIF(m.carga, ''), m.nota, m.cliente_cod
  ),
  com AS (
    SELECT
      count(DISTINCT nota)                                    AS notas,
      count(DISTINCT carga) FILTER (WHERE carga IS NOT NULL)  AS cargas,
      coalesce(sum(itens), 0)                                 AS itens,
      round(coalesce(sum(kg), 0), 2)                          AS kg,
      round(coalesce(sum(valor), 0), 2)                       AS faturamento
    FROM g
  ),
  entrega AS (
    -- frota de ENTREGAS: placa como PLACA1 em carga nos últimos 90 dias (igual ao veículo×dia).
    SELECT DISTINCT public.fn_frota_placa_canonica(NULLIF(f.raw ->> 'PLACA1', '')) AS placa_canon
    FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id
      AND f.dominio = 'comercial_venda_item'
      AND (f.raw ->> 'DATA_MOVTO')::timestamp::date >= (current_date - 90)
      AND NULLIF(f.raw ->> 'PLACA1', '') IS NOT NULL
  ),
  comb AS (
    SELECT c.veiculo_id,
           sum(c.valor)  AS combustivel_rs,
           sum(c.litros) AS litros
    FROM public.erp_hub_frota_custo c
    WHERE c.company_id = p_company_id
      AND c.excluido_em IS NULL
      AND c.categoria = 'combustivel'
      AND c.origem = 'atak'
      AND c.veiculo_id IS NOT NULL
      AND c.data_custo BETWEEN p_de AND p_ate
    GROUP BY c.veiculo_id
  ),
  comb_v AS (
    SELECT comb.combustivel_rs,
           comb.litros,
           ( v.uso = 'entrega'
             OR public.fn_frota_placa_canonica(v.placa) IN (SELECT placa_canon FROM entrega WHERE placa_canon IS NOT NULL)
           ) AS eh_entrega
    FROM comb
    JOIN public.erp_hub_frota_veiculo v
      ON v.id = comb.veiculo_id
     AND v.company_id = p_company_id
     AND v.excluido_em IS NULL
  ),
  fuel AS (
    SELECT
      round(coalesce(sum(combustivel_rs), 0)::numeric, 2)                             AS combustivel,
      round(coalesce(sum(combustivel_rs) FILTER (WHERE eh_entrega), 0)::numeric, 2)   AS combustivel_entrega,
      round(coalesce(sum(litros), 0)::numeric, 2)                                     AS litros
    FROM comb_v
  )
  SELECT jsonb_build_object(
    'de',                  to_char(p_de, 'YYYY-MM-DD'),
    'ate',                 to_char(p_ate, 'YYYY-MM-DD'),
    'faturamento',         com.faturamento,
    'kg',                  com.kg,
    'notas',               com.notas,
    'cargas',              com.cargas,
    'itens',               com.itens,
    'combustivel',         fuel.combustivel,
    'combustivel_entrega', fuel.combustivel_entrega,
    'litros',              fuel.litros
  )
  INTO v_out
  FROM com, fuel;

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_bi_log_resumo(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_log_resumo(uuid, date, date) TO authenticated, service_role;
