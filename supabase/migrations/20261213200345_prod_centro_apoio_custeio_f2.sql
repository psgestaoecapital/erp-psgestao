-- Custeio por absorção (Indústria, genérico) · Fatia F2a — Centros e rateio do APOIO
-- Épico Custeio por absorção (CEO 10/12, contexto e269c956). F1 = #8463 (fn_prod_montar_custo_posto).
-- Esta fatia é ADITIVA e NÃO altera a F1: (1) classifica o centro (produtivo/apoio/admin-comercial),
-- (2) guarda o custo mensal do centro de APOIO por competência, (3) calcula o rateio do apoio aos
-- setores PRODUTIVOS por direcionador. A fatia F2b liga o resultado ao fn_prod_montar_custo_posto.
-- Genérico por ramo: nada de bovino/frigorífico no código.
-- Base legal (parâmetro, "a confirmar com o contador" — RD-107): CPC 16 (R1) itens 10-16;
-- Decreto 9.580/2018 art. 302.

-- 1) Tipo do centro no setor (ADITIVO; default 'produtivo' mantém o comportamento atual da F1)
ALTER TABLE public.prod_setor
  ADD COLUMN IF NOT EXISTS tipo_centro text NOT NULL DEFAULT 'produtivo';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'prod_setor_tipo_centro_chk') THEN
    ALTER TABLE public.prod_setor
      ADD CONSTRAINT prod_setor_tipo_centro_chk
      CHECK (tipo_centro IN ('produtivo','apoio','admin_comercial'));
  END IF;
END $$;

COMMENT ON COLUMN public.prod_setor.tipo_centro IS
  'Tipo do centro de custo: produtivo | apoio (apoio à produção, rateado aos produtivos) | admin_comercial (rateio gerencial, F3).';

-- 2) Custo mensal do centro de APOIO + direcionador do rateio
CREATE TABLE IF NOT EXISTS public.prod_centro_apoio_custo (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL,
  plant_id      uuid NOT NULL,
  setor_id      uuid NOT NULL REFERENCES public.prod_setor(id) ON DELETE CASCADE,
  competencia   date NOT NULL,
  custo_mensal  numeric NOT NULL DEFAULT 0 CHECK (custo_mensal >= 0),
  direcionador  text NOT NULL DEFAULT 'horas_posto' CHECK (direcionador IN ('horas_posto')),
  observacao    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid DEFAULT auth.uid(),
  CONSTRAINT prod_centro_apoio_custo_uq UNIQUE (company_id, plant_id, setor_id, competencia)
);

COMMENT ON TABLE public.prod_centro_apoio_custo IS
  'Custo mensal de cada centro de APOIO à produção, por competência, e o direcionador do rateio aos setores produtivos (F2 custeio por absorção). Direcionador disponível: horas_posto (horas de operação dos postos). Outros (consumo, horas de OS, kg) entram na F2b.';

CREATE INDEX IF NOT EXISTS prod_centro_apoio_custo_cmp_idx
  ON public.prod_centro_apoio_custo (company_id, plant_id, competencia);

ALTER TABLE public.prod_centro_apoio_custo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_centro_apoio_custo FROM anon, PUBLIC;
GRANT SELECT ON public.prod_centro_apoio_custo TO authenticated;

DROP POLICY IF EXISTS prod_centro_apoio_custo_rw ON public.prod_centro_apoio_custo;
CREATE POLICY prod_centro_apoio_custo_rw ON public.prod_centro_apoio_custo
  FOR ALL
  USING ((company_id IN (SELECT get_user_company_ids())) OR is_admin())
  WITH CHECK ((company_id IN (SELECT get_user_company_ids())) OR is_admin());

-- 3) Gravar o custo do centro de apoio (valida empresa, planta e setor) — escrita só por função
CREATE OR REPLACE FUNCTION public.fn_prod_centro_apoio_salvar(
  p_company_id uuid, p_plant_id uuid, p_setor_id uuid,
  p_competencia date, p_custo_mensal numeric,
  p_direcionador text DEFAULT 'horas_posto', p_observacao text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_comp date := date_trunc('month', p_competencia)::date;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM prod_setor s
                  WHERE s.id = p_setor_id AND s.company_id = p_company_id AND s.plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Setor não encontrado nesta planta.');
  END IF;
  IF COALESCE(p_direcionador, 'horas_posto') <> 'horas_posto' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Direcionador ainda não disponível (use horas_posto).');
  END IF;

  -- marca o setor como centro de apoio (idempotente)
  UPDATE prod_setor SET tipo_centro = 'apoio', updated_at = now()
   WHERE id = p_setor_id AND company_id = p_company_id AND plant_id = p_plant_id AND tipo_centro <> 'apoio';

  INSERT INTO prod_centro_apoio_custo (company_id, plant_id, setor_id, competencia, custo_mensal, direcionador, observacao)
  VALUES (p_company_id, p_plant_id, p_setor_id, v_comp, COALESCE(p_custo_mensal, 0), 'horas_posto', p_observacao)
  ON CONFLICT (company_id, plant_id, setor_id, competencia)
  DO UPDATE SET custo_mensal = EXCLUDED.custo_mensal, direcionador = EXCLUDED.direcionador,
                observacao = EXCLUDED.observacao, updated_at = now()
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'setor_id', p_setor_id, 'competencia', v_comp);
END $function$;

REVOKE ALL ON FUNCTION public.fn_prod_centro_apoio_salvar(uuid,uuid,uuid,date,numeric,text,text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_prod_centro_apoio_salvar(uuid,uuid,uuid,date,numeric,text,text) TO authenticated;

-- 4) Rateio do apoio aos setores PRODUTIVOS (direcionador horas_posto) — só leitura
CREATE OR REPLACE FUNCTION public.fn_prod_centro_apoio_rateio(
  p_company_id uuid, p_plant_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_comp date := date_trunc('month', COALESCE(p_competencia, current_date))::date;
  v_ref  date := LEAST(current_date, (date_trunc('month', COALESCE(p_competencia, current_date)) + interval '1 month - 1 day')::date);
  v_apoio_total numeric;
  v_horas_total numeric;
  v_setores jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);

  -- custo total dos centros de apoio na competência
  SELECT COALESCE(sum(ca.custo_mensal), 0) INTO v_apoio_total
    FROM prod_centro_apoio_custo ca
    JOIN prod_setor s ON s.id = ca.setor_id
   WHERE ca.company_id = p_company_id AND ca.plant_id = p_plant_id
     AND ca.competencia = v_comp AND s.tipo_centro = 'apoio';

  -- horas dos postos de cada setor PRODUTIVO (vigência vale no fim do mês escolhido)
  WITH posto_horas AS (
    SELECT po.setor_id,
      COALESCE((SELECT cc.horas_operacao_mes FROM prod_posto_custo cc
                 WHERE cc.posto_id = po.id AND cc.company_id = p_company_id AND cc.deleted_at IS NULL
                   AND cc.vigencia_inicio <= v_ref AND (cc.vigencia_fim IS NULL OR cc.vigencia_fim >= v_ref)
                 ORDER BY cc.vigencia_inicio DESC, cc.created_at DESC LIMIT 1), 0) AS horas
      FROM prod_posto po
      JOIN prod_setor s ON s.id = po.setor_id
     WHERE po.company_id = p_company_id AND po.plant_id = p_plant_id
       AND COALESCE(po.ativo, true) AND s.tipo_centro = 'produtivo'
  ),
  setor_horas AS (SELECT setor_id, sum(horas) AS horas FROM posto_horas GROUP BY setor_id),
  tot AS (SELECT COALESCE(sum(horas), 0) AS h FROM setor_horas)
  SELECT (SELECT h FROM tot),
         COALESCE(jsonb_agg(jsonb_build_object(
           'setor_id', sh.setor_id, 'nome', se.nome, 'horas', round(sh.horas, 2),
           'participacao', CASE WHEN (SELECT h FROM tot) > 0 THEN round(sh.horas / (SELECT h FROM tot), 6) ELSE 0 END,
           'apoio_mes',    CASE WHEN (SELECT h FROM tot) > 0 THEN round(v_apoio_total * sh.horas / (SELECT h FROM tot), 2) ELSE 0 END
         ) ORDER BY se.nome), '[]'::jsonb)
    INTO v_horas_total, v_setores
    FROM setor_horas sh JOIN prod_setor se ON se.id = sh.setor_id;

  RETURN jsonb_build_object(
    'ok', true, 'competencia', v_comp, 'referencia', v_ref,
    'apoio_total_mes', round(v_apoio_total, 2), 'horas_produtivas_total', round(COALESCE(v_horas_total, 0), 2),
    'direcionador', 'horas_posto',
    'base_legal', 'CPC 16 (R1) itens 10-16 · Decreto 9.580/2018 art. 302 — rateio do apoio a confirmar com o contador',
    'situacao', CASE WHEN v_apoio_total = 0 THEN 'sem_apoio'
                     WHEN COALESCE(v_horas_total, 0) = 0 THEN 'sem_direcionador' ELSE 'ok' END,
    'setores', COALESCE(v_setores, '[]'::jsonb));
END $function$;

REVOKE ALL ON FUNCTION public.fn_prod_centro_apoio_rateio(uuid,uuid,date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_prod_centro_apoio_rateio(uuid,uuid,date) TO authenticated;
