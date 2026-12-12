-- Revenda · tela /dashboard/revenda (A conta do pátio) — acrescenta o LUCRO BRUTO do mês ao lado do
-- lucro real, requisito essencial do blueprint "Lucro real do mês (bruta ao lado, menor)".
--
-- Hoje fn_veic_patio_conta devolve só o lucro REAL (líquido): valor_venda·(1−encargos) − custo real.
-- O blueprint pede o lucro BRUTO (antes dos encargos de venda) exibido ao lado, menor, para o lojista
-- enxergar quanto os impostos/comissão/garantia comem da margem. Esta migration SÓ ACRESCENTA o campo
-- lucro_bruto_mes à mesma apuração (mesmas vendas do mês, mesmo custo real, consignado de fora): não
-- muda o lucro_real_mes nem qualquer outro valor já devolvido, não toca dado e não altera assinatura.
-- CREATE OR REPLACE mantém SECURITY DEFINER, STABLE, guarda de empresa e grants.

CREATE OR REPLACE FUNCTION public.fn_veic_patio_conta(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record; conta jsonb; carrego jsonb;
  v_sangria_total numeric := 0; v_capital_parado numeric := 0;
  v_itens jsonb := '[]'::jsonb; v_vira jsonb := '[]'::jsonb;
  v_enc_soma numeric; v_enc_frac numeric; v_custo_fixo jsonb; v_cf numeric;
  v_lucro_mes numeric := 0; v_vendas_mes int := 0; v_lucro_bruto numeric := 0;
  v_lucro_realizado numeric; v_carrego_total numeric; v_custo_real numeric;
  v_margem_media numeric; v_carros_neces numeric;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  SELECT impostos_venda_pct + comissao_venda_pct + provisao_garantia_pct
    INTO v_enc_soma FROM veic_config WHERE company_id = p_company_id;  -- pode ser NULL se algum não config
  SELECT (COALESCE(impostos_venda_pct,0)+COALESCE(comissao_venda_pct,0)+COALESCE(provisao_garantia_pct,0))
    INTO v_enc_frac FROM veic_config WHERE company_id = p_company_id;
  v_enc_frac := COALESCE(v_enc_frac,0)/100.0;
  v_custo_fixo := fn_veic_custo_fixo_rateavel(p_company_id);
  v_cf := NULLIF(v_custo_fixo->>'valor','')::numeric;

  -- VEÍCULOS NO PÁTIO (não vendidos/entregues): sangria, capital parado, ranking ROI, vira-prejuízo 30d
  FOR r IN
    SELECT id, modelo, placa FROM veic_veiculo
    WHERE company_id = p_company_id AND deleted_at IS NULL AND situacao NOT IN ('vendido','entregue')
  LOOP
    conta := fn_veic_conta_do_carro(r.id);
    IF (conta->>'ok')::boolean IS NOT TRUE THEN CONTINUE; END IF;
    v_sangria_total  := v_sangria_total + COALESCE(NULLIF(conta->>'sangria_dia','')::numeric, 0);
    v_capital_parado := v_capital_parado + COALESCE(NULLIF(conta->>'capital_investido','')::numeric, 0);
    v_itens := v_itens || jsonb_build_object(
      'veiculo_id', r.id, 'modelo', r.modelo, 'placa', r.placa,
      'roi_anualizado_pct', conta->'roi_anualizado_pct', 'lucro_real_projetado', conta->'lucro_real_projetado',
      'sangria_dia', conta->'sangria_dia', 'data_vira_prejuizo', conta->'data_vira_prejuizo');
    IF conta->>'data_vira_prejuizo' IS NOT NULL
       AND (conta->>'data_vira_prejuizo')::date <= current_date + 30 THEN
      v_vira := v_vira || jsonb_build_object('veiculo_id', r.id, 'modelo', r.modelo, 'placa', r.placa,
        'data_vira_prejuizo', conta->>'data_vira_prejuizo', 'quanto_falta', conta->'lucro_real_projetado');
    END IF;
  END LOOP;

  -- LUCRO REAL DO MÊS (vendas faturadas/entregues do mês corrente): valor − custo real − encargos
  -- #115: venda de CONSIGNADO fica fora — o valor da venda não é lucro da loja (sem custo de aquisição).
  FOR r IN
    SELECT vd.veiculo_id, vd.valor_venda,
      COALESCE(vv.valor_aquisicao,0) AS aquisicao,
      (SELECT COALESCE(sum(c.valor),0) FROM veic_custo c WHERE c.veiculo_id=vv.id AND c.deleted_at IS NULL) AS custos,
      (SELECT iv.previsao_total FROM insp_vistoria iv WHERE iv.alvo_tabela='veic_veiculo' AND iv.alvo_id=vv.id AND iv.situacao='concluida' ORDER BY iv.concluida_em DESC LIMIT 1) AS previsao
    FROM veic_venda vd JOIN veic_veiculo vv ON vv.id = vd.veiculo_id
    WHERE vd.company_id = p_company_id AND vd.deleted_at IS NULL AND vd.situacao IN ('faturada','entregue')
      AND date_trunc('month', vd.data_venda) = date_trunc('month', current_date)
      AND vv.origem IS DISTINCT FROM 'consignacao'
  LOOP
    carrego := fn_veic_carrego(r.veiculo_id);
    v_carrego_total := COALESCE(NULLIF(carrego->>'total','')::numeric, 0);
    v_custo_real := r.aquisicao + r.custos + COALESCE(r.previsao,0) + v_carrego_total;
    v_lucro_realizado := round(COALESCE(r.valor_venda,0) * (1 - v_enc_frac) - v_custo_real, 2);
    v_lucro_mes := v_lucro_mes + v_lucro_realizado;
    -- lucro BRUTO: a mesma margem ANTES dos encargos de venda (valor − custo real)
    v_lucro_bruto := v_lucro_bruto + round(COALESCE(r.valor_venda,0) - v_custo_real, 2);
    v_vendas_mes := v_vendas_mes + 1;
  END LOOP;

  -- PONTO DE EQUILÍBRIO = custo fixo mensal ÷ margem média realizada (R$ por carro)
  v_margem_media := CASE WHEN v_vendas_mes > 0 THEN v_lucro_mes / v_vendas_mes ELSE NULL END;
  v_carros_neces := CASE WHEN v_cf IS NOT NULL AND v_margem_media IS NOT NULL AND v_margem_media > 0
                         THEN ceil(v_cf / v_margem_media) ELSE NULL END;

  RETURN jsonb_build_object(
    'ok', true, 'company_id', p_company_id,
    'sangria_dia_total', round(v_sangria_total, 2),
    'sangria_30d', round(v_sangria_total * 30, 2),
    'capital_parado', round(v_capital_parado, 2),
    'lucro_real_mes', round(v_lucro_mes, 2),
    'lucro_bruto_mes', round(v_lucro_bruto, 2),
    'vendas_mes', v_vendas_mes,
    'encargos_configurados', (v_enc_soma IS NOT NULL),
    'ponto_equilibrio', jsonb_build_object(
      'carros_necessarios', v_carros_neces, 'vendidos', v_vendas_mes,
      'status', CASE WHEN v_carros_neces IS NULL THEN 'nao_configurado' ELSE 'ok' END),
    -- lista COMPLETA dos veículos do pátio (sangria/dia, vira-prejuízo, ROI por veículo) — o pátio (R3c)
    -- casa por veiculo_id; o ranking abaixo é só uma fatia dela.
    'itens', v_itens,
    'vira_prejuizo_30d', (SELECT COALESCE(jsonb_agg(e ORDER BY (e->>'data_vira_prejuizo')), '[]'::jsonb)
                          FROM jsonb_array_elements(v_vira) e),
    'ranking_roi_melhores', (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) FROM (
        SELECT e FROM jsonb_array_elements(v_itens) e
        WHERE (e->>'roi_anualizado_pct') IS NOT NULL
        ORDER BY (e->>'roi_anualizado_pct')::numeric DESC LIMIT 5) t),
    'ranking_roi_piores', (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) FROM (
        SELECT e FROM jsonb_array_elements(v_itens) e
        WHERE (e->>'roi_anualizado_pct') IS NOT NULL
        ORDER BY (e->>'roi_anualizado_pct')::numeric ASC LIMIT 5) t)
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_veic_patio_conta(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_veic_patio_conta(uuid) TO authenticated, service_role;
