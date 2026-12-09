-- GE · Permutas 2.0 · importar fichário — CORREÇÃO: aditivo INDEXADO fecha contra as PRÓPRIAS unidades (Eng. Chefe 03/12 16:20).
--
-- Bug (#7575): pagamento com "Aditivo nº" de aditivo INDEXADO entrava na soma "pago" do CONTRATO principal, então a
-- conferência "Σ pago + saldo = contrato" falhava pela soma das unidades do aditivo (caso real 1603: diferença 11,559961 =
-- 1º + 2º aditivos indexados).
-- Correção (só fn_permuta_importar_fichario; nada mais muda):
--   · pagamento SEM aditivo → soma no contrato (como antes);
--   · pagamento de aditivo FIXO → fora das unidades (como antes);
--   · pagamento de aditivo INDEXADO → soma no PRÓPRIO aditivo, nunca no contrato;
--   · cada aditivo indexado confere: unidades = valor ÷ índice na data do aditivo (mesma conta da ficha, #7568);
--     com "Saldo em unidades" na aba Aditivos → Σ pago + saldo = unidades do aditivo (ERRO se não fecha, tolerância 0,0001);
--     sem o saldo → ERRO só se o pago passa das unidades do aditivo; o saldo do aditivo é o que falta (unidades − pago);
--     "Unidades do aditivo" na planilha diferente do cálculo pela série → AVISO.
--   · a prévia devolve, por unidade, a lista "aditivos_indexados" (planilha × série) para a tela mostrar.
-- A gravação (p_confirmar = true) não muda: o pagamento já era gravado com o aditivo_id certo.
-- Segurança inalterada: SECURITY DEFINER com fn__guarda_empresa; REVOKE de PUBLIC/anon. RD-30: não apaga nada.

CREATE OR REPLACE FUNCTION public.fn_permuta_importar_fichario(p_company_id uuid, p_dados jsonb, p_confirmar boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  u jsonb; pg jsonb; ad jsonb; pc jsonb;
  v_ref text; v_indice text; v_regra text; v_base date; v_num_base numeric; v_valor numeric;
  v_un_calc numeric; v_un_plan numeric; v_un_contrato numeric; v_soma_plan numeric; v_soma_calc numeric; v_saldo_plan numeric;
  v_cot numeric; v_cot_plan numeric; v_un_pg numeric; v_un_pg_plan numeric; v_data date; v_comp date;
  v_erros jsonb; v_avisos jsonb; v_pgs jsonb; v_out jsonb := '[]'::jsonb; v_tem_erro boolean := false;
  v_total_erros int := 0; v_total_avisos int := 0; v_n_pg int := 0; v_n_ad int := 0; v_n_pc int := 0;
  v_ord int; v_fixo boolean; v_refs text[] := '{}'; v_notas text[];
  v_pid uuid; v_aid uuid; v_pcid uuid; v_ids jsonb := '[]'::jsonb; v_map jsonb; v_num_vig numeric;
  -- aditivo INDEXADO fecha contra as PRÓPRIAS unidades (não entra na soma do contrato principal)
  v_ad_pago jsonb; v_ad_out jsonb; v_ad_idx boolean; v_ad_cot numeric; v_ad_un_calc numeric; v_ad_un_plan numeric;
  v_ad_un numeric; v_ad_pago_plan numeric; v_ad_pago_calc numeric; v_ad_saldo_plan numeric; v_ad_fecha boolean;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF jsonb_typeof(p_dados->'unidades') IS DISTINCT FROM 'array' OR jsonb_array_length(p_dados->'unidades') = 0 THEN
    RETURN public.fn__permuta_erro('planilha_vazia', 'A planilha não tem nenhuma unidade na aba "Unidades".',
      'Baixe o modelo, preencha uma linha por unidade na aba "Unidades" e envie de novo.');
  END IF;
  IF jsonb_array_length(p_dados->'unidades') > 200 OR jsonb_array_length(COALESCE(p_dados->'pagamentos','[]')) > 5000 THEN
    RETURN public.fn__permuta_erro('planilha_grande', 'A planilha passa do limite de 200 unidades ou 5.000 pagamentos por envio.',
      'Divida o fichário em mais de uma planilha (por edifício, por exemplo).');
  END IF;

  -- ── CONFERÊNCIA (prévia) ───────────────────────────────────────────────────────────────────────────────────────────
  FOR u IN SELECT * FROM jsonb_array_elements(p_dados->'unidades') LOOP
    v_erros := '[]'; v_avisos := '[]'; v_pgs := '[]'; v_notas := '{}'; v_ad_pago := '{}'; v_ad_out := '[]';
    v_ref    := NULLIF(btrim(u->>'ref'), '');
    v_indice := NULLIF(btrim(u->>'indice'), '');
    v_regra  := CASE WHEN lower(COALESCE(u->>'regra_cotacao','')) LIKE '%anterior%' THEN 'mes_anterior' ELSE 'mes_pagamento' END;
    v_base   := NULLIF(u->>'data_base', '')::date;
    v_valor  := NULLIF(u->>'valor_contrato', '')::numeric;
    v_un_plan := NULLIF(u->>'unidades_contrato', '')::numeric;
    v_saldo_plan := NULLIF(u->>'saldo_unidades', '')::numeric;
    v_num_base := NULL; v_un_calc := NULL; v_num_vig := NULL;

    IF v_ref IS NULL THEN v_erros := v_erros || to_jsonb('Linha sem o número da unidade (coluna "Unidade").'::text); END IF;
    IF v_ref = ANY (v_refs) THEN v_erros := v_erros || to_jsonb(format('A unidade %s aparece mais de uma vez na aba "Unidades".', v_ref)); END IF;
    v_refs := v_refs || v_ref;
    IF COALESCE(v_valor, 0) <= 0 THEN v_erros := v_erros || to_jsonb('Falta o valor do contrato em R$.'::text); END IF;
    IF v_base IS NULL THEN v_erros := v_erros || to_jsonb('Falta a data-base do contrato.'::text); END IF;
    IF EXISTS (SELECT 1 FROM public.hub_permuta h WHERE h.company_id = p_company_id AND h.deleted_at IS NULL
                 AND lower(btrim(COALESCE(h.unidade_numero,''))) = lower(v_ref)
                 AND lower(btrim(COALESCE(h.unidade_edificio,''))) = lower(btrim(COALESCE(u->>'edificio','')))) THEN
      v_erros := v_erros || to_jsonb(format('A unidade %s já está cadastrada nas permutas desta empresa. Abra a ficha dela para lançar o que falta (a importação não sobrescreve).', v_ref));
    END IF;

    IF v_indice IS NOT NULL AND v_base IS NOT NULL THEN
      v_num_base := public.fn__permuta_indice_num(p_company_id, v_indice, v_base);
      v_num_vig  := public.fn__permuta_indice_num(p_company_id, v_indice, current_date);
      IF v_num_base IS NULL THEN
        v_erros := v_erros || to_jsonb(format('A série do %s não tem o número-índice de %s (data-base). Lance o índice em "Índices" antes de importar.', v_indice, to_char(v_base, 'MM/YYYY')));
      ELSIF COALESCE(v_valor, 0) > 0 THEN
        v_un_calc := round(v_valor / v_num_base, 6);
        IF v_un_plan IS NOT NULL AND abs(v_un_plan - v_un_calc) > 0.0001 THEN
          v_avisos := v_avisos || to_jsonb(format('Contrato: R$ %s ÷ %s (índice-base) = %s unidades; a planilha diz %s.',
            to_char(v_valor, 'FM999G999G990D00'), public.fn__permuta_num_br(v_num_base), public.fn__permuta_num_br(v_un_calc), public.fn__permuta_num_br(v_un_plan)));
        END IF;
      END IF;
    END IF;
    v_un_contrato := COALESCE(v_un_plan, v_un_calc);
    v_soma_plan := 0; v_soma_calc := 0;

    FOR pg IN SELECT * FROM jsonb_array_elements(COALESCE(p_dados->'pagamentos','[]')) x WHERE btrim(x->>'ref') = v_ref LOOP
      v_n_pg := v_n_pg + 1;
      v_data := NULLIF(pg->>'data', '')::date;
      v_ord  := NULLIF(pg->>'aditivo', '')::int;
      v_cot_plan := NULLIF(pg->>'cotacao', '')::numeric;
      v_un_pg_plan := NULLIF(pg->>'unidades', '')::numeric;
      v_cot := NULL; v_un_pg := NULL;
      IF v_data IS NULL OR COALESCE(NULLIF(pg->>'valor','')::numeric, 0) <= 0 THEN
        v_erros := v_erros || to_jsonb(format('Pagamento sem data ou sem valor (%s).', COALESCE(pg->>'historico', pg->>'nota', 'linha sem histórico')));
        CONTINUE;
      END IF;
      IF NULLIF(btrim(pg->>'nota'), '') IS NOT NULL THEN
        IF lower(btrim(pg->>'nota')) = ANY (v_notas) THEN
          v_erros := v_erros || to_jsonb(format('A nota %s aparece duas vezes nos pagamentos desta unidade.', pg->>'nota'));
        END IF;
        v_notas := v_notas || lower(btrim(pg->>'nota'));
      END IF;
      v_fixo := false;
      IF v_ord IS NOT NULL THEN
        SELECT (lower(COALESCE(a->>'tipo','fixo')) <> 'indexado') INTO v_fixo FROM jsonb_array_elements(COALESCE(p_dados->'aditivos','[]')) a
         WHERE btrim(a->>'ref') = v_ref AND (a->>'ordem')::int = v_ord LIMIT 1;
        IF NOT FOUND THEN
          v_erros := v_erros || to_jsonb(format('Pagamento de %s aponta para o %sº aditivo, que não está na aba "Aditivos".', to_char(v_data, 'DD/MM/YYYY'), v_ord));
          v_fixo := true;
        END IF;
      END IF;
      IF v_indice IS NOT NULL AND NOT v_fixo THEN
        v_cot := public.fn__permuta_indice_num(p_company_id, v_indice,
                   CASE WHEN v_regra = 'mes_anterior' THEN (date_trunc('month', v_data) - interval '1 month')::date ELSE v_data END);
        IF v_cot IS NULL THEN
          v_erros := v_erros || to_jsonb(format('A série do %s não tem o número-índice de %s (pagamento de %s). Lance o índice em "Índices".',
            v_indice, to_char(CASE WHEN v_regra = 'mes_anterior' THEN v_data - interval '1 month' ELSE v_data END, 'MM/YYYY'), to_char(v_data, 'DD/MM/YYYY')));
        ELSE
          v_un_pg := (pg->>'valor')::numeric / v_cot;
          IF v_ord IS NULL THEN v_soma_calc := v_soma_calc + v_un_pg; END IF;
          IF v_cot_plan IS NOT NULL AND abs(v_cot_plan - v_cot) > 0.0005 THEN
            v_avisos := v_avisos || to_jsonb(format('Pagamento de %s: a planilha usou a cotação %s; a série do %s tem %s.', to_char(v_data, 'DD/MM/YYYY'), public.fn__permuta_num_br(v_cot_plan), v_indice, public.fn__permuta_num_br(v_cot)));
          END IF;
          IF v_un_pg_plan IS NOT NULL AND abs(v_un_pg_plan - v_un_pg) > 0.0001 THEN
            v_avisos := v_avisos || to_jsonb(format('Pagamento de %s: R$ %s ÷ %s = %s unidades; a planilha diz %s.', to_char(v_data, 'DD/MM/YYYY'),
              to_char((pg->>'valor')::numeric, 'FM999G999G990D00'), public.fn__permuta_num_br(v_cot), public.fn__permuta_num_br(round(v_un_pg, 6)), public.fn__permuta_num_br(v_un_pg_plan)));
          END IF;
        END IF;
        IF v_ord IS NULL THEN
          v_soma_plan := v_soma_plan + COALESCE(v_un_pg_plan, v_un_pg, 0);
        ELSE
          -- pagamento de aditivo INDEXADO: soma no próprio aditivo (planilha e série separadas), nunca no contrato
          v_ad_pago := jsonb_set(v_ad_pago, ARRAY[v_ord::text], jsonb_build_object(
            'plan', COALESCE((v_ad_pago->(v_ord::text)->>'plan')::numeric, 0) + COALESCE(v_un_pg_plan, v_un_pg, 0),
            'calc', COALESCE((v_ad_pago->(v_ord::text)->>'calc')::numeric, 0) + COALESCE(v_un_pg, 0)));
        END IF;
      END IF;
      v_pgs := v_pgs || jsonb_build_object('data', v_data, 'historico', pg->>'historico', 'nota', pg->>'nota',
        'valor', round((pg->>'valor')::numeric, 2), 'aditivo', v_ord, 'cotacao_planilha', v_cot_plan, 'cotacao_serie', v_cot,
        'unidades_planilha', v_un_pg_plan, 'unidades_calc', round(v_un_pg, 6));
    END LOOP;

    -- Σ pago + saldo = contrato (em unidades do índice, tolerância 0,0001)
    IF v_indice IS NOT NULL AND v_un_contrato IS NOT NULL THEN
      IF v_saldo_plan IS NULL THEN
        v_avisos := v_avisos || to_jsonb('A planilha não trouxe o saldo em unidades: a conferência Σ pago + saldo = contrato não pôde ser feita.'::text);
      ELSIF abs(v_soma_plan + v_saldo_plan - v_un_contrato) > 0.0001 THEN
        v_erros := v_erros || to_jsonb(format('Não fecha: pago %s + saldo %s = %s unidades, mas o contrato tem %s (diferença %s).',
          public.fn__permuta_num_br(round(v_soma_plan, 6)), public.fn__permuta_num_br(v_saldo_plan), public.fn__permuta_num_br(round(v_soma_plan + v_saldo_plan, 6)),
          public.fn__permuta_num_br(v_un_contrato), public.fn__permuta_num_br(round(v_soma_plan + v_saldo_plan - v_un_contrato, 6))));
      END IF;
    END IF;

    FOR ad IN SELECT * FROM jsonb_array_elements(COALESCE(p_dados->'aditivos','[]')) x WHERE btrim(x->>'ref') = v_ref LOOP
      v_n_ad := v_n_ad + 1;
      IF NULLIF(ad->>'ordem','') IS NULL OR COALESCE(NULLIF(ad->>'valor','')::numeric, -1) < 0 THEN
        v_erros := v_erros || to_jsonb('Aditivo sem número (1, 2, 3…) ou sem valor.'::text);
      END IF;
      v_ad_idx := lower(COALESCE(ad->>'tipo','fixo')) = 'indexado';
      IF v_ad_idx AND (v_indice IS NULL OR NULLIF(ad->>'data','') IS NULL) THEN
        v_erros := v_erros || to_jsonb(format('O %sº aditivo é indexado, mas falta o índice do contrato ou a data do aditivo.', ad->>'ordem'));
      ELSIF v_ad_idx AND NULLIF(ad->>'ordem','') IS NOT NULL AND COALESCE(NULLIF(ad->>'valor','')::numeric, -1) >= 0 THEN
        -- Σ pago do aditivo (+ saldo do aditivo, se a planilha trouxe) = unidades do PRÓPRIO aditivo (tolerância 0,0001)
        v_ad_cot := public.fn__permuta_indice_num(p_company_id, v_indice, (ad->>'data')::date);
        v_ad_un_calc := CASE WHEN v_ad_cot > 0 THEN round((ad->>'valor')::numeric / v_ad_cot, 6) END;
        v_ad_un_plan := NULLIF(ad->>'unidades', '')::numeric;
        v_ad_un := COALESCE(v_ad_un_plan, v_ad_un_calc);
        v_ad_pago_plan := COALESCE((v_ad_pago->(ad->>'ordem')->>'plan')::numeric, 0);
        v_ad_pago_calc := COALESCE((v_ad_pago->(ad->>'ordem')->>'calc')::numeric, 0);
        v_ad_saldo_plan := NULLIF(ad->>'saldo_unidades', '')::numeric;
        v_ad_fecha := NULL;
        IF v_ad_cot IS NULL THEN
          v_erros := v_erros || to_jsonb(format('A série do %s não tem o número-índice de %s (data do %sº aditivo). Lance o índice em "Índices".',
            v_indice, to_char((ad->>'data')::date, 'MM/YYYY'), ad->>'ordem'));
        ELSE
          IF v_ad_un_plan IS NOT NULL AND abs(v_ad_un_plan - v_ad_un_calc) > 0.0001 THEN
            v_avisos := v_avisos || to_jsonb(format('%sº aditivo: R$ %s ÷ %s = %s unidades; a planilha diz %s.', ad->>'ordem',
              to_char((ad->>'valor')::numeric, 'FM999G999G990D00'), public.fn__permuta_num_br(v_ad_cot), public.fn__permuta_num_br(v_ad_un_calc), public.fn__permuta_num_br(v_ad_un_plan)));
          END IF;
          IF v_ad_saldo_plan IS NOT NULL THEN
            v_ad_fecha := abs(v_ad_pago_plan + v_ad_saldo_plan - v_ad_un) <= 0.0001;
            IF NOT v_ad_fecha THEN
              v_erros := v_erros || to_jsonb(format('O %sº aditivo não fecha: pago %s + saldo %s = %s unidades, mas o aditivo tem %s (diferença %s).', ad->>'ordem',
                public.fn__permuta_num_br(round(v_ad_pago_plan, 6)), public.fn__permuta_num_br(v_ad_saldo_plan), public.fn__permuta_num_br(round(v_ad_pago_plan + v_ad_saldo_plan, 6)),
                public.fn__permuta_num_br(v_ad_un), public.fn__permuta_num_br(round(v_ad_pago_plan + v_ad_saldo_plan - v_ad_un, 6))));
            END IF;
          ELSIF v_ad_pago_plan - v_ad_un > 0.0001 THEN
            v_ad_fecha := false;
            v_erros := v_erros || to_jsonb(format('Os pagamentos do %sº aditivo somam %s unidades, mais que as %s do aditivo (diferença %s).', ad->>'ordem',
              public.fn__permuta_num_br(round(v_ad_pago_plan, 6)), public.fn__permuta_num_br(v_ad_un), public.fn__permuta_num_br(round(v_ad_pago_plan - v_ad_un, 6))));
          ELSE
            v_ad_fecha := true;  -- sem saldo na planilha: o saldo do aditivo é o que falta pagar (unidades − pago)
          END IF;
        END IF;
        v_ad_out := v_ad_out || jsonb_build_object('ordem', (ad->>'ordem')::int, 'descricao', ad->>'descricao', 'data', ad->>'data',
          'valor', (ad->>'valor')::numeric, 'cotacao_serie', v_ad_cot,
          'unidades_planilha', v_ad_un_plan, 'unidades_calc', v_ad_un_calc,
          'pago_unidades_planilha', round(v_ad_pago_plan, 6), 'pago_unidades_calc', round(v_ad_pago_calc, 6),
          'saldo_unidades_planilha', v_ad_saldo_plan,
          'saldo_unidades_calc', CASE WHEN v_ad_un_calc IS NOT NULL THEN round(v_ad_un_calc - v_ad_pago_calc, 6) END,
          'fecha', v_ad_fecha);
      END IF;
    END LOOP;
    FOR pc IN SELECT * FROM jsonb_array_elements(COALESCE(p_dados->'parcelas','[]')) x WHERE btrim(x->>'ref') = v_ref LOOP
      v_n_pc := v_n_pc + 1;
      IF NULLIF(pc->>'vencimento','') IS NULL OR COALESCE(NULLIF(pc->>'valor','')::numeric, -1) < 0 THEN
        v_erros := v_erros || to_jsonb('Parcela sem vencimento ou sem valor.'::text);
      END IF;
      IF NULLIF(pc->>'aditivo','') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p_dados->'aditivos','[]')) a
           WHERE btrim(a->>'ref') = v_ref AND (a->>'ordem')::int = (pc->>'aditivo')::int) THEN
        v_erros := v_erros || to_jsonb(format('Parcela aponta para o %sº aditivo, que não está na aba "Aditivos".', pc->>'aditivo'));
      END IF;
    END LOOP;

    v_tem_erro := v_tem_erro OR jsonb_array_length(v_erros) > 0;
    v_total_erros := v_total_erros + jsonb_array_length(v_erros);
    v_total_avisos := v_total_avisos + jsonb_array_length(v_avisos);
    v_out := v_out || jsonb_build_object(
      'ref', v_ref,
      'rotulo', concat_ws(' · ', NULLIF(btrim(u->>'edificio'),''), NULLIF(btrim(concat_ws(' ', NULLIF(btrim(u->>'tipo'),''), v_ref)),''),
                          CASE WHEN NULLIF(btrim(u->>'box'),'') IS NOT NULL THEN 'Box ' || btrim(u->>'box') END),
      'proprietario', u->>'proprietario', 'indice', v_indice, 'data_base', v_base, 'valor_contrato', v_valor,
      'indice_base', v_num_base, 'cotacao_hoje', v_num_vig,
      'contrato_unidades_calc', v_un_calc, 'contrato_unidades_planilha', v_un_plan,
      'pago_unidades_planilha', round(v_soma_plan, 6), 'pago_unidades_calc', round(v_soma_calc, 6),
      'saldo_unidades_planilha', v_saldo_plan,
      'saldo_unidades_calc', CASE WHEN v_un_calc IS NOT NULL THEN round(v_un_calc - v_soma_calc, 6) END,
      'saldo_rs_hoje', CASE WHEN v_un_calc IS NOT NULL AND v_num_vig IS NOT NULL THEN round((v_un_calc - v_soma_calc) * v_num_vig, 2) END,
      'fecha', v_indice IS NOT NULL AND v_saldo_plan IS NOT NULL AND v_un_contrato IS NOT NULL AND abs(v_soma_plan + v_saldo_plan - v_un_contrato) <= 0.0001,
      'aditivos_indexados', v_ad_out, 'pagamentos', v_pgs, 'erros', v_erros, 'avisos', v_avisos);
  END LOOP;

  IF NOT p_confirmar OR v_tem_erro THEN
    RETURN jsonb_build_object('ok', NOT (p_confirmar AND v_tem_erro), 'previa', true, 'gravado', false,
      'erro', CASE WHEN p_confirmar AND v_tem_erro THEN 'conferencia_falhou' END,
      'porque', CASE WHEN p_confirmar AND v_tem_erro THEN 'A planilha tem erros de conferência; nada foi gravado.' END,
      'o_que_fazer', CASE WHEN p_confirmar AND v_tem_erro THEN 'Corrija as linhas marcadas em vermelho na prévia e envie de novo.' END,
      'pode_importar', NOT v_tem_erro,
      'resumo', jsonb_build_object('unidades', jsonb_array_length(p_dados->'unidades'), 'pagamentos', v_n_pg, 'aditivos', v_n_ad,
                                   'parcelas', v_n_pc, 'erros', v_total_erros, 'avisos', v_total_avisos),
      'unidades', v_out);
  END IF;

  -- ── GRAVAÇÃO (só com p_confirmar e sem erro; tudo numa transação) ───────────────────────────────────────────────────
  FOR u IN SELECT * FROM jsonb_array_elements(p_dados->'unidades') LOOP
    v_ref := btrim(u->>'ref');
    INSERT INTO public.hub_permuta (company_id, ativo_descr, contratante, tipo_contrato, valor_permuta, indice_reajuste,
      data_base, status, regra_cotacao, unidade_edificio, unidade_tipo, unidade_numero, unidade_box, data_prevista_chaves, criado_por)
    VALUES (p_company_id,
      left(concat_ws(' — ', 'Permuta da unidade ' || v_ref, NULLIF(btrim(u->>'edificio'),'')), 250),
      NULLIF(btrim(u->>'proprietario'),''), '100_permuta', (u->>'valor_contrato')::numeric, NULLIF(btrim(u->>'indice'),''),
      (u->>'data_base')::date, 'em_andamento',
      CASE WHEN lower(COALESCE(u->>'regra_cotacao','')) LIKE '%anterior%' THEN 'mes_anterior' ELSE 'mes_pagamento' END,
      NULLIF(btrim(u->>'edificio'),''), NULLIF(btrim(u->>'tipo'),''), v_ref, NULLIF(btrim(u->>'box'),''),
      NULLIF(u->>'data_chaves','')::date, auth.uid())
    RETURNING id INTO v_pid;
    v_ids := v_ids || to_jsonb(v_pid);
    IF NULLIF(btrim(u->>'proprietario'),'') IS NOT NULL THEN
      INSERT INTO public.hub_permuta_parte (permuta_id, company_id, papel, nome, documento, contato)
      VALUES (v_pid, p_company_id, 'proprietario', btrim(u->>'proprietario'), NULLIF(btrim(u->>'documento'),''), NULLIF(btrim(u->>'contato'),''));
    END IF;
    v_map := '{}';
    FOR ad IN SELECT * FROM jsonb_array_elements(COALESCE(p_dados->'aditivos','[]')) x WHERE btrim(x->>'ref') = v_ref ORDER BY (x->>'ordem')::int LOOP
      INSERT INTO public.hub_permuta_aditivo (permuta_id, company_id, descricao, tipo, indice, data_base, valor, ordem, pago_por, criado_por)
      VALUES (v_pid, p_company_id, COALESCE(NULLIF(btrim(ad->>'descricao'),''), (ad->>'ordem') || 'º aditivo'),
        CASE WHEN lower(COALESCE(ad->>'tipo','fixo')) = 'indexado' THEN 'indexado' ELSE 'fixo' END,
        CASE WHEN lower(COALESCE(ad->>'tipo','fixo')) = 'indexado' THEN NULLIF(btrim(u->>'indice'),'') END,
        NULLIF(ad->>'data','')::date, (ad->>'valor')::numeric, (ad->>'ordem')::int, NULLIF(btrim(ad->>'pago_por'),''), auth.uid())
      RETURNING id INTO v_aid;
      v_map := v_map || jsonb_build_object(ad->>'ordem', v_aid);
    END LOOP;
    FOR pc IN SELECT * FROM jsonb_array_elements(COALESCE(p_dados->'parcelas','[]')) x WHERE btrim(x->>'ref') = v_ref LOOP
      INSERT INTO public.hub_permuta_parcela (permuta_id, company_id, aditivo_id, tipo, numero, total_parcelas, descricao,
        vencimento, valor, baixada, data_baixa, criado_por)
      VALUES (v_pid, p_company_id, (v_map->>(pc->>'aditivo'))::uuid, 'mensal', NULLIF(pc->>'numero','')::int, NULLIF(pc->>'total','')::int,
        CASE WHEN NULLIF(pc->>'numero','') IS NOT NULL THEN 'Parcela ' || (pc->>'numero') || COALESCE('/' || NULLIF(pc->>'total',''), '') END,
        (pc->>'vencimento')::date, (pc->>'valor')::numeric, COALESCE((pc->>'paga')::boolean, false),
        CASE WHEN COALESCE((pc->>'paga')::boolean, false) THEN (pc->>'vencimento')::date END, auth.uid());
    END LOOP;
    FOR pg IN SELECT * FROM jsonb_array_elements(COALESCE(p_dados->'pagamentos','[]')) x WHERE btrim(x->>'ref') = v_ref ORDER BY (x->>'data')::date LOOP
      v_data := (pg->>'data')::date;
      INSERT INTO public.hub_permuta_movimento (permuta_id, company_id, tipo, competencia, valor, data, num_nota, historico,
        acrescimo_desconto, pago_por, aditivo_id, obs, criado_por)
      VALUES (v_pid, p_company_id,
        CASE lower(COALESCE(pg->>'forma','')) WHEN 'material' THEN 'material' WHEN 'dinheiro' THEN 'dinheiro' WHEN 'imovel' THEN 'imovel'
             WHEN 'imóvel' THEN 'imovel' WHEN 'servico' THEN 'servico' WHEN 'serviço' THEN 'servico'
             ELSE CASE WHEN NULLIF(btrim(pg->>'nota'),'') IS NOT NULL THEN 'servico' ELSE 'dinheiro' END END,
        date_trunc('month', v_data)::date, (pg->>'valor')::numeric, v_data, NULLIF(btrim(pg->>'nota'),''),
        NULLIF(btrim(pg->>'historico'),''), NULLIF(pg->>'acrescimo','')::numeric, NULLIF(btrim(pg->>'pago_por'),''),
        (v_map->>(pg->>'aditivo'))::uuid, 'importado do fichário', auth.uid());
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'previa', false, 'gravado', true, 'permutas', v_ids,
    'resumo', jsonb_build_object('unidades', jsonb_array_length(v_ids), 'pagamentos', v_n_pg, 'aditivos', v_n_ad, 'parcelas', v_n_pc,
                                 'avisos', v_total_avisos),
    'unidades', v_out);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_importar_fichario(uuid, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_importar_fichario(uuid, jsonb, boolean) TO authenticated, service_role;


-- "?" (RD-95): a conferência agora explica o aditivo indexado
UPDATE public.erp_ajuda_campo SET
  o_que_preencher = 'Calculado: soma das unidades pagas mais o saldo declarado tem de bater com as unidades do contrato (tolerância 0,0001). Pagamento com "Aditivo nº" de aditivo indexado fecha contra as unidades do próprio aditivo, não do contrato. A cotação de cada pagamento é comparada com a série do índice.',
  exemplo = '1603: contrato pago 295,819639 + saldo 237,454226 = 533,273865 — fecha; 1º e 2º aditivos indexados fecham à parte.',
  versao = versao + 1
WHERE chave = 'ge.permutas.importar.conferencia' AND o_que_preencher NOT LIKE '%aditivo indexado%';
