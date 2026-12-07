-- feat(logistica/motor · C1 fatia2): custo do veiculo-dia pela fonte por placa (combustivel) + qualidade do dado
--
-- Spec PR-C1 §2.1 (erp_contexto_projeto spec-frota-logistica-v2 / CODE_MANUAL_logistica_operacao_e_bi.md):
--   "custo do veiculo-dia ... saidas bi_log_veiculo_dia_mv".
-- Esta fatia entrega o MOTOR do veiculo-dia pela fonte OFICIAL de combustivel (decisao do CEO 27/11):
--   combustivel = NF do ATAK com placa (erp_hub_frota_custo origem='atak', categoria='combustivel').
-- Segue o padrao da fatia1 (funcao SECURITY DEFINER com guarda, nao MV): mais seguro, provavel agora,
-- sem refresh/cron. Manutencao/pneus (titulos), fixos (cadastro) e equipe (folha, so RH/direcao) entram
-- em fatias seguintes somando a este veiculo-dia; o km do dia entra quando o mapa imei->veiculo for ligado.
--
-- 100% ADITIVO. Frioeste (975365cc) SO LEITURA: esta migration NAO escreve nada em dado de cliente.
-- Guarda: SECURITY DEFINER valida a empresa do usuario (get_user_company_ids); REVOKE anon/PUBLIC.
--
-- PROVA RD-38 (Frioeste 975365cc, BEGIN..ROLLBACK, out/26):
--   combustivel casado a veiculo = R$ 96.595,06 / 14.871,78 L (21 veiculos, 100 veiculo-dias).
--   frota de ENTREGAS (uso='entrega' ou PLACA1 em carga 90d) = R$ 69.187,78 / 10.438,57 L (12 placas),
--   reproduz o aceite da spec (R$ 66.793 / 10.058 L, calculado a mao) dentro da tolerancia (decisao
--   Eng. Chefe 30/11 item 3: mostrar a regra e a diferenca em "Qualidade do dado", nunca forcar o numero).
--   Qualidade do dado jan-nov: 353 lancamentos de combustivel SEM veiculo (fica separado do motor).

-- indice de desempenho para o recorte por empresa + categoria + data (alvo <= 1,5 s no mes)
CREATE INDEX IF NOT EXISTS idx_hub_frota_custo_comb_dia
  ON public.erp_hub_frota_custo (company_id, data_custo)
  WHERE categoria = 'combustivel' AND origem = 'atak' AND excluido_em IS NULL;

-- ---------------------------------------------------------------------------
-- 1) Motor do veiculo-dia: uma linha por (veiculo, dia) com o custo de combustivel pela fonte por placa.
--    Soh combustivel casado a veiculo (veiculo_id NOT NULL). O que nao casou vai em (2) Qualidade do dado.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_bi_log_veiculo_dia(
  p_company_id uuid,
  p_de date,
  p_ate date
)
RETURNS TABLE(
  veiculo_id       uuid,
  placa            text,
  marca            text,
  modelo           text,
  tipo             text,
  uso              text,
  eh_entrega       boolean,
  dia              date,
  combustivel_rs   numeric,
  litros           numeric,
  rs_por_litro     numeric,
  lancamentos      bigint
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
  WITH entrega AS (
    -- frota de ENTREGAS: placa aparece como PLACA1 em carga nos ultimos 90 dias (fatia1)
    SELECT DISTINCT public.fn_frota_placa_canonica(NULLIF(f.raw ->> 'PLACA1', '')) AS placa_canon
    FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id
      AND f.dominio = 'comercial_venda_item'
      AND (f.raw ->> 'DATA_MOVTO')::timestamp::date >= (current_date - 90)
      AND NULLIF(f.raw ->> 'PLACA1', '') IS NOT NULL
  ),
  comb AS (
    SELECT c.veiculo_id,
           c.data_custo AS dia,
           sum(c.valor)  AS combustivel_rs,
           sum(c.litros) AS litros,
           count(*)      AS lancamentos
    FROM public.erp_hub_frota_custo c
    WHERE c.company_id = p_company_id
      AND c.excluido_em IS NULL
      AND c.categoria = 'combustivel'
      AND c.origem = 'atak'
      AND c.veiculo_id IS NOT NULL
      AND c.data_custo BETWEEN p_de AND p_ate
    GROUP BY c.veiculo_id, c.data_custo
  )
  SELECT
    v.id,
    v.placa,
    v.marca,
    v.modelo,
    v.tipo,
    v.uso,
    ( v.uso = 'entrega'
      OR public.fn_frota_placa_canonica(v.placa) IN (SELECT placa_canon FROM entrega WHERE placa_canon IS NOT NULL)
    ) AS eh_entrega,
    comb.dia,
    round(comb.combustivel_rs::numeric, 2)                                           AS combustivel_rs,
    round(comb.litros::numeric, 2)                                                   AS litros,
    CASE WHEN comb.litros > 0 THEN round((comb.combustivel_rs / comb.litros)::numeric, 3) END AS rs_por_litro,
    comb.lancamentos
  FROM comb
  JOIN public.erp_hub_frota_veiculo v
    ON v.id = comb.veiculo_id
   AND v.company_id = p_company_id
   AND v.excluido_em IS NULL
  ORDER BY comb.dia, v.placa;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2) Qualidade do dado do motor: combustivel COM veiculo x SEM veiculo no periodo.
--    Mostra a diferenca que a tela precisa exibir (sem placa, outros veiculos, Arla, etc.).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_bi_log_veiculo_dia_qualidade(
  p_company_id uuid,
  p_de date,
  p_ate date
)
RETURNS TABLE(
  combustivel_com_veiculo_rs numeric,
  litros_com_veiculo         numeric,
  lancamentos_com_veiculo    bigint,
  combustivel_sem_veiculo_rs numeric,
  litros_sem_veiculo         numeric,
  lancamentos_sem_veiculo    bigint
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
    round(coalesce(sum(c.valor)  FILTER (WHERE c.veiculo_id IS NOT NULL), 0)::numeric, 2),
    round(coalesce(sum(c.litros) FILTER (WHERE c.veiculo_id IS NOT NULL), 0)::numeric, 2),
    count(*)                     FILTER (WHERE c.veiculo_id IS NOT NULL),
    round(coalesce(sum(c.valor)  FILTER (WHERE c.veiculo_id IS NULL), 0)::numeric, 2),
    round(coalesce(sum(c.litros) FILTER (WHERE c.veiculo_id IS NULL), 0)::numeric, 2),
    count(*)                     FILTER (WHERE c.veiculo_id IS NULL)
  FROM public.erp_hub_frota_custo c
  WHERE c.company_id = p_company_id
    AND c.excluido_em IS NULL
    AND c.categoria = 'combustivel'
    AND c.origem = 'atak'
    AND c.data_custo BETWEEN p_de AND p_ate;
END;
$$;

-- Guarda de acesso: nunca anon/PUBLIC; so authenticated.
REVOKE ALL ON FUNCTION public.fn_bi_log_veiculo_dia(uuid, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_bi_log_veiculo_dia(uuid, date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_log_veiculo_dia(uuid, date, date) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_bi_log_veiculo_dia_qualidade(uuid, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_bi_log_veiculo_dia_qualidade(uuid, date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_log_veiculo_dia_qualidade(uuid, date, date) TO authenticated;

COMMENT ON FUNCTION public.fn_bi_log_veiculo_dia(uuid, date, date) IS
  'C1 motor de logistica: custo do veiculo-dia pela fonte por placa (combustivel NF do ATAK). Marca a frota de entregas. Manutencao/pneus/fixos/equipe e km entram em fatias seguintes.';
COMMENT ON FUNCTION public.fn_bi_log_veiculo_dia_qualidade(uuid, date, date) IS
  'C1 motor de logistica: qualidade do dado do combustivel (com veiculo x sem veiculo), para a tela mostrar a diferenca sem forcar o numero.';
