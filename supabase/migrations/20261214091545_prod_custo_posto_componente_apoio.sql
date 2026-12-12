-- Custeio por absorção (Indústria, genérico) · F2b
-- Liga o rateio dos centros de APOIO (fn_prod_centro_apoio_rateio / F2a) ao custo do produto por posto.
-- A taxa de apoio por hora produtiva = custo total dos centros de apoio da competência
--   dividido pelas horas de operação dos postos dos setores PRODUTIVOS (mesmo direcionador da F2a: horas_posto).
-- Cada passo recebe o componente "apoio" = taxa_apoio/h x (s/peça / 3600 x fator comum) — mesma lógica de horas
--   consumidas já usada no componente do próprio posto na F1. É ADITIVO: os campos da F1 (custo_peca, rs_kg,
--   conversao_*) ficam intactos; quando não há centro de apoio configurado a taxa é 0 e o componente é 0.
-- RD-107: base legal é parâmetro (CPC 16 R1 / Decreto 9.580/2018), "a confirmar com o contador"; nada cravado.
-- Prova RD-38 na DEMO Indústria (b0700000-...-0005), plant 49a0d5ae-...-a2a1:
--   baseline sem apoio -> apoio_total_mes=0, horas_produtivas=1936,00 -> apoio_taxa_h=0 (F1 inalterado);
--   BEGIN/ROLLBACK com Administrativo como apoio R$ 30.000/mês -> apoio_taxa_h = 30000 / 1936 = R$ 15,495868/h.

CREATE OR REPLACE FUNCTION public.fn_prod_montar_custo_posto(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_competencia date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_comp date := date_trunc('month', COALESCE(p_competencia, current_date))::date;
  v_ref date;
  v_mo jsonb; v_kg numeric; o jsonb; v_fator numeric; v_out jsonb := '[]'::jsonb; v_origens jsonb := '[]'::jsonb;
  v_passos jsonb; v_tot numeric; v_n_sem_horas int; v_n_sem_custo int;
  v_apoio_taxa_h numeric := 0; v_apoio_tot numeric;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM prod_produto p WHERE p.id = p_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Produto não encontrado nesta planta.');
  END IF;
  -- vale a vigência do fim do mês escolhido (ou de hoje, se o mês é o atual)
  v_ref := LEAST(current_date, (v_comp + interval '1 month - 1 day')::date);

  -- F2b: taxa de apoio por hora produtiva (0 quando não há centro de apoio configurado) — uma única conta por produto
  SELECT CASE WHEN h.tot > 0 THEN a.total / h.tot ELSE 0 END
    INTO v_apoio_taxa_h
    FROM (SELECT COALESCE(sum(ca.custo_mensal), 0) AS total
            FROM prod_centro_apoio_custo ca
            JOIN prod_setor s ON s.id = ca.setor_id
           WHERE ca.company_id = p_company_id AND ca.plant_id = p_plant_id
             AND ca.competencia = v_comp AND s.tipo_centro = 'apoio') a,
         (SELECT COALESCE(sum(ph.horas), 0) AS tot
            FROM (SELECT COALESCE((SELECT cc.horas_operacao_mes FROM prod_posto_custo cc
                                    WHERE cc.posto_id = po.id AND cc.company_id = p_company_id AND cc.deleted_at IS NULL
                                      AND cc.vigencia_inicio <= v_ref AND (cc.vigencia_fim IS NULL OR cc.vigencia_fim >= v_ref)
                                    ORDER BY cc.vigencia_inicio DESC, cc.created_at DESC LIMIT 1), 0) AS horas
                    FROM prod_posto po
                    JOIN prod_setor s ON s.id = po.setor_id
                   WHERE po.company_id = p_company_id AND po.plant_id = p_plant_id
                     AND COALESCE(po.ativo, true) AND s.tipo_centro = 'produtivo') ph) h;

  v_mo := public.fn__prod_custo_produto(p_company_id, p_plant_id, p_produto_id, v_comp);   -- uma chamada por produto (nunca por linha)
  v_kg := (v_mo->>'kg_peca')::numeric;

  FOR o IN SELECT * FROM jsonb_array_elements(COALESCE(v_mo->'origens', '[]'::jsonb)) LOOP
    v_fator := (o->>'fator_comum')::numeric;
    WITH ps AS (
      SELECT (p->>'id')::uuid AS passo_id, COALESCE((p->>'comum')::boolean, false) AS comum, (p->>'seg_por_peca')::numeric AS seg
        FROM jsonb_array_elements(COALESCE(o->'passos', '[]'::jsonb)) p),
    base AS (
      SELECT ps.*, fe.posto_id, c.vigencia_inicio, c.manutencao_mes, c.depreciacao_mes, c.outros_mes, c.horas_operacao_mes AS horas
        FROM ps
        JOIN prod_passo pa ON pa.id = ps.passo_id AND pa.company_id = p_company_id AND pa.plant_id = p_plant_id
        JOIN prod_fluxo_etapa fe ON fe.id = pa.etapa_id
        LEFT JOIN LATERAL (
          SELECT cc.vigencia_inicio, cc.manutencao_mes, cc.depreciacao_mes, cc.outros_mes, cc.horas_operacao_mes
            FROM prod_posto_custo cc
           WHERE cc.posto_id = fe.posto_id AND cc.company_id = p_company_id AND cc.deleted_at IS NULL
             AND cc.vigencia_inicio <= v_ref AND (cc.vigencia_fim IS NULL OR cc.vigencia_fim >= v_ref)
           ORDER BY cc.vigencia_inicio DESC, cc.created_at DESC LIMIT 1) c ON true),
    calc AS (
      SELECT b.*,
             (COALESCE(b.manutencao_mes, 0) + COALESCE(b.depreciacao_mes, 0) + COALESCE(b.outros_mes, 0)) AS total_mes,
             CASE WHEN b.comum THEN v_fator ELSE 1 END AS fator
        FROM base b),
    taxa AS (
      SELECT c.*,
             CASE WHEN c.horas > 0 THEN c.total_mes / c.horas END AS taxa_h,
             -- R$ por peça DESTE produto: taxa/h × s/peça ÷ 3600 × fator (comum dividido como a mão de obra)
             CASE WHEN c.total_mes = 0 THEN 0
                  WHEN c.horas > 0 AND c.seg IS NOT NULL AND c.fator IS NOT NULL THEN c.seg / 3600.0 * c.fator END AS h_peca,
             -- horas consumidas por peça (independe do custo próprio do posto) — base do componente de apoio
             CASE WHEN c.seg IS NOT NULL AND c.fator IS NOT NULL THEN c.seg / 3600.0 * c.fator END AS h_consumo
        FROM calc c)
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'passo_id', t.passo_id, 'posto_id', t.posto_id, 'comum', t.comum, 'vigencia_inicio', t.vigencia_inicio,
             'manutencao_mes', t.manutencao_mes, 'depreciacao_mes', t.depreciacao_mes, 'outros_mes', t.outros_mes,
             'horas_mes', t.horas, 'total_mes', round(t.total_mes, 2), 'taxa_h', round(t.taxa_h, 4),
             'manutencao_peca', CASE WHEN t.h_peca IS NOT NULL AND t.horas > 0 THEN round(COALESCE(t.manutencao_mes, 0) / t.horas * t.h_peca, 6) END,
             'depreciacao_peca', CASE WHEN t.h_peca IS NOT NULL AND t.horas > 0 THEN round(COALESCE(t.depreciacao_mes, 0) / t.horas * t.h_peca, 6) END,
             'outros_peca', CASE WHEN t.h_peca IS NOT NULL AND t.horas > 0 THEN round(COALESCE(t.outros_mes, 0) / t.horas * t.h_peca, 6) END,
             'custo_peca', CASE WHEN t.total_mes = 0 THEN 0 WHEN t.h_peca IS NOT NULL THEN round(t.taxa_h * t.h_peca, 6) END,
             'rs_kg', CASE WHEN t.total_mes = 0 THEN 0 WHEN t.h_peca IS NOT NULL AND v_kg > 0 THEN round(t.taxa_h * t.h_peca / v_kg, 6) END,
             -- F2b: componente de apoio por passo (aditivo, 0 quando não configurado)
             'apoio_peca', CASE WHEN v_apoio_taxa_h > 0 AND t.h_consumo IS NOT NULL THEN round(v_apoio_taxa_h * t.h_consumo, 6) END,
             'apoio_rs_kg', CASE WHEN v_apoio_taxa_h > 0 AND t.h_consumo IS NOT NULL AND v_kg > 0 THEN round(v_apoio_taxa_h * t.h_consumo / v_kg, 6) END,
             'situacao', CASE WHEN t.vigencia_inicio IS NULL OR t.total_mes = 0 THEN 'sem_custo'
                              WHEN NOT (t.horas > 0) THEN 'sem_horas'
                              WHEN t.seg IS NULL THEN 'a_medir'
                              WHEN t.fator IS NULL THEN 'sem_divisao' ELSE 'ok' END)), '[]'::jsonb),
           COALESCE(sum(CASE WHEN t.total_mes = 0 THEN 0 WHEN t.h_peca IS NOT NULL THEN t.taxa_h * t.h_peca END), 0),
           count(*) FILTER (WHERE t.total_mes > 0 AND NOT (t.horas > 0)),
           count(*) FILTER (WHERE t.vigencia_inicio IS NULL OR t.total_mes = 0),
           COALESCE(sum(CASE WHEN v_apoio_taxa_h > 0 AND t.h_consumo IS NOT NULL THEN v_apoio_taxa_h * t.h_consumo END), 0)
      INTO v_passos, v_tot, v_n_sem_horas, v_n_sem_custo, v_apoio_tot
      FROM taxa t;
    v_out := v_out || v_passos;
    v_origens := v_origens || jsonb_build_object('origem_produto_id', o->>'origem_produto_id', 'codigo', o->>'codigo',
      'custo_peca', round(v_tot, 4), 'rs_kg', CASE WHEN v_kg > 0 THEN round(v_tot / v_kg, 4) END,
      'mo_peca', (o->>'custo_mo_peca')::numeric, 'mo_rs_kg', (o->>'mo_rs_kg')::numeric,
      'conversao_peca', CASE WHEN (o->>'custo_mo_peca') IS NOT NULL THEN round((o->>'custo_mo_peca')::numeric + v_tot, 4) END,
      'conversao_rs_kg', CASE WHEN (o->>'custo_mo_peca') IS NOT NULL AND v_kg > 0 THEN round(((o->>'custo_mo_peca')::numeric + v_tot) / v_kg, 4) END,
      -- F2b: apoio por origem e conversão incluindo o apoio (sem alterar os campos acima)
      'apoio_peca', round(v_apoio_tot, 4), 'apoio_rs_kg', CASE WHEN v_kg > 0 THEN round(v_apoio_tot / v_kg, 4) END,
      'conversao_com_apoio_peca', CASE WHEN (o->>'custo_mo_peca') IS NOT NULL THEN round((o->>'custo_mo_peca')::numeric + v_tot + v_apoio_tot, 4) END,
      'conversao_com_apoio_rs_kg', CASE WHEN (o->>'custo_mo_peca') IS NOT NULL AND v_kg > 0 THEN round(((o->>'custo_mo_peca')::numeric + v_tot + v_apoio_tot) / v_kg, 4) END,
      'passos_sem_horas', v_n_sem_horas, 'passos_sem_custo', v_n_sem_custo);
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'competencia', v_comp, 'referencia', v_ref, 'kg_peca', v_kg,
    'base_legal', 'CPC 16 (R1) itens 10-13 · Decreto 9.580/2018 art. 302 — critério a confirmar com o contador',
    'apoio_taxa_h', round(v_apoio_taxa_h, 6), 'apoio_direcionador', 'horas_posto',
    'passos', v_out, 'origens', v_origens);
END $function$;

-- Guarda da função (check-fn-guards): SECURITY DEFINER nunca exposta a anon/PUBLIC.
-- Mantém os privilégios que a função já tem em produção (authenticated, service_role); CREATE OR REPLACE não altera grants.
REVOKE ALL ON FUNCTION public.fn_prod_montar_custo_posto(uuid, uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_custo_posto(uuid, uuid, uuid, date) TO authenticated, service_role;
