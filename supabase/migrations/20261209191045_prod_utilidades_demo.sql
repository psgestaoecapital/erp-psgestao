-- Produção · P4 · DEMO Indústria (b0700000-…-005, is_demo): utilidades FICTÍCIAS para o custo do coxão mole ter energia e água.
--   Energia elétrica (tarifa R$ 0,68/kWh): relógio geral 500.000 → 548.000 kWh (out→nov/2026 = 48.000 kWh);
--     relógio da Desossa 200.000 → 218.000 (18.000 kWh) → consumidor "Climatização da Desossa" (sala Desossa);
--     relógio da embalagem 10.000 → 10.900 (900 kWh) → consumidor "Esteira" (passos Esteira do coxão mole).
--   Água (tarifa R$ 14,50/m³): hidrômetro geral 8.000 → 9.200 (1.200 m³) → "Lavagem da Desossa" 25% (300 m³, sala Desossa).
-- Conta à mão de nov/2026 (no PR): kg da Desossa = 14.000 × 26 + 16.000 × 40 = 1.004.000 kg;
--   climatização 18.000 × 0,68 = R$ 12.240 → R$ 0,012191/kg; lavagem 300 × 14,50 = R$ 4.350 → R$ 0,004333/kg;
--   esteira 900 × 0,68 = R$ 612 ÷ (67 s × 30.000 peças) = R$ 0,000304/s → 67 s × 0,000304 = R$ 0,0204/peça ÷ 7,6 kg = R$ 0,002684/kg;
--   coxão mole: 0,016524 (sala) + 0,002684 (esteira) = R$ 0,0192/kg de utilidades em cada origem.
-- DURÁVEL: é a função fn_demo_seed_producao_utilidades, que o despachante fn_demo_seed_producao (#8082) chama a cada reset da DEMO
-- (o reset apaga a sala e os passos). Toda escrita é guardada por is_demo + company 005. Idempotente: refaz só a DEMO.

-- ci-sem-guarda: fn_demo_seed_producao_utilidades — seed da DEMO; trava is_demo=true + company 005; dado 100% fictício da própria empresa DEMO.
CREATE OR REPLACE FUNCTION public.fn_demo_seed_producao_utilidades(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  c constant uuid := 'b0700000-0000-4000-a000-000000000005';
  v_plant uuid; v_setor uuid; v_ene uuid; v_agu uuid; m_geral uuid; m_des uuid; m_emb uuid; m_agu uuid; v_k uuid; v_calc jsonb;
BEGIN
  IF p_company_id IS DISTINCT FROM c THEN RETURN jsonb_build_object('ok', false, 'erro', 'so_empresa_demo_005'); END IF;
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = c AND is_demo IS TRUE) THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_e_demo'); END IF;
  SELECT id INTO v_plant FROM industrial_plants WHERE company_id = c ORDER BY created_at LIMIT 1;
  IF v_plant IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'demo_sem_planta'); END IF;
  SELECT mo.setor_id INTO v_setor FROM prod_montagem_origem mo JOIN prod_produto p ON p.id = mo.origem_produto_id
   WHERE mo.company_id = c AND mo.plant_id = v_plant AND p.codigo = '283';
  IF v_setor IS NULL OR NOT EXISTS (SELECT 1 FROM prod_passo WHERE company_id = c AND nome = 'Esteira' AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'piloto_do_p1_ausente');
  END IF;

  -- refaz do zero só a DEMO (o reset deixa consumidores sem sala e sem passos)
  DELETE FROM prod_util_recurso WHERE company_id = c;

  INSERT INTO prod_util_recurso (company_id, plant_id, nome, tipo, unidade, custo_fonte, tarifa) VALUES (c, v_plant, 'Energia elétrica', 'energia', 'kWh', 'tarifa', 0.68) RETURNING id INTO v_ene;
  INSERT INTO prod_util_recurso (company_id, plant_id, nome, tipo, unidade, custo_fonte, tarifa) VALUES (c, v_plant, 'Água', 'agua', 'm³', 'tarifa', 14.50) RETURNING id INTO v_agu;
  INSERT INTO prod_util_medidor (company_id, plant_id, recurso_id, nome, codigo_externo, leitura_tipo, geral) VALUES (c, v_plant, v_ene, 'Relógio geral', 'ENE-GERAL', 'acumulado', true) RETURNING id INTO m_geral;
  INSERT INTO prod_util_medidor (company_id, plant_id, recurso_id, nome, codigo_externo, leitura_tipo) VALUES (c, v_plant, v_ene, 'Relógio da Desossa', 'ENE-DES', 'acumulado') RETURNING id INTO m_des;
  INSERT INTO prod_util_medidor (company_id, plant_id, recurso_id, nome, codigo_externo, leitura_tipo) VALUES (c, v_plant, v_ene, 'Relógio da embalagem', 'ENE-EMB', 'acumulado') RETURNING id INTO m_emb;
  INSERT INTO prod_util_medidor (company_id, plant_id, recurso_id, nome, codigo_externo, leitura_tipo, geral) VALUES (c, v_plant, v_agu, 'Hidrômetro geral', 'AGU-GERAL', 'acumulado', true) RETURNING id INTO m_agu;
  INSERT INTO prod_util_leitura (company_id, plant_id, medidor_id, lido_em, valor, origem) VALUES
    (c, v_plant, m_geral, '2026-10-31', 500000, 'importado'), (c, v_plant, m_geral, '2026-11-30', 548000, 'importado'),
    (c, v_plant, m_des, '2026-10-31', 200000, 'manual'), (c, v_plant, m_des, '2026-11-15', 209100, 'manual'), (c, v_plant, m_des, '2026-11-30', 218000, 'manual'),
    (c, v_plant, m_emb, '2026-10-31', 10000, 'manual'), (c, v_plant, m_emb, '2026-11-30', 10900, 'manual'),
    (c, v_plant, m_agu, '2026-10-31', 8000, 'importado'), (c, v_plant, m_agu, '2026-11-30', 9200, 'importado');

  INSERT INTO prod_util_consumidor (company_id, plant_id, recurso_id, nome, medidor_id, alocacao, setor_id)
  VALUES (c, v_plant, v_ene, 'Climatização da Desossa', m_des, 'sala', v_setor);
  INSERT INTO prod_util_consumidor (company_id, plant_id, recurso_id, nome, medidor_id, alocacao)
  VALUES (c, v_plant, v_ene, 'Esteira', m_emb, 'passos') RETURNING id INTO v_k;
  INSERT INTO prod_util_consumidor_passo (consumidor_id, passo_id, company_id)
  SELECT v_k, pa.id, c FROM prod_passo pa WHERE pa.company_id = c AND pa.plant_id = v_plant AND pa.nome = 'Esteira' AND pa.excluido_em IS NULL;
  INSERT INTO prod_util_consumidor (company_id, plant_id, recurso_id, nome, pct_fixo, alocacao, setor_id)
  VALUES (c, v_plant, v_agu, 'Lavagem da Desossa', 25, 'sala', v_setor);

  v_calc := public.fn__prod_util_calcular(c, v_plant, '2026-11-01');
  RETURN jsonb_build_object('ok', true, 'bloco', 'producao_utilidades', 'calculo', v_calc);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_demo_seed_producao_utilidades(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_demo_seed_producao_utilidades(uuid) TO service_role;

SELECT public.fn_demo_seed_producao_utilidades('b0700000-0000-4000-a000-000000000005'::uuid);
