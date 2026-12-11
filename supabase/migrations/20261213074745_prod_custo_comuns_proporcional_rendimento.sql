-- P0 FRIOESTE (CEO + gerente de produção, 10/12 10:49, caixa da06c93e item B).
-- "Montar produto" / "Custo do produto": o rateio dos PASSOS COMUNS da origem cobrava 100% do único corte
-- cadastrado (coxão mole), inflando o custo/kg dele.
--
-- Causa (fn__prod_custo_produto, rateio por PESO): a parte dos comuns de cada corte era
--   custo_comum_origem × (kg_corte ÷ kg_SAÍDA), com kg_saida = kg_origem × SOMA_rendimento_dos_cortes_JÁ_cadastrados.
-- Com só 1 corte cadastrado, a soma é o rendimento dele mesmo → fator ≈ 1,0 → leva 100% dos comuns.
--
-- Correção (CPC 16/absorção, genérica — nada de bovino no código): cada corte leva a parte dos comuns proporcional
-- ao SEU rendimento sobre a origem INTEIRA (kg_corte ÷ kg_da_PEÇA_de_origem). Assim o coxão mole 19,4% da bola leva
-- ~19,4% dos comuns; a parte dos cortes ainda não cadastrados (e das perdas) fica como "não alocado" VISÍVEL
-- (custo_comum_nao_alocado_peca + pendência 'comuns_nao_alocados' → a tela mostra "O que falta: cadastrar os outros
-- cortes da origem"). Rateio por PEÇAS fica igual (1/n_cortes) — só o rateio por PESO tinha o viés reportado.
--
-- Prova RD-38 (DEMO Indústria b0700000-…0005, produto 46 "Coxão duro", só leitura) — origem 284 (rend 14%, soma 76%):
--   ANTES:  fator_comum 0,1875 · custo_comum_peca 0,1764 (absorve 14/76)
--   DEPOIS: fator_comum ≈ 0,1425 (14/100) · custo_comum_peca menor · não_alocado = comum × (1-0,76) visível
-- Migration aditiva: só reescreve o corpo da função (CREATE OR REPLACE preserva owner/grants); sem DDL de estrutura,
-- sem RLS, sem dado de cliente. Função interna (service_role/postgres); REVOKE anon/PUBLIC explícito (check_fn_guards).

CREATE OR REPLACE FUNCTION public.fn__prod_custo_produto(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_competencia date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_comp date := date_trunc('month', COALESCE(p_competencia, current_date))::date;
  v_kgp jsonb; v_kg numeric; o record; v_origens jsonb := '[]'::jsonb; v_passos jsonb; v_cargos jsonb;
  v_comum_origem numeric; v_proprio numeric; v_parte_comum numeric; v_kg_origem numeric; v_kg_origem_fonte text;
  v_soma_rend numeric; v_n_cortes int; v_kg_saida numeric; v_fator numeric; v_total numeric; v_pend jsonb; v_mo record;
  v_nao_alocado numeric;
BEGIN
  v_kgp := public.fn__prod_kg_por_peca(p_company_id, p_plant_id, p_produto_id);
  v_kg := (v_kgp->>'valor')::numeric;

  -- custo/hora de cada cargo usado (uma vez por cargo)
  SELECT COALESCE(jsonb_object_agg(c.cargo_id::text, public.fn__prod_cargo_custo_hora(p_company_id, p_plant_id, c.cargo_id, v_comp)), '{}'::jsonb)
    INTO v_cargos
    FROM (SELECT DISTINCT pa.cargo_id FROM prod_passo pa
           WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL AND pa.cargo_id IS NOT NULL
             AND (pa.produto_id = p_produto_id OR (pa.produto_id IS NULL AND pa.origem_produto_id IN (
                  SELECT e.origem_produto_id FROM prod_estrutura e WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id
                     AND e.produto_id = p_produto_id AND e.ativo)))) c;

  FOR o IN
    SELECT e.id AS estrutura_id, e.origem_produto_id, e.rendimento_padrao_pct AS rend, e.fonte_padrao, op.codigo, op.nome
      FROM prod_estrutura e JOIN prod_produto op ON op.id = e.origem_produto_id
     WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id AND e.ativo
     ORDER BY op.codigo
  LOOP
    SELECT * INTO v_mo FROM prod_montagem_origem mo WHERE mo.company_id = p_company_id AND mo.plant_id = p_plant_id AND mo.origem_produto_id = o.origem_produto_id;
    -- passos (comuns e próprios) com o custo por peça (da origem, para os comuns; do corte, para os próprios)
    WITH ps AS (
      SELECT pa.*, (v_cargos->(pa.cargo_id::text)) AS ch,
             CASE WHEN pa.passagem OR pa.seg_por_peca IS NULL OR pa.pessoas = 0 THEN 0
                  WHEN (v_cargos->(pa.cargo_id::text)->>'valor') IS NULL THEN NULL
                  ELSE round(pa.seg_por_peca * pa.pessoas * (v_cargos->(pa.cargo_id::text)->>'valor')::numeric / 3600.0, 6) END AS custo_peca
        FROM prod_passo pa
       WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL AND pa.origem_produto_id = o.origem_produto_id
         AND (pa.produto_id IS NULL OR pa.produto_id = p_produto_id))
    SELECT COALESCE(sum(custo_peca) FILTER (WHERE produto_id IS NULL), 0), COALESCE(sum(custo_peca) FILTER (WHERE produto_id IS NOT NULL), 0),
           COALESCE(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'comum', produto_id IS NULL, 'ordem', ordem, 'seg_por_peca', seg_por_peca,
             'pessoas', pessoas, 'passagem', passagem, 'a_medir', seg_por_peca IS NULL, 'cargo_id', cargo_id,
             'custo_hora', (ch->>'valor')::numeric, 'custo_hora_fonte', ch->>'fonte', 'custo_hora_estimado', COALESCE((ch->>'estimado')::boolean, true),
             'custo_peca_base', custo_peca) ORDER BY (produto_id IS NOT NULL), ordem), '[]'::jsonb),
           jsonb_agg(DISTINCT CASE WHEN seg_por_peca IS NULL THEN 'a_medir' WHEN NOT passagem AND pessoas > 0 AND cargo_id IS NULL THEN 'sem_cargo'
                                   WHEN NOT passagem AND pessoas > 0 AND custo_peca IS NULL THEN 'sem_custo_hora' END)
      INTO v_comum_origem, v_proprio, v_passos, v_pend
      FROM ps;

    -- divisão dos comuns entre os cortes da origem
    SELECT COALESCE(sum(e2.rendimento_padrao_pct), 0), count(*) INTO v_soma_rend, v_n_cortes
      FROM prod_estrutura e2 WHERE e2.company_id = p_company_id AND e2.plant_id = p_plant_id AND e2.origem_produto_id = o.origem_produto_id AND e2.ativo;
    -- kg da peça de origem: informado → sistema de produção → cadastro → derivado do corte (kg do corte ÷ rendimento)
    v_kg_origem := v_mo.kg_peca_manual; v_kg_origem_fonte := CASE WHEN v_kg_origem IS NOT NULL THEN 'manual' END;
    IF v_kg_origem IS NULL THEN
      SELECT (j->>'valor')::numeric, j->>'fonte' INTO v_kg_origem, v_kg_origem_fonte FROM (SELECT public.fn__prod_kg_por_peca(p_company_id, p_plant_id, o.origem_produto_id) j) x;
    END IF;
    IF v_kg_origem IS NULL AND v_kg > 0 AND o.rend > 0 THEN
      v_kg_origem := round(v_kg / (o.rend / 100.0), 3); v_kg_origem_fonte := 'derivado';
    END IF;
    IF COALESCE(v_mo.divisao, 'peso') = 'pecas' THEN
      v_fator := CASE WHEN v_n_cortes > 0 THEN 1.0 / v_n_cortes END;
      v_kg_saida := NULL;
    ELSE
      v_kg_saida := CASE WHEN v_kg_origem > 0 AND v_soma_rend > 0 THEN v_kg_origem * v_soma_rend / 100.0 END;
      -- Correção (P0 Frioeste 10/12): a parte dos comuns de CADA corte é proporcional ao rendimento DELE sobre a
      -- origem INTEIRA (kg do corte ÷ kg da PEÇA de origem), não sobre a soma só dos cortes já cadastrados. Assim um
      -- único corte leva só a SUA fração (ex.: coxão mole ~19%), não 100%; o restante fica "não alocado" (abaixo).
      v_fator := CASE WHEN v_kg_origem > 0 AND v_kg > 0 THEN v_kg / v_kg_origem END;
    END IF;
    v_parte_comum := CASE WHEN v_comum_origem = 0 THEN 0 WHEN v_fator IS NOT NULL THEN round(v_comum_origem * v_fator, 6) END;
    -- comuns ainda NÃO alocados (cortes não cadastrados + perdas) — só no rateio por peso; visível na tela.
    v_nao_alocado := CASE
      WHEN v_comum_origem IS NULL OR v_comum_origem = 0 THEN 0
      WHEN COALESCE(v_mo.divisao, 'peso') = 'peso' AND v_soma_rend IS NOT NULL
        THEN round(v_comum_origem * GREATEST(0, (100 - LEAST(v_soma_rend, 100))) / 100.0, 6)
      ELSE 0 END;
    v_total := CASE WHEN v_parte_comum IS NOT NULL THEN v_proprio + v_parte_comum END;
    IF v_parte_comum IS NULL THEN v_pend := v_pend || to_jsonb('sem_peso_origem'::text); END IF;
    IF v_kg IS NULL THEN v_pend := v_pend || to_jsonb('sem_kg_peca'::text); END IF;
    IF COALESCE(v_nao_alocado, 0) > 0 THEN v_pend := v_pend || to_jsonb('comuns_nao_alocados'::text); END IF;

    -- custo final de cada passo para ESTE corte (o comum já dividido)
    SELECT jsonb_agg(p || jsonb_build_object('custo_peca',
             CASE WHEN (p->>'comum')::boolean THEN CASE WHEN v_fator IS NOT NULL AND (p->>'custo_peca_base') IS NOT NULL
                                                         THEN round((p->>'custo_peca_base')::numeric * v_fator, 6) END
                  ELSE (p->>'custo_peca_base')::numeric END)) INTO v_passos
      FROM jsonb_array_elements(v_passos) p;

    v_origens := v_origens || jsonb_build_object(
      'estrutura_id', o.estrutura_id, 'origem_produto_id', o.origem_produto_id, 'codigo', o.codigo, 'nome', o.nome,
      'rendimento_pct', o.rend, 'rendimento_fonte', o.fonte_padrao, 'divisao', COALESCE(v_mo.divisao, 'peso'),
      'kg_peca_origem', v_kg_origem, 'kg_peca_origem_fonte', v_kg_origem_fonte, 'kg_saida_origem', round(v_kg_saida, 3),
      'soma_rendimento_pct', v_soma_rend, 'cortes_da_origem', v_n_cortes, 'fator_comum', round(v_fator, 6),
      'custo_comum_origem_peca', round(v_comum_origem, 4), 'custo_comum_peca', round(v_parte_comum, 4),
      'custo_comum_nao_alocado_peca', round(v_nao_alocado, 4),
      'custo_proprio_peca', round(v_proprio, 4), 'custo_mo_peca', round(v_total, 4),
      'mo_rs_kg', CASE WHEN v_total IS NOT NULL AND v_kg > 0 THEN round(v_total / v_kg, 4) END,
      'passos', COALESCE(v_passos, '[]'::jsonb),
      'pendencias', COALESCE((SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(COALESCE(v_pend, '[]'::jsonb)) x WHERE x IS NOT NULL), '[]'::jsonb));
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'competencia', v_comp, 'kg_peca', v_kg, 'kg_peca_fonte', v_kgp->>'fonte', 'kg_peca_info', v_kgp,
    'cargos', v_cargos, 'origens', v_origens);
END $function$;

REVOKE ALL ON FUNCTION public.fn__prod_custo_produto(uuid, uuid, uuid, date) FROM anon, PUBLIC;
