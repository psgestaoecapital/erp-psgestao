-- Indústria › Metal-mecânica · M3 · Custo e preço (tela 213).
-- Code: code-desenvolvedor-3. Depende de: 20261210171045_ind_metalmecanica_m2_ficha (M2) e 20261210170045 (M1).
--
-- Cascata por conjunto (decisões do CEO 07/12):
--   materiais  = Σ quantidade × (1 + perda) × custo médio do estoque (sem custo médio: último custo, marcado "estimado")
--   mão de obra = Σ tempo × pessoas × custo/hora do cargo (folha agregada por cargo, ≥ 3 pessoas, via fn__prod_cargo_custo_hora;
--                 sem folha: custo/hora manual do passo, marcado "estimado"; sem tempo: "a medir")
--   terceiros  = Σ valor do serviço por reboque
--   utilidades = linha "a cadastrar" (energia/gás por hora chegam no P4 do épico; aqui não inventamos valor)
--   indiretos  = horas de mão de obra × R$/h da empresa (ind_preco_config.indireto_hora)
-- Preço: margem alvo sobre o preço de venda (padrão) ou markup sobre o custo (alternativa), ambos editáveis por empresa:
--   margem: P = (C + frete) / (1 − (margem + ICMS + PIS/COFINS + IBS/CBS + comissão)/100);  markup: P = (C + frete) × (1 + markup/100)
--   IPI é por fora: preço com IPI = P × (1 + IPI/100).
--   RD-107: as alíquotas são as que a EMPRESA informa; enquanto `aliquotas_confirmadas` = false a tela mostra "a confirmar com
--   o contador". Nenhuma alíquota é cravada no código.
-- ADITIVA: só funções NOVAS (SECURITY DEFINER + fn__guarda_empresa; REVOKE anon/PUBLIC; internas fn__mm_* sem EXECUTE para usuário),
-- 1 tela no menu, system_screens e "?" (RD-95). Nenhuma tabela/função existente é alterada. Custo de pessoa só por cargo agregado.

-- ============================================================================================================
-- 1) Internas
-- ============================================================================================================
-- 1.1) Configuração de preço da empresa (padrão quando não existe).
CREATE OR REPLACE FUNCTION public.fn__mm_preco_cfg(p_company_id uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  SELECT COALESCE(
    (SELECT (to_jsonb(k) - 'company_id' - 'atualizado_por') || jsonb_build_object('origem', 'empresa') FROM ind_preco_config k WHERE k.company_id = p_company_id),
    jsonb_build_object('indireto_hora', 0, 'modo_preco', 'margem', 'margem_alvo_pct', 15, 'markup_pct', 30, 'ipi_pct', 0, 'icms_pct', 0,
                       'pis_cofins_pct', 0, 'ibs_cbs_pct', 0, 'comissao_pct', 0, 'frete_valor', 0, 'aliquotas_confirmadas', false,
                       'aliquotas_obs', NULL, 'atualizado_em', NULL, 'origem', 'padrao'));
$fn$;
REVOKE ALL ON FUNCTION public.fn__mm_preco_cfg(uuid) FROM PUBLIC, anon, authenticated;

-- 1.2) Preço sugerido a partir do custo (C) e da configuração. Devolve preço, impostos, comissão, margem R$ e %.
CREATE OR REPLACE FUNCTION public.fn__mm_preco(p_custo numeric, p_cfg jsonb)
 RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public' AS $fn$
DECLARE
  v_frete numeric := COALESCE((p_cfg->>'frete_valor')::numeric, 0);
  v_ded numeric := COALESCE((p_cfg->>'icms_pct')::numeric, 0) + COALESCE((p_cfg->>'pis_cofins_pct')::numeric, 0)
                 + COALESCE((p_cfg->>'ibs_cbs_pct')::numeric, 0);
  v_com numeric := COALESCE((p_cfg->>'comissao_pct')::numeric, 0);
  v_ipi numeric := COALESCE((p_cfg->>'ipi_pct')::numeric, 0);
  v_modo text := COALESCE(p_cfg->>'modo_preco', 'margem');
  v_p numeric; v_div numeric;
BEGIN
  IF p_custo IS NULL THEN RETURN NULL; END IF;
  IF v_modo = 'markup' THEN
    v_p := (p_custo + v_frete) * (1 + COALESCE((p_cfg->>'markup_pct')::numeric, 0) / 100);
  ELSE
    v_div := 1 - (COALESCE((p_cfg->>'margem_alvo_pct')::numeric, 0) + v_ded + v_com) / 100;
    IF v_div <= 0 THEN
      RETURN jsonb_build_object('erro', 'Margem + impostos + comissão chegam a 100% ou mais: não há preço possível.');
    END IF;
    v_p := (p_custo + v_frete) / v_div;
  END IF;
  RETURN public.fn__mm_margem(round(v_p, 2), p_custo, p_cfg) || jsonb_build_object('modo', v_modo, 'preco_com_ipi', round(v_p * (1 + v_ipi / 100), 2),
         'ipi_rs', round(v_p * v_ipi / 100, 2));
END $fn$;

-- 1.3) Margem de um preço (sugerido ou praticado): P − C − frete − P × (impostos + comissão).
CREATE OR REPLACE FUNCTION public.fn__mm_margem(p_preco numeric, p_custo numeric, p_cfg jsonb)
 RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public' AS $fn$
DECLARE
  v_frete numeric := COALESCE((p_cfg->>'frete_valor')::numeric, 0);
  v_imp numeric; v_com numeric; v_m numeric;
BEGIN
  IF p_preco IS NULL OR p_custo IS NULL THEN RETURN NULL; END IF;
  v_imp := round(p_preco * (COALESCE((p_cfg->>'icms_pct')::numeric, 0) + COALESCE((p_cfg->>'pis_cofins_pct')::numeric, 0)
                          + COALESCE((p_cfg->>'ibs_cbs_pct')::numeric, 0)) / 100, 2);
  v_com := round(p_preco * COALESCE((p_cfg->>'comissao_pct')::numeric, 0) / 100, 2);
  v_m := round(p_preco - p_custo - v_frete - v_imp - v_com, 2);
  RETURN jsonb_build_object('preco', p_preco, 'custo', round(p_custo, 2), 'frete', v_frete, 'impostos_rs', v_imp, 'comissao_rs', v_com,
         'margem_rs', v_m, 'margem_pct', CASE WHEN p_preco > 0 THEN round(v_m / p_preco * 100, 2) END);
END $fn$;
REVOKE ALL ON FUNCTION public.fn__mm_margem(numeric, numeric, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn__mm_preco(numeric, jsonb) FROM PUBLIC, anon, authenticated;

-- 1.4) Custo detalhado de UMA ficha (modelo ou opcional): itens, passos e totais por conjunto.
--      p_base_itens: para o opcional, os itens do modelo (para descontar o item trocado).
CREATE OR REPLACE FUNCTION public.fn__mm_ficha_custo(p_company_id uuid, p_ficha_id uuid, p_plant_id uuid, p_competencia date, p_indireto_hora numeric)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_itens jsonb; v_passos jsonb; v_rev jsonb; v_modelo uuid;
BEGIN
  SELECT f.modelo_id INTO v_modelo FROM fichas_tecnicas f WHERE f.id = p_ficha_id;
  SELECT r.custos INTO v_rev FROM ficha_revisao r WHERE r.ficha_id = COALESCE(v_modelo, p_ficha_id) ORDER BY r.versao DESC LIMIT 1;

  WITH it AS (
    SELECT i.id, i.conjunto_id, i.tipo_item, i.codigo, i.nome, i.unidade, i.quantidade, i.perda_pct, i.acao_opcional, i.substitui_produto_id,
           i.produto_id, i.memoria_calculo,
           CASE WHEN i.tipo_item = 'terceiro' THEN i.preco_unitario ELSE COALESCE(NULLIF(e.preco_custo_medio, 0), NULLIF(e.preco_custo, 0)) END AS custo_unit,
           (i.tipo_item = 'material' AND COALESCE(e.preco_custo_medio, 0) = 0) AS estimado,
           CASE WHEN i.produto_id IS NOT NULL THEN (v_rev->>(i.produto_id::text))::numeric END AS custo_revisao,
           CASE WHEN upper(COALESCE(i.unidade, '')) = 'KG' AND i.tipo_item = 'material' THEN i.quantidade * (1 + i.perda_pct / 100) ELSE 0 END AS kg
      FROM ficha_itens i LEFT JOIN erp_produtos e ON e.id = i.produto_id
     WHERE i.ficha_id = p_ficha_id AND i.excluido_em IS NULL)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', it.id, 'conjunto_id', it.conjunto_id, 'tipo_item', it.tipo_item, 'codigo', it.codigo,
           'nome', it.nome, 'unidade', it.unidade, 'quantidade', it.quantidade, 'perda_pct', it.perda_pct, 'produto_id', it.produto_id,
           'acao_opcional', it.acao_opcional, 'substitui_produto_id', it.substitui_produto_id, 'memoria', it.memoria_calculo,
           'custo_unit', it.custo_unit, 'estimado', it.estimado, 'sem_custo', it.custo_unit IS NULL, 'kg', round(it.kg, 3),
           'total', round(COALESCE(it.quantidade * (1 + it.perda_pct / 100) * it.custo_unit, 0), 2),
           'custo_revisao', it.custo_revisao,
           'subiu_pct', CASE WHEN it.custo_revisao > 0 AND it.custo_unit > it.custo_revisao * 1.001
                             THEN round((it.custo_unit / it.custo_revisao - 1) * 100, 1) END)
         ORDER BY it.tipo_item, it.codigo, it.nome), '[]'::jsonb)
    INTO v_itens FROM it;

  WITH ps AS (
    SELECT p.id, p.conjunto_id, p.nome, p.tipo, p.pessoas, p.tempo_min, p.setor_id, s.nome AS setor, p.cargo_id, c.nome AS cargo,
           p.custo_hora_manual, public.fn__prod_cargo_custo_hora(p_company_id, p_plant_id, p.cargo_id, p_competencia) AS ch
      FROM ficha_passo p LEFT JOIN prod_setor s ON s.id = p.setor_id LEFT JOIN prod_cargo c ON c.id = p.cargo_id
     WHERE p.ficha_id = p_ficha_id AND p.excluido_em IS NULL),
  ps2 AS (
    SELECT ps.*, COALESCE(ps.tempo_min, 0) / 60.0 * ps.pessoas AS horas,
           CASE WHEN (ps.ch->>'valor') IS NOT NULL THEN (ps.ch->>'valor')::numeric ELSE ps.custo_hora_manual END AS custo_hora,
           CASE WHEN (ps.ch->>'valor') IS NOT NULL THEN ps.ch->>'fonte' WHEN ps.custo_hora_manual IS NOT NULL THEN 'manual_passo' ELSE 'sem_dado' END AS fonte,
           CASE WHEN (ps.ch->>'valor') IS NOT NULL THEN COALESCE((ps.ch->>'estimado')::boolean, false) ELSE true END AS estimado
      FROM ps)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'conjunto_id', conjunto_id, 'nome', nome, 'tipo', tipo, 'pessoas', pessoas,
           'tempo_min', tempo_min, 'a_medir', tempo_min IS NULL, 'setor_id', setor_id, 'setor', setor, 'cargo', cargo,
           'horas', round(horas, 2), 'custo_hora', round(custo_hora, 2), 'fonte', fonte, 'estimado', estimado,
           'mo', round(COALESCE(horas * custo_hora, 0), 2), 'indiretos', round(horas * p_indireto_hora, 2))
         ORDER BY conjunto_id, nome), '[]'::jsonb)
    INTO v_passos FROM ps2;

  RETURN jsonb_build_object('itens', v_itens, 'passos', v_passos);
END $fn$;
REVOKE ALL ON FUNCTION public.fn__mm_ficha_custo(uuid, uuid, uuid, date, numeric) FROM PUBLIC, anon, authenticated;

-- 1.5) Soma de um bloco de itens/passos (jsonb) → {materiais, terceiros, mo, indiretos, horas, kg}
CREATE OR REPLACE FUNCTION public.fn__mm_somar(p_itens jsonb, p_passos jsonb)
 RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $fn$
  SELECT jsonb_build_object(
    'materiais', COALESCE((SELECT sum((x->>'total')::numeric) FROM jsonb_array_elements(p_itens) x WHERE x->>'tipo_item' = 'material'), 0),
    'terceiros', COALESCE((SELECT sum((x->>'total')::numeric) FROM jsonb_array_elements(p_itens) x WHERE x->>'tipo_item' = 'terceiro'), 0),
    'kg',        COALESCE((SELECT sum((x->>'kg')::numeric) FROM jsonb_array_elements(p_itens) x), 0),
    'mo',        COALESCE((SELECT sum((x->>'mo')::numeric) FROM jsonb_array_elements(p_passos) x), 0),
    'indiretos', COALESCE((SELECT sum((x->>'indiretos')::numeric) FROM jsonb_array_elements(p_passos) x), 0),
    'horas',     COALESCE((SELECT sum((x->>'horas')::numeric) FROM jsonb_array_elements(p_passos) x), 0));
$fn$;
REVOKE ALL ON FUNCTION public.fn__mm_somar(jsonb, jsonb) FROM PUBLIC, anon, authenticated;

-- ============================================================================================================
-- 2) RPCs da tela 213
-- ============================================================================================================
-- 2.1) Custo e preço de um modelo, com os opcionais escolhidos (p_opcionais) somados ao total.
CREATE OR REPLACE FUNCTION public.fn_mm_custo_preco(p_company_id uuid, p_ficha_id uuid, p_opcionais uuid[] DEFAULT '{}'::uuid[], p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_f record; v_plant uuid; v_cfg jsonb; v_ind numeric; v_comp date := date_trunc('month', COALESCE(p_competencia, current_date))::date;
  v_base jsonb; v_conj jsonb; v_tot jsonb; v_custo numeric; v_opc jsonb := '[]'::jsonb; o record; v_oc jsonb; v_os jsonb; v_delta numeric;
  v_troca numeric; v_sel_custo numeric := 0; v_sel_horas numeric := 0; v_sel_kg numeric := 0; v_sel_mat numeric := 0; v_sel_ter numeric := 0;
  v_sel_mo numeric := 0; v_sel_ind numeric := 0; v_rev record; v_total numeric;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF public.fn__mm_ficha_assert(p_company_id, p_ficha_id) <> 'modelo' THEN RAISE EXCEPTION 'Escolha um modelo (o opcional sai junto com ele).'; END IF;
  SELECT f.* INTO v_f FROM fichas_tecnicas f WHERE f.id = p_ficha_id;
  v_plant := COALESCE(v_f.plant_id, (SELECT p.id FROM industrial_plants p WHERE p.company_id = p_company_id AND COALESCE(p.is_active, true) ORDER BY p.created_at LIMIT 1));
  v_cfg := public.fn__mm_preco_cfg(p_company_id);
  v_ind := COALESCE((v_cfg->>'indireto_hora')::numeric, 0);
  v_base := public.fn__mm_ficha_custo(p_company_id, p_ficha_id, v_plant, v_comp, v_ind);

  -- por conjunto (+ "Sem conjunto" quando houver linha solta)
  SELECT COALESCE(jsonb_agg(c ORDER BY (c->>'ordem')::int), '[]'::jsonb) INTO v_conj FROM (
    SELECT jsonb_build_object('id', k.id, 'nome', k.nome, 'ordem', k.ordem) ||
           public.fn__mm_somar(
             COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(v_base->'itens') x WHERE x->>'conjunto_id' = k.id::text), '[]'::jsonb),
             COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(v_base->'passos') x WHERE x->>'conjunto_id' = k.id::text), '[]'::jsonb)) AS c
      FROM ficha_conjunto k WHERE k.ficha_id = p_ficha_id AND k.excluido_em IS NULL
    UNION ALL
    SELECT jsonb_build_object('id', NULL, 'nome', 'Sem conjunto', 'ordem', 9999) ||
           public.fn__mm_somar(
             COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(v_base->'itens') x WHERE x->>'conjunto_id' IS NULL), '[]'::jsonb),
             COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(v_base->'passos') x WHERE x->>'conjunto_id' IS NULL), '[]'::jsonb))
     WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(v_base->'itens') x WHERE x->>'conjunto_id' IS NULL)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_base->'passos') x WHERE x->>'conjunto_id' IS NULL)
  ) s;
  SELECT jsonb_agg(c || jsonb_build_object('total', round((c->>'materiais')::numeric + (c->>'terceiros')::numeric + (c->>'mo')::numeric
                                                         + (c->>'indiretos')::numeric, 2)) ORDER BY (c->>'ordem')::int)
    INTO v_conj FROM jsonb_array_elements(v_conj) c;

  v_tot := public.fn__mm_somar(v_base->'itens', v_base->'passos');
  v_custo := (v_tot->>'materiais')::numeric + (v_tot->>'terceiros')::numeric + (v_tot->>'mo')::numeric + (v_tot->>'indiretos')::numeric;

  -- opcionais: custo próprio (soma; troca = novo − item trocado do modelo) e preço próprio
  FOR o IN SELECT f.id, f.codigo, f.nome, f.preco_praticado FROM fichas_tecnicas f
            WHERE f.modelo_id = p_ficha_id AND f.tipo_ficha = 'opcional' AND f.excluido_em IS NULL ORDER BY f.codigo, f.nome LOOP
    v_oc := public.fn__mm_ficha_custo(p_company_id, o.id, v_plant, v_comp, v_ind);
    v_os := public.fn__mm_somar(v_oc->'itens', v_oc->'passos');
    SELECT COALESCE(sum((b->>'total')::numeric), 0) INTO v_troca
      FROM jsonb_array_elements(v_oc->'itens') x
      JOIN jsonb_array_elements(v_base->'itens') b ON b->>'produto_id' = x->>'substitui_produto_id'
     WHERE x->>'acao_opcional' = 'troca';
    v_delta := (v_os->>'materiais')::numeric - v_troca + (v_os->>'terceiros')::numeric + (v_os->>'mo')::numeric + (v_os->>'indiretos')::numeric;
    v_opc := v_opc || jsonb_build_object('id', o.id, 'codigo', o.codigo, 'nome', o.nome, 'selecionado', o.id = ANY (COALESCE(p_opcionais, '{}'::uuid[])),
      'materiais', round((v_os->>'materiais')::numeric - v_troca, 2), 'item_trocado', round(v_troca, 2), 'terceiros', (v_os->>'terceiros')::numeric,
      'mo', (v_os->>'mo')::numeric, 'indiretos', (v_os->>'indiretos')::numeric, 'horas', (v_os->>'horas')::numeric,
      'custo', round(v_delta, 2), 'preco', public.fn__mm_preco(v_delta, v_cfg - 'frete_valor'),
      'preco_praticado', o.preco_praticado, 'praticado', public.fn__mm_margem(o.preco_praticado, v_delta, v_cfg - 'frete_valor'),
      'itens', v_oc->'itens', 'passos', v_oc->'passos');
    IF o.id = ANY (COALESCE(p_opcionais, '{}'::uuid[])) THEN
      v_sel_custo := v_sel_custo + v_delta; v_sel_horas := v_sel_horas + (v_os->>'horas')::numeric; v_sel_kg := v_sel_kg + (v_os->>'kg')::numeric;
      v_sel_mat := v_sel_mat + (v_os->>'materiais')::numeric - v_troca; v_sel_ter := v_sel_ter + (v_os->>'terceiros')::numeric;
      v_sel_mo := v_sel_mo + (v_os->>'mo')::numeric; v_sel_ind := v_sel_ind + (v_os->>'indiretos')::numeric;
    END IF;
  END LOOP;

  v_total := v_custo + v_sel_custo;
  SELECT r.versao, r.em INTO v_rev FROM ficha_revisao r WHERE r.ficha_id = p_ficha_id ORDER BY r.versao DESC LIMIT 1;

  RETURN jsonb_build_object('ok', true, 'competencia', v_comp,
    'ficha', jsonb_build_object('id', v_f.id, 'codigo', v_f.codigo, 'nome', v_f.nome, 'revisao', v_f.revisao, 'preco_praticado', v_f.preco_praticado,
             'dado_exemplo', v_f.dado_exemplo, 'plant_id', v_plant),
    'revisao', CASE WHEN v_rev.versao IS NOT NULL THEN jsonb_build_object('versao', v_rev.versao, 'em', v_rev.em) END,
    'config', v_cfg,
    'conjuntos', v_conj,
    'utilidades', jsonb_build_object('valor', 0, 'situacao', 'a cadastrar'),
    'modelo', jsonb_build_object('materiais', round((v_tot->>'materiais')::numeric, 2), 'terceiros', round((v_tot->>'terceiros')::numeric, 2),
              'mo', round((v_tot->>'mo')::numeric, 2), 'indiretos', round((v_tot->>'indiretos')::numeric, 2), 'horas', round((v_tot->>'horas')::numeric, 2),
              'kg', round((v_tot->>'kg')::numeric, 1), 'custo', round(v_custo, 2)),
    'totais', jsonb_build_object('materiais', round((v_tot->>'materiais')::numeric + v_sel_mat, 2), 'terceiros', round((v_tot->>'terceiros')::numeric + v_sel_ter, 2),
              'mo', round((v_tot->>'mo')::numeric + v_sel_mo, 2), 'indiretos', round((v_tot->>'indiretos')::numeric + v_sel_ind, 2), 'utilidades', 0,
              'horas', round((v_tot->>'horas')::numeric + v_sel_horas, 2), 'kg', round((v_tot->>'kg')::numeric + v_sel_kg, 1), 'custo', round(v_total, 2),
              'opcionais', round(v_sel_custo, 2)),
    'preco', public.fn__mm_preco(v_total, v_cfg),
    'praticado', CASE WHEN v_f.preco_praticado IS NOT NULL THEN
                   public.fn__mm_margem(v_f.preco_praticado + COALESCE((SELECT sum(f.preco_praticado) FROM fichas_tecnicas f WHERE f.id = ANY (COALESCE(p_opcionais, '{}'::uuid[]))
                                                                        AND f.modelo_id = p_ficha_id AND f.excluido_em IS NULL), 0), v_total, v_cfg) END,
    'opcionais', v_opc,
    'top_materiais', COALESCE((SELECT jsonb_agg(x ORDER BY (x->>'total')::numeric DESC) FROM (
                       SELECT x FROM jsonb_array_elements(v_base->'itens') x WHERE x->>'tipo_item' = 'material' ORDER BY (x->>'total')::numeric DESC LIMIT 10) t), '[]'::jsonb),
    'horas_setor', COALESCE((SELECT jsonb_agg(jsonb_build_object('setor', setor, 'horas', round(h, 2), 'mo', round(m, 2)) ORDER BY h DESC) FROM (
                       SELECT COALESCE(x->>'setor', 'Sem setor') AS setor, sum((x->>'horas')::numeric) h, sum((x->>'mo')::numeric) m
                         FROM jsonb_array_elements(v_base->'passos') x GROUP BY 1) t), '[]'::jsonb),
    'itens', v_base->'itens', 'passos', v_base->'passos',
    'alertas', jsonb_build_object(
       'subiu', COALESCE((SELECT jsonb_agg(jsonb_build_object('codigo', x->>'codigo', 'nome', x->>'nome', 'antes', (x->>'custo_revisao')::numeric,
                          'agora', (x->>'custo_unit')::numeric, 'pct', (x->>'subiu_pct')::numeric) ORDER BY (x->>'subiu_pct')::numeric DESC)
                          FROM jsonb_array_elements(v_base->'itens') x WHERE x->>'subiu_pct' IS NOT NULL), '[]'::jsonb),
       'a_medir', (SELECT count(*) FROM jsonb_array_elements(v_base->'passos') x WHERE (x->>'a_medir')::boolean),
       'mo_estimada', (SELECT count(*) FROM jsonb_array_elements(v_base->'passos') x WHERE (x->>'estimado')::boolean AND x->>'fonte' <> 'sem_dado'),
       'mo_sem_custo', (SELECT count(*) FROM jsonb_array_elements(v_base->'passos') x WHERE x->>'fonte' = 'sem_dado'),
       'material_estimado', (SELECT count(*) FROM jsonb_array_elements(v_base->'itens') x WHERE (x->>'estimado')::boolean AND NOT (x->>'sem_custo')::boolean),
       'material_sem_custo', (SELECT count(*) FROM jsonb_array_elements(v_base->'itens') x WHERE x->>'tipo_item' = 'material' AND (x->>'sem_custo')::boolean),
       'aliquotas_confirmadas', COALESCE((v_cfg->>'aliquotas_confirmadas')::boolean, false),
       'config_padrao', v_cfg->>'origem' = 'padrao'));
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_custo_preco(uuid, uuid, uuid[], date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_custo_preco(uuid, uuid, uuid[], date) TO authenticated, service_role;

-- 2.2) Salva a formação de preço da empresa (rastreável em audit: atualizado_por/em).
CREATE OR REPLACE FUNCTION public.fn_mm_preco_config_salvar(p_company_id uuid, p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_atual jsonb; v_n jsonb; v_modo text;
  f_num CONSTANT text[] := ARRAY['indireto_hora','margem_alvo_pct','markup_pct','ipi_pct','icms_pct','pis_cofins_pct','ibs_cbs_pct','comissao_pct','frete_valor'];
  k text; v numeric;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_atual := public.fn__mm_preco_cfg(p_company_id);
  v_n := v_atual;
  FOREACH k IN ARRAY f_num LOOP
    IF p_dados ? k THEN
      v := NULLIF(p_dados->>k, '')::numeric;
      IF v IS NULL OR v < 0 THEN RAISE EXCEPTION 'Valor inválido em %: use zero ou mais.', k; END IF;
      IF k LIKE '%_pct' AND k <> 'markup_pct' AND v >= 100 THEN RAISE EXCEPTION 'Percentual de % precisa ficar abaixo de 100%%.', k; END IF;
      v_n := jsonb_set(v_n, ARRAY[k], to_jsonb(v));
    END IF;
  END LOOP;
  v_modo := COALESCE(NULLIF(p_dados->>'modo_preco', ''), v_n->>'modo_preco');
  IF v_modo NOT IN ('margem','markup') THEN RAISE EXCEPTION 'Escolha margem ou markup.'; END IF;
  IF v_modo = 'margem' AND ((v_n->>'margem_alvo_pct')::numeric + (v_n->>'icms_pct')::numeric + (v_n->>'pis_cofins_pct')::numeric
                            + (v_n->>'ibs_cbs_pct')::numeric + (v_n->>'comissao_pct')::numeric) >= 100 THEN
    RAISE EXCEPTION 'Margem + impostos + comissão chegam a 100%% ou mais: reduza algum percentual.';
  END IF;
  INSERT INTO ind_preco_config AS c (company_id, indireto_hora, modo_preco, margem_alvo_pct, markup_pct, ipi_pct, icms_pct, pis_cofins_pct, ibs_cbs_pct,
                                     comissao_pct, frete_valor, aliquotas_confirmadas, aliquotas_obs, atualizado_por, atualizado_em)
  VALUES (p_company_id, (v_n->>'indireto_hora')::numeric, v_modo, (v_n->>'margem_alvo_pct')::numeric, (v_n->>'markup_pct')::numeric,
          (v_n->>'ipi_pct')::numeric, (v_n->>'icms_pct')::numeric, (v_n->>'pis_cofins_pct')::numeric, (v_n->>'ibs_cbs_pct')::numeric,
          (v_n->>'comissao_pct')::numeric, (v_n->>'frete_valor')::numeric,
          COALESCE((p_dados->>'aliquotas_confirmadas')::boolean, (v_n->>'aliquotas_confirmadas')::boolean, false),
          CASE WHEN p_dados ? 'aliquotas_obs' THEN NULLIF(btrim(COALESCE(p_dados->>'aliquotas_obs', '')), '') ELSE v_n->>'aliquotas_obs' END,
          auth.uid(), now())
  ON CONFLICT (company_id) DO UPDATE SET indireto_hora = EXCLUDED.indireto_hora, modo_preco = EXCLUDED.modo_preco,
    margem_alvo_pct = EXCLUDED.margem_alvo_pct, markup_pct = EXCLUDED.markup_pct, ipi_pct = EXCLUDED.ipi_pct, icms_pct = EXCLUDED.icms_pct,
    pis_cofins_pct = EXCLUDED.pis_cofins_pct, ibs_cbs_pct = EXCLUDED.ibs_cbs_pct, comissao_pct = EXCLUDED.comissao_pct,
    frete_valor = EXCLUDED.frete_valor, aliquotas_confirmadas = EXCLUDED.aliquotas_confirmadas, aliquotas_obs = EXCLUDED.aliquotas_obs,
    atualizado_por = EXCLUDED.atualizado_por, atualizado_em = EXCLUDED.atualizado_em;
  RETURN public.fn__mm_preco_cfg(p_company_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_preco_config_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_preco_config_salvar(uuid, jsonb) TO authenticated, service_role;

-- ============================================================================================================
-- 3) Menu (Custo e preço), system_screens e "?" (RD-95)
-- ============================================================================================================
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups, descricao) VALUES
  ('metalmecanica_custo', 'Custo e preço', '/dashboard/industrial/metalmecanica/custo', 'industrial', 'metalmecanica', 'Calculator', 303, true, true,
   ARRAY['metalmecanica']::text[], ARRAY[]::text[], 'Custo por conjunto (materiais, mão de obra, terceiros, indiretos), preço sugerido e margem, opcionais com preço próprio.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.plan_modules (id, plan_id, module_id)
SELECT gen_random_uuid(), pm.plan_id, 'metalmecanica_custo' FROM (SELECT DISTINCT plan_id FROM public.plan_modules WHERE module_id = 'producao_montar_produto') pm
 WHERE NOT EXISTS (SELECT 1 FROM public.plan_modules x WHERE x.plan_id = pm.plan_id AND x.module_id = 'metalmecanica_custo');

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('mm_custo_preco', '/dashboard/industrial/metalmecanica/custo', 'industria', 'Metal-mecânica · Custo e preço',
   'Tela 213: custo do modelo por conjunto (materiais pelo custo médio do estoque, mão de obra pelo custo/hora da folha por cargo, terceiros, utilidades a cadastrar, indiretos por hora de mão de obra), preço sugerido por margem alvo ou markup com impostos, comissão e frete editáveis (a confirmar com o contador), margem R$ e %, opcionais com preço próprio, praticado × sugerido, top 10 materiais, horas por setor, aviso de custo que subiu desde a última revisão e exportação em Excel e PDF.',
   'metalmecanica', 'pronto', 'alta', ARRAY['fn_mm_modelos','fn_mm_custo_preco','fn_mm_preco_config_salvar']::text[], true, NULL)
ON CONFLICT (id) DO UPDATE SET rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional,
  modulo = EXCLUDED.modulo, estado_real = EXCLUDED.estado_real, rpcs_chamadas = EXCLUDED.rpcs_chamadas, atualizado_em = now();

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Metal-mecânica · Custo e preço', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/industrial/metalmecanica/custo', 'industria', 'publicado'
FROM (VALUES
  ('mm.custo.tela', 'Custo e preço', 'Escolha o modelo e os opcionais: a tela mostra o custo de cada conjunto, o preço sugerido e a margem.', 'Saber quanto custa e por quanto vender cada reboque.', 'RB-3E com suspensão pneumática', 'Olhar o preço sem conferir os avisos de "estimado".', 1),
  ('mm.custo.modelo', 'Modelo', 'O modelo que vai custear.', 'Cada modelo tem a sua ficha e o seu custo.', 'RB-2E · Reboque boiadeiro 2 eixos', 'Escolher o modelo errado.', 2),
  ('mm.custo.opcionais', 'Opcionais escolhidos', 'Marque os opcionais do pedido: o custo e o preço deles somam no total.', 'Simular o reboque como o cliente pediu.', 'Piso de borracha + caixa de ferramentas', 'Esquecer de marcar o opcional vendido.', 3),
  ('mm.custo.competencia', 'Competência da folha', 'O mês da folha usado no custo/hora dos cargos.', 'Recalcular com a folha de outro mês.', '11/2026', 'Usar um mês sem folha fechada.', 4),
  ('mm.custo.custo_total', 'Custo total', 'Materiais + mão de obra + terceiros + utilidades + indiretos (com os opcionais marcados).', 'Base do preço sugerido.', 'R$ 112.430,00', 'Comparar com preço sem os opcionais.', 5),
  ('mm.custo.preco_sugerido', 'Preço sugerido', 'Preço que cobre custo, frete, impostos, comissão e a margem alvo (ou o markup).', 'Referência para o comercial.', 'R$ 164.900,00', 'Achar que já inclui o IPI (o IPI é por fora).', 6),
  ('mm.custo.preco_ipi', 'Preço com IPI', 'Preço sugerido mais o IPI, que é cobrado por fora.', 'Valor da nota com IPI.', 'R$ 164.900,00 + IPI 0%', 'Somar o IPI duas vezes.', 7),
  ('mm.custo.margem', 'Margem', 'O que sobra depois de custo, frete, impostos e comissão, em reais e em % do preço.', 'Saber se o preço dá lucro.', 'R$ 29.682,00 · 18%', 'Confundir margem com markup.', 8),
  ('mm.custo.praticado', 'Praticado × sugerido', 'Compara o preço que a empresa cobra hoje (cadastro do modelo) com o sugerido.', 'Ver se o preço atual cobre a margem alvo.', 'Praticado R$ 165.000 · margem 18,1%', 'Esquecer de atualizar o preço praticado.', 9),
  ('mm.custo.conjuntos', 'Custo por conjunto', 'O custo de cada parte do reboque, com materiais, mão de obra, terceiros e indiretos.', 'Achar onde o custo pesa mais.', 'Chassi R$ 38.200', 'Olhar só o total.', 10),
  ('mm.custo.materiais', 'Materiais', 'Quantidade × (1 + perda) × custo médio do estoque.', 'Custo do aço, eixos, pneus e demais itens.', '270 kg × 1,05 × R$ 8,90', 'Ignorar o "estimado" (sem custo médio).', 11),
  ('mm.custo.mo', 'Mão de obra', 'Horas dos passos × custo/hora do cargo, vindo da folha (média de 3 pessoas ou mais).', 'Custo do trabalho na fábrica.', '16 h × R$ 27,49', 'Passo sem cargo fica sem custo.', 12),
  ('mm.custo.terceiros', 'Terceiros', 'Serviços feitos fora (jateamento, galvanização).', 'Entram direto no custo.', 'Jateamento R$ 3.500', 'Lançar como material.', 13),
  ('mm.custo.utilidades', 'Utilidades', 'Energia e gás por hora de máquina. Ainda a cadastrar: aparece como zero e marcado.', 'Lembrar que o custo ainda não tem utilidades.', 'a cadastrar', 'Achar que o zero é o valor real.', 14),
  ('mm.custo.indiretos', 'Indiretos', 'Horas de mão de obra × o valor por hora de indiretos da empresa.', 'Rateia aluguel, supervisão e manutenção pelo trabalho.', '157 h × R$ 38', 'Deixar zero e achar que o custo está completo.', 15),
  ('mm.custo.horas', 'Horas de mão de obra', 'Soma de tempo × pessoas dos passos. Passo sem tempo fica "a medir".', 'Base da mão de obra e dos indiretos.', '157 h', 'Não medir os passos novos.', 16),
  ('mm.custo.aco', 'Aço (kg)', 'Soma dos itens em kg, já com a perda.', 'Conferir o peso de aço do reboque.', '2.253 kg', 'Itens em barra (UN) não entram nesta soma.', 17),
  ('mm.custo.top_materiais', '10 materiais mais caros', 'Os itens que mais pesam no custo.', 'Onde negociar compra primeiro.', 'Eixo 10 t · R$ 9.800', 'Negociar item barato.', 18),
  ('mm.custo.horas_setor', 'Horas por setor', 'Horas e custo de mão de obra por setor.', 'Ver onde a fábrica gasta mais tempo.', 'Solda/Chassi 62 h', 'Passo sem setor fica em "Sem setor".', 19),
  ('mm.custo.subiu', 'Custo que subiu', 'Itens cujo custo médio subiu desde a última revisão publicada da ficha.', 'Revisar o preço antes de vender.', 'Chapa 3 mm +6,4%', 'Vender com o preço antigo.', 20),
  ('mm.custo.estimado', 'Estimado', 'Custo de material sem custo médio (usa o último custo) ou mão de obra sem folha (usa o custo/hora informado no passo).', 'Mostrar o que ainda não é custo real.', 'Caixa de ferramentas (estimado)', 'Fechar preço com muitos estimados.', 21),
  ('mm.custo.opcional_preco', 'Preço do opcional', 'Custo e preço próprios de cada opcional (troca desconta o item que sai).', 'Vender o opcional separado com margem.', 'Suspensão pneumática R$ 14.800', 'Somar o item trocado duas vezes.', 22),
  ('mm.custo.config', 'Formação de preço', 'Os percentuais e valores que a empresa usa para formar o preço. Valem para todos os modelos.', 'Ajustar a política de preço sem mexer na ficha.', 'Margem 18% · ICMS 12%', 'Mudar a margem de um pedido aqui.', 23),
  ('mm.custo.modo', 'Margem ou markup', 'Margem: % do preço de venda que sobra. Markup: % somado ao custo.', 'Escolher como a empresa forma preço.', 'Margem 18%', 'Usar o mesmo número nos dois modos.', 24),
  ('mm.custo.margem_alvo', 'Margem alvo %', 'Quanto do preço de venda deve sobrar depois de custos, impostos e comissão.', 'Preço = (custo + frete) ÷ (1 − margem − impostos − comissão).', '18', 'Margem + impostos + comissão de 100% ou mais.', 25),
  ('mm.custo.markup', 'Markup %', 'Percentual somado ao custo (+ frete) para chegar ao preço.', 'Alternativa à margem.', '35', 'Achar que markup 35% é margem 35%.', 26),
  ('mm.custo.indireto_hora', 'Indiretos por hora (R$)', 'Valor dos custos indiretos por hora de mão de obra.', 'Indiretos = horas × este valor.', '38,00', 'Informar o total do mês.', 27),
  ('mm.custo.ipi', 'IPI %', 'Alíquota de IPI do implemento (por fora do preço). A confirmar com o contador.', 'Preço com IPI.', '0', 'Usar a alíquota de outro produto.', 28),
  ('mm.custo.icms', 'ICMS %', 'Alíquota efetiva de ICMS na venda. A confirmar com o contador.', 'Desconta do preço para achar a margem.', '12', 'Usar a alíquota cheia quando há redução.', 29),
  ('mm.custo.pis_cofins', 'PIS/COFINS %', 'Alíquota somada de PIS e COFINS do regime da empresa. A confirmar com o contador.', 'Desconta do preço.', '3,65', 'Usar o regime errado.', 30),
  ('mm.custo.ibs_cbs', 'IBS/CBS %', 'Alíquota de IBS e CBS da reforma tributária no período. A confirmar com o contador.', 'Desconta do preço quando passar a valer.', '0', 'Aplicar a alíquota cheia antes da hora.', 31),
  ('mm.custo.comissao', 'Comissão %', 'Comissão de venda sobre o preço.', 'Desconta do preço.', '3', 'Esquecer a comissão do representante.', 32),
  ('mm.custo.frete', 'Frete (R$)', 'Frete por reboque pago pela empresa.', 'Soma ao custo para formar o preço.', '0', 'Informar frete por km.', 33),
  ('mm.custo.confirmadas', 'Alíquotas confirmadas', 'Marque só depois que o contador confirmar as alíquotas.', 'Tira o aviso "a confirmar com o contador".', 'Confirmado em 05/12', 'Marcar sem falar com o contador.', 34),
  ('mm.custo.obs', 'Observação das alíquotas', 'Quem confirmou e a base usada.', 'Rastreabilidade da política fiscal do preço.', 'Contador X, 05/12, regime presumido', 'Deixar vazio.', 35),
  ('mm.custo.salvar_config', 'Salvar formação de preço', 'Grava os percentuais da empresa (fica quem alterou e quando).', 'Todos os modelos passam a usar os novos valores.', 'Salvar', 'Salvar sem revisar a soma dos percentuais.', 36),
  ('mm.custo.exportar_excel', 'Exportar Excel', 'Baixa a planilha com conjuntos, materiais, passos, opcionais e preço.', 'Conferir ou enviar o custo.', 'RB-3E-custo.xlsx', 'Editar a planilha achando que volta para o sistema.', 37),
  ('mm.custo.exportar_pdf', 'Imprimir / PDF', 'Abre a impressão da tela (escolha "Salvar como PDF").', 'Levar o custo para reunião ou cliente.', 'RB-3E-custo.pdf', 'Imprimir com opcionais que não foram vendidos.', 38),
  ('mm.custo.abrir_ficha', 'Abrir ficha', 'Vai para a ficha do modelo para corrigir quantidades, passos ou terceiros.', 'Corrigir a origem do custo.', 'Abrir ficha RB-3E', 'Corrigir o custo direto no estoque sem revisar a ficha.', 39)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
