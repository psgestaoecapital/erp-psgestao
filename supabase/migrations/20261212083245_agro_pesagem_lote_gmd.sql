-- Agro · Pecuária · PESAGEM EM LOTE + GMD (P0, auditoria Estância Umuarama 07/12).
-- Hoje fn_pec_pesagem_registrar grava UMA pesagem por chamada (def viva conferida, NÃO é tocada).
-- Para o registro rápido em lote (por lote/curral, celular, planilha) falta uma função que grave
-- VÁRIAS pesagens numa chamada e devolva o GANHO MÉDIO DIÁRIO (GMD) de cada animal contra a
-- pesagem anterior. Esta fatia entrega a fundação (dado + cálculo do GMD); a tela entra em PR
-- seguinte. A geração automática de evento de produção fica para outra fatia (a tabela/semântica
-- do indicador de recria/engorda ainda não está confirmada no dado — RD-38, não supor).
--
-- Aditiva/idempotente (RD-52): função NOVA, SECURITY DEFINER com guarda de empresa
-- (fn__guarda_empresa) e validação de que cada animal pertence à empresa; grava só em
-- erp_pec_pesagem (RLS própria já existente); sem DML destrutivo, sem alterar objeto existente.

CREATE OR REPLACE FUNCTION public.fn_pec_pesagem_lote_registrar(
  p_company_id uuid,
  p_propriedade_id uuid,
  p_pesagens jsonb,                 -- [{animal_id, peso_kg, data?, metodo?, observacao?}, ...]
  p_data date DEFAULT NULL,         -- data padrão da pesagem quando o item não traz a sua
  p_metodo text DEFAULT 'balanca')  -- método padrão quando o item não traz o seu
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item jsonb;
  v_animal uuid; v_peso numeric; v_data date; v_metodo text; v_obs text;
  v_pesagem_id uuid; v_peso_ant numeric; v_data_ant date; v_dias integer; v_gmd numeric;
  v_resultados jsonb := '[]'::jsonb; v_erros jsonb := '[]'::jsonb; v_ok integer := 0;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_propriedade_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'propriedade_obrigatoria', 'campo', 'propriedade_id'); END IF;
  IF p_pesagens IS NULL OR jsonb_typeof(p_pesagens) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'pesagens_invalidas', 'campo', 'pesagens'); END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_pesagens) LOOP
    v_animal := NULLIF(btrim(coalesce(v_item->>'animal_id','')), '')::uuid;
    v_peso   := NULLIF(btrim(coalesce(v_item->>'peso_kg','')), '')::numeric;
    v_data   := coalesce(NULLIF(btrim(coalesce(v_item->>'data','')), '')::date, p_data, current_date);
    v_metodo := coalesce(NULLIF(btrim(coalesce(v_item->>'metodo','')), ''), p_metodo, 'balanca');
    v_obs    := NULLIF(btrim(coalesce(v_item->>'observacao','')), '');

    IF v_animal IS NULL OR v_peso IS NULL OR v_peso <= 0 THEN
      v_erros := v_erros || jsonb_build_object('animal_id', v_item->>'animal_id', 'erro', 'dados_invalidos');
      CONTINUE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM erp_pec_animal a WHERE a.id = v_animal AND a.company_id = p_company_id) THEN
      v_erros := v_erros || jsonb_build_object('animal_id', v_animal, 'erro', 'animal_fora_da_empresa');
      CONTINUE;
    END IF;

    -- pesagem anterior (a mais recente ANTES desta data) para calcular o GMD
    SELECT peso_kg, data INTO v_peso_ant, v_data_ant
      FROM erp_pec_pesagem
     WHERE animal_id = v_animal AND company_id = p_company_id AND data < v_data
     ORDER BY data DESC, created_at DESC
     LIMIT 1;

    INSERT INTO erp_pec_pesagem(company_id, propriedade_id, animal_id, data, peso_kg, metodo, observacao, criado_por)
    VALUES (p_company_id, p_propriedade_id, v_animal, v_data, v_peso, v_metodo, v_obs, auth.uid())
    RETURNING id INTO v_pesagem_id;

    v_dias := NULL; v_gmd := NULL;
    IF v_peso_ant IS NOT NULL AND v_data_ant IS NOT NULL AND v_data > v_data_ant THEN
      v_dias := v_data - v_data_ant;
      v_gmd  := round((v_peso - v_peso_ant) / v_dias, 3);  -- kg/dia
    END IF;

    v_ok := v_ok + 1;
    v_resultados := v_resultados || jsonb_build_object(
      'animal_id', v_animal, 'pesagem_id', v_pesagem_id, 'data', v_data, 'peso_kg', v_peso,
      'peso_anterior', v_peso_ant, 'data_anterior', v_data_ant, 'dias', v_dias, 'gmd_kg_dia', v_gmd);
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'registradas', v_ok, 'resultados', v_resultados, 'erros', v_erros);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'erro', 'falha_ao_registrar', 'sqlstate', SQLSTATE, 'mensagem', SQLERRM);
END $function$;
REVOKE ALL ON FUNCTION public.fn_pec_pesagem_lote_registrar(uuid, uuid, jsonb, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pec_pesagem_lote_registrar(uuid, uuid, jsonb, date, text) TO authenticated, service_role;
