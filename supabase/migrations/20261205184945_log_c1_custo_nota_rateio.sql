-- feat(logistica/motor · C1 fatia4): rateio do custo veiculo-dia -> carga -> nota/cliente
--
-- Spec PR-C1 (erp_contexto_projeto spec-frota-logistica-v2 / docs/handoff/CODE_MANUAL_logistica_operacao_e_bi.md):
--   "custo do veiculo-dia (...) -> carga -> nota/cliente POR t.km E POR entrega (os dois criterios visiveis);
--    saidas bi_log_veiculo_dia_mv e bi_log_custo_nota_mv".
-- Aceite C1 (secao 6): "soma das notas = soma dos veiculos-dia".
--
-- Esta fatia entrega o RATEIO por nota/cliente, consumindo as fatias anteriores:
--   - fatia2 (#7542) fn_bi_log_veiculo_dia: custo do veiculo-dia (hoje so combustivel; manutencao/pneus/
--     fixos/equipe somam a este veiculo-dia nas fatias seguintes, e o rateio cresce sozinho);
--   - fatia3 (#7547) fn_bi_log_carga_nota: ponte carga -> nota/cliente com kg pela MV de vendas.
--
-- COMO O CUSTO DESCE ATE A NOTA (provado no dado, RD-38):
--   O combustivel e lancado por PLACA + DIA (erp_hub_frota_custo origem='atak'), NAO por carga. Um
--   casamento por (placa, dia) exato so cobre R$ 33.048 dos R$ 96.595 (o abastecimento e o dia da
--   entrega quase nunca coincidem). Por isso o rateio e feito no nivel PLACA x PERIODO: o custo do
--   veiculo no periodo e repartido entre as notas que aquele veiculo (PLACA1 nas cargas do ATAK)
--   entregou no periodo. Isso CONSERVA (soma das notas = soma dos veiculos-dia das placas de entrega)
--   e so considera a FROTA DE ENTREGA (placa que aparece em carga); boiadeiro/apoio/agregado, que tem
--   combustivel mas nenhuma nota, ficam de fora do rateio e aparecem em "Qualidade do dado".
--
--   Dois criterios visiveis (decisao da spec):
--     - POR ENTREGA: custo do veiculo / numero de notas do veiculo (igual por nota);
--     - POR KG: custo do veiculo x kg da nota / kg total do veiculo (kg pela MV, nunca PESO_LIQUIDO cru).
--   O criterio POR t.km entra quando a distancia (IBGE/GPS) estiver ligada (C4); ate la, POR KG e o
--   proxy da dimensao de volume. Os valores sao retornados SEM arredondar (o soma bate exato); a tela
--   arredonda na exibicao.
--
-- 100% ADITIVO. Frioeste (975365cc) SO LEITURA: esta migration NAO escreve nada em dado de cliente.
-- Independente da fatia1 (#7536): le ind_atak_fato direto, nao a fn_bi_log_carga.
-- Guarda: SECURITY DEFINER valida a empresa do usuario (get_user_company_ids); REVOKE anon/PUBLIC.
--
-- PROVA RD-38 (Frioeste 975365cc, out/26, BEGIN..ROLLBACK, SELECT equivalente ao corpo):
--   veiculo-dia (combustivel casado a veiculo) = R$ 96.595,06 (21 veiculos);
--   frota de ENTREGA (12 placas que aparecem em carga) = R$ 69.187,78 -> TODO rateado;
--   soma por kg = R$ 69.187,78 (bate exato com o veiculo-dia de entrega -> aceite "soma notas = soma veiculos-dia");
--   1.852 notas rateadas, 352.869,30 kg (= 352,9 t da secao 1 da spec);
--   combustivel so: R$ 37,36 por entrega e R$ 0,1961 por kg (o alvo R$ 86,17/entrega e R$ 0,44/kg inclui
--     manutencao/fixos/equipe, que entram nas fatias seguintes somando ao veiculo-dia);
--   124 notas sem placa de entrega com combustivel -> ficam com custo nulo e aparecem em "Qualidade do dado".

-- ---------------------------------------------------------------------------
-- 1) Rateio por (carga, nota): uma linha por nota, com o custo do combustivel do veiculo repartido
--    por entrega e por kg. Notas sem placa de entrega com custo vem com custo nulo (tem_custo=false).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_bi_log_custo_nota(
  p_company_id uuid,
  p_de date,
  p_ate date
)
RETURNS TABLE(
  carga             text,
  nota              text,
  dia               date,
  cliente_cod       text,
  cliente           text,
  cidade            text,
  placa             text,
  kg                numeric,
  valor             numeric,
  tem_custo_veiculo boolean,
  custo_por_entrega numeric,
  custo_por_kg      numeric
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
  WITH vd AS (
    -- custo do veiculo no periodo (fatia2: combustivel casado a veiculo), por placa canonica
    SELECT public.fn_frota_placa_canonica(v.placa) AS placa_canon,
           sum(c.valor) AS custo_rs
    FROM public.erp_hub_frota_custo c
    JOIN public.erp_hub_frota_veiculo v
      ON v.id = c.veiculo_id AND v.company_id = p_company_id AND v.excluido_em IS NULL
    WHERE c.company_id = p_company_id
      AND c.excluido_em IS NULL
      AND c.categoria = 'combustivel'
      AND c.origem = 'atak'
      AND c.veiculo_id IS NOT NULL
      AND c.data_custo BETWEEN p_de AND p_ate
    GROUP BY 1
  ),
  carga_placa AS (
    -- placa canonica de cada carga (PLACA1 do ATAK)
    SELECT NULLIF(trim(f.raw ->> 'NUM_CARGA'), '') AS carga,
           public.fn_frota_placa_canonica(max(NULLIF(f.raw ->> 'PLACA1', ''))) AS placa_canon
    FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id
      AND f.dominio = 'comercial_venda_item'
      AND (f.raw ->> 'DATA_MOVTO')::timestamp::date BETWEEN p_de AND p_ate
      AND NULLIF(f.raw ->> 'NUM_CARGA', '') IS NOT NULL
    GROUP BY 1
  ),
  nota AS (
    -- corpo da fn_bi_log_carga_nota, com a placa da carga agregada
    SELECT NULLIF(m.carga, '')                       AS carga,
           m.nota,
           min(m.dia)                                AS dia,
           m.cliente_cod,
           max(m.cliente)                            AS cliente,
           max(m.cidade)                             AS cidade,
           cp.placa_canon,
           coalesce(sum(m.kg), 0)::numeric           AS kg,
           coalesce(sum(m.valor), 0)::numeric        AS valor
    FROM public.bi_comercial_venda_item_mv m
    LEFT JOIN carga_placa cp ON cp.carga = NULLIF(m.carga, '')
    WHERE m.company_id = p_company_id
      AND m.dia BETWEEN p_de AND p_ate
      AND m.nota IS NOT NULL
    GROUP BY NULLIF(m.carga, ''), m.nota, m.cliente_cod, cp.placa_canon
  ),
  placa_agg AS (
    -- por placa de entrega COM custo: numero de notas e kg total (base do rateio)
    SELECT n.placa_canon,
           count(*)   AS notas,
           sum(n.kg)  AS kg_total
    FROM nota n
    JOIN vd ON vd.placa_canon = n.placa_canon
    WHERE n.placa_canon IS NOT NULL
    GROUP BY n.placa_canon
  )
  SELECT
    n.carga,
    n.nota,
    n.dia,
    n.cliente_cod,
    n.cliente,
    n.cidade,
    n.placa_canon                                                       AS placa,
    round(n.kg, 2)                                                      AS kg,
    round(n.valor, 2)                                                   AS valor,
    (vd.placa_canon IS NOT NULL)                                        AS tem_custo_veiculo,
    CASE WHEN pa.notas > 0    THEN vd.custo_rs / pa.notas          END  AS custo_por_entrega,
    CASE WHEN pa.kg_total > 0 THEN vd.custo_rs * n.kg / pa.kg_total END  AS custo_por_kg
  FROM nota n
  LEFT JOIN vd        ON vd.placa_canon = n.placa_canon
  LEFT JOIN placa_agg pa ON pa.placa_canon = n.placa_canon
  ORDER BY n.carga NULLS LAST, n.nota;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2) Qualidade do rateio: prova o aceite "soma das notas = soma dos veiculos-dia" e mostra o que NAO
--    desceu para nota (veiculo sem carga = boiadeiro/apoio) e as notas sem custo de veiculo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_bi_log_custo_nota_qualidade(
  p_company_id uuid,
  p_de date,
  p_ate date
)
RETURNS TABLE(
  veiculo_dia_total_rs       numeric,  -- todo combustivel casado a veiculo
  veiculo_entrega_rs         numeric,  -- placas de entrega (tem carga) -> rateado nas notas
  veiculo_sem_carga_rs       numeric,  -- placas sem carga (boiadeiro/apoio) -> nao rateavel
  custo_rateado_rs           numeric,  -- soma do rateio por kg (= veiculo_entrega_rs; aceite)
  notas_rateadas             bigint,
  kg_rateado                 numeric,
  notas_sem_custo_veiculo    bigint,   -- notas cuja placa nao tem combustivel casado
  rs_por_entrega             numeric,
  rs_por_kg                  numeric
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
  WITH vd AS (
    SELECT public.fn_frota_placa_canonica(v.placa) AS placa_canon, sum(c.valor) AS custo_rs
    FROM public.erp_hub_frota_custo c
    JOIN public.erp_hub_frota_veiculo v
      ON v.id = c.veiculo_id AND v.company_id = p_company_id AND v.excluido_em IS NULL
    WHERE c.company_id = p_company_id AND c.excluido_em IS NULL
      AND c.categoria = 'combustivel' AND c.origem = 'atak' AND c.veiculo_id IS NOT NULL
      AND c.data_custo BETWEEN p_de AND p_ate
    GROUP BY 1
  ),
  carga_placa AS (
    SELECT NULLIF(trim(f.raw ->> 'NUM_CARGA'), '') AS carga,
           public.fn_frota_placa_canonica(max(NULLIF(f.raw ->> 'PLACA1', ''))) AS placa_canon
    FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id AND f.dominio = 'comercial_venda_item'
      AND (f.raw ->> 'DATA_MOVTO')::timestamp::date BETWEEN p_de AND p_ate
      AND NULLIF(f.raw ->> 'NUM_CARGA', '') IS NOT NULL
    GROUP BY 1
  ),
  nota AS (
    SELECT NULLIF(m.carga, '') AS carga, m.nota, cp.placa_canon, coalesce(sum(m.kg),0)::numeric AS kg
    FROM public.bi_comercial_venda_item_mv m
    LEFT JOIN carga_placa cp ON cp.carga = NULLIF(m.carga, '')
    WHERE m.company_id = p_company_id AND m.dia BETWEEN p_de AND p_ate AND m.nota IS NOT NULL
    GROUP BY NULLIF(m.carga, ''), m.nota, cp.placa_canon
  ),
  placa_agg AS (
    SELECT n.placa_canon, count(*) AS notas, sum(n.kg) AS kg_total
    FROM nota n JOIN vd ON vd.placa_canon = n.placa_canon
    WHERE n.placa_canon IS NOT NULL GROUP BY n.placa_canon
  ),
  rateio AS (
    SELECT n.kg,
           vd.custo_rs / pa.notas            AS custo_entrega,
           vd.custo_rs * n.kg / NULLIF(pa.kg_total, 0) AS custo_kg
    FROM nota n
    JOIN vd ON vd.placa_canon = n.placa_canon
    JOIN placa_agg pa ON pa.placa_canon = n.placa_canon
  )
  SELECT
    round((SELECT sum(custo_rs) FROM vd), 2),
    round((SELECT coalesce(sum(custo_rs),0) FROM vd WHERE placa_canon IN (SELECT placa_canon FROM placa_agg)), 2),
    round((SELECT coalesce(sum(custo_rs),0) FROM vd WHERE placa_canon NOT IN (SELECT placa_canon FROM placa_agg)), 2),
    round(coalesce(sum(r.custo_kg), 0), 2),
    (SELECT count(*) FROM rateio),
    round(coalesce((SELECT sum(kg) FROM rateio), 0), 2),
    (SELECT count(*) FROM nota WHERE placa_canon IS NULL OR placa_canon NOT IN (SELECT placa_canon FROM placa_agg)),
    round(coalesce((SELECT sum(custo_entrega) FROM rateio), 0) / NULLIF((SELECT count(*) FROM rateio), 0), 2),
    round(coalesce((SELECT sum(custo_kg) FROM rateio), 0) / NULLIF((SELECT sum(kg) FROM rateio), 0), 4)
  FROM rateio r;
END;
$$;

-- Guarda de acesso: nunca anon/PUBLIC; so authenticated.
REVOKE ALL ON FUNCTION public.fn_bi_log_custo_nota(uuid, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_bi_log_custo_nota(uuid, date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_log_custo_nota(uuid, date, date) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_bi_log_custo_nota_qualidade(uuid, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_bi_log_custo_nota_qualidade(uuid, date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_log_custo_nota_qualidade(uuid, date, date) TO authenticated;

COMMENT ON FUNCTION public.fn_bi_log_custo_nota(uuid, date, date) IS
  'C1 motor de logistica: rateio do custo do veiculo-dia (hoje combustivel) ate a nota/cliente, por entrega e por kg, no nivel placa x periodo. Base do "custo de servir" (C3). Conserva: soma das notas = soma dos veiculos-dia de entrega.';
COMMENT ON FUNCTION public.fn_bi_log_custo_nota_qualidade(uuid, date, date) IS
  'C1 motor de logistica: qualidade do rateio (prova soma notas = soma veiculos-dia, mostra veiculo sem carga e notas sem custo), para a tela exibir a diferenca sem forcar o numero.';
