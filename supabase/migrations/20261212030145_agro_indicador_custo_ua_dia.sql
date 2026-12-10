-- AGRO · custo-arroba (req d32f53af) — o indicador de custo passa a entregar custo por UA/dia.
-- Auditoria do Eng. Chefe 08/12: fn_pec_indicador_custo não entregava custo por UA/dia (parcial).
-- UA (unidade animal) do lote vem do canônico fn_pec_ua_lote (mesma base do rateio por UA),
-- medido na data final do período. custo_ua_dia = custo_total / (ua_lote * dias).
-- Mudança ADITIVA: acrescenta as chaves 'ua_lote' e 'custo_ua_dia' ao JSON de retorno
-- (em todos os ramos: cria e @). Assinatura, cálculos existentes e grants inalterados.
-- Prova na DEMO Fazenda Modelo (b0700000-…0009), lote LOTE-ENGORDA-01 (4 cab · boi_magro),
-- em BEGIN/ROLLBACK: UA 1,25 → ua_lote 5,00; custo R$ 3.600 / 30 dias →
-- custo_cabeca_dia R$ 30,00, custo_ua_dia R$ 24,00 (3600 / (5 * 30)), gmd 5 kg/dia.

CREATE OR REPLACE FUNCTION public.fn_pec_indicador_custo(p_company uuid, p_lote uuid, p_ini date, p_fim date, p_kg_por_arroba numeric DEFAULT 15)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_fase text; v_custo numeric; v_dias int; v_n_animais int; v_ua_lote numeric;
  v_desmamados numeric; v_matrizes int; v_kg_ganho numeric; v_arrobas numeric; v_gmd numeric;
BEGIN
  SELECT fase INTO v_fase FROM erp_pec_lote WHERE id = p_lote AND company_id = p_company;
  IF v_fase IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'lote inexistente nesta empresa');
  END IF;

  v_dias := GREATEST((p_fim - p_ini) + 1, 1);

  SELECT COALESCE(SUM(CASE WHEN tipo = 'transferencia_saida' THEN -valor ELSE valor END), 0)
    INTO v_custo
  FROM erp_pec_custo_animal
  WHERE company_id = p_company AND lote_id = p_lote
    AND data_ref BETWEEN date_trunc('month', p_ini)::date AND p_fim;

  v_n_animais := (SELECT count(*) FROM erp_pec_animal
                  WHERE company_id = p_company AND lote_id = p_lote AND ativo = true);

  -- UA (unidade animal) do lote na data final do período (canônico: fn_pec_ua_lote)
  v_ua_lote := public.fn_pec_ua_lote(p_company, p_lote, p_fim);

  IF v_fase = 'cria' THEN
    SELECT COALESCE(SUM(quantidade), 0) INTO v_desmamados
    FROM erp_pec_producao_evento
    WHERE company_id = p_company AND lote_id = p_lote AND tipo = 'desmame'
      AND unidade = 'cabeca' AND data BETWEEN p_ini AND p_fim;
    v_matrizes := (SELECT count(*) FROM erp_pec_animal
                   WHERE company_id = p_company AND lote_id = p_lote AND ativo = true AND categoria = 'matriz');
    IF v_desmamados IS NULL OR v_desmamados = 0 THEN
      RETURN jsonb_build_object('ok', true, 'fase', v_fase, 'indicador', NULL,
        'custo_total', ROUND(v_custo,2),
        'ua_lote', ROUND(v_ua_lote,2),
        'custo_ua_dia', CASE WHEN v_ua_lote > 0 THEN ROUND(v_custo / (v_ua_lote * v_dias), 2) ELSE NULL END,
        'motivo', 'sem desmame registrado no período — não dá pra calcular custo por bezerro (RD-51)');
    END IF;
    RETURN jsonb_build_object('ok', true, 'fase', v_fase, 'unidade_producao', 'bezerro_desmamado',
      'custo_total', ROUND(v_custo,2),
      'bezerros_desmamados', v_desmamados,
      'custo_por_bezerro', ROUND(v_custo / v_desmamados, 2),
      'matrizes', v_matrizes,
      'taxa_desmame_pct', CASE WHEN v_matrizes > 0 THEN ROUND(100 * v_desmamados / v_matrizes, 1) ELSE NULL END,
      'custo_matriz_ano', CASE WHEN v_matrizes > 0
          THEN ROUND((v_custo * (365.0 / v_dias)) / v_matrizes, 2) ELSE NULL END,
      'ua_lote', ROUND(v_ua_lote,2),
      'custo_ua_dia', CASE WHEN v_ua_lote > 0 THEN ROUND(v_custo / (v_ua_lote * v_dias), 2) ELSE NULL END);
  ELSE
    SELECT COALESCE(SUM(quantidade), 0) INTO v_kg_ganho
    FROM erp_pec_producao_evento
    WHERE company_id = p_company AND lote_id = p_lote AND tipo = 'ganho_peso'
      AND unidade = 'kg' AND data BETWEEN p_ini AND p_fim;

    IF v_kg_ganho IS NULL OR v_kg_ganho = 0 THEN
      SELECT COALESCE(SUM(ganho), 0) INTO v_kg_ganho FROM (
        SELECT (last_value(p.peso_kg) OVER w - first_value(p.peso_kg) OVER w) AS ganho
        FROM erp_pec_pesagem p
        JOIN erp_pec_animal a ON a.id = p.animal_id AND a.lote_id = p_lote
        WHERE p.company_id = p_company AND p.data BETWEEN p_ini AND p_fim
        WINDOW w AS (PARTITION BY p.animal_id ORDER BY p.data
                     ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
      ) g;
    END IF;

    IF v_kg_ganho IS NULL OR v_kg_ganho = 0 THEN
      RETURN jsonb_build_object('ok', true, 'fase', v_fase, 'indicador', NULL,
        'custo_total', ROUND(v_custo,2),
        'ua_lote', ROUND(v_ua_lote,2),
        'custo_ua_dia', CASE WHEN v_ua_lote > 0 THEN ROUND(v_custo / (v_ua_lote * v_dias), 2) ELSE NULL END,
        'motivo', 'sem pesagem/ganho no período — não dá pra calcular custo por @ (RD-51)');
    END IF;

    v_arrobas := v_kg_ganho / NULLIF(p_kg_por_arroba, 0);
    v_gmd := CASE WHEN v_n_animais > 0 THEN v_kg_ganho / (v_n_animais * v_dias) ELSE NULL END;
    RETURN jsonb_build_object('ok', true, 'fase', v_fase, 'unidade_producao', 'arroba_produzida',
      'custo_total', ROUND(v_custo,2),
      'kg_ganho', ROUND(v_kg_ganho,2),
      'arrobas_produzidas', ROUND(v_arrobas,2),
      'kg_por_arroba', p_kg_por_arroba,
      'custo_por_arroba', CASE WHEN v_arrobas > 0 THEN ROUND(v_custo / v_arrobas, 2) ELSE NULL END,
      'gmd_kg_dia', ROUND(v_gmd, 3),
      'custo_cabeca_dia', CASE WHEN v_n_animais > 0 THEN ROUND(v_custo / (v_n_animais * v_dias), 2) ELSE NULL END,
      'ua_lote', ROUND(v_ua_lote,2),
      'custo_ua_dia', CASE WHEN v_ua_lote > 0 THEN ROUND(v_custo / (v_ua_lote * v_dias), 2) ELSE NULL END,
      'cabecas', v_n_animais);
  END IF;
END;
$function$;

-- SECURITY DEFINER: fecha a função para anon/PUBLIC; só quem está logado (authenticated) e o sistema (service_role) executam.
-- A guarda de empresa já está no corpo (WHERE company_id = p_company em cada leitura; lote inexistente na empresa → erro).
REVOKE ALL ON FUNCTION public.fn_pec_indicador_custo(uuid, uuid, date, date, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pec_indicador_custo(uuid, uuid, date, date, numeric) TO authenticated, service_role;
