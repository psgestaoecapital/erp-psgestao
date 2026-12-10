-- Hub · Precificação: custo fixo por m² que funciona e sem preço absurdo em item por metro
-- (auditoria do Eng. Chefe, 02/12). Genérico para qualquer empresa do Hub.
-- =============================================================================
-- 1 (P0) Item vendido por metro NÃO recebe mais a mão de obra de m² (fallback de
--        produtividade só vale p/ serviço medido em m²); nas outras unidades, sem MO
--        no BOM, a MO é 0 e o motor devolve fonte 'sem_mo_bom' (a tela avisa).
--        O "Custo" do catálogo passa a incluir a MO usada no preço (BDI deixa de explodir).
-- 2 (P0) Custo fixo por m² "em uso" calculado num único lugar (helper) e devolvido pelo
--        motor e pela config, com a conta (R$/m² digitado OU (mensal+financeiras) ÷ meta).
-- 3      Despesas financeiras mensais (juros) entram no custo fixo mensal, na mesma divisão.
--        Coluna aditiva em erp_precificacao_config.
-- Tudo aditivo e idempotente. Não altera nada que a empresa já preencheu.
-- =============================================================================

-- 3) coluna aditiva: despesas financeiras mensais (juros/empréstimos)
ALTER TABLE public.erp_precificacao_config
  ADD COLUMN IF NOT EXISTS despesas_financeiras_mensais numeric;
COMMENT ON COLUMN public.erp_precificacao_config.despesas_financeiras_mensais
  IS 'Juros/encargos de empréstimos do mês. Entra junto com o custo fixo mensal na divisão pela meta de m².';

-- -----------------------------------------------------------------------------
-- Helper PURO: custo fixo por m² em uso (fonte única da verdade do motor e da tela).
--   origem='rateio'  -> (mensal + financeiras) ÷ (realizado|meta)
--   manual + R$/m²    -> o R$/m² digitado
--   manual sem R$/m²  -> (mensal + financeiras) ÷ meta
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_precificacao_custo_fixo_calc(
  p_custo_fixo_m2 numeric, p_custo_fixo_mensal numeric, p_despesas_financeiras numeric,
  p_meta_producao_m2 numeric, p_realizado_producao_m2 numeric,
  p_base_custo_fixo text, p_custo_fixo_origem text)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  WITH v AS (
    SELECT COALESCE(p_custo_fixo_mensal,0) + COALESCE(p_despesas_financeiras,0) AS num,
           COALESCE(NULLIF(p_custo_fixo_origem,''),'manual') AS origem,
           CASE WHEN p_base_custo_fixo='realizado' THEN NULLIF(p_realizado_producao_m2,0)
                ELSE NULLIF(p_meta_producao_m2,0) END AS div_rateio,
           NULLIF(p_meta_producao_m2,0) AS div_meta
  )
  SELECT CASE
    WHEN v.origem='rateio' THEN jsonb_build_object(
       'metodo','mensal_div_producao', 'origem','rateio', 'base', COALESCE(p_base_custo_fixo,'meta'),
       'mensal', COALESCE(p_custo_fixo_mensal,0), 'despesas_financeiras', COALESCE(p_despesas_financeiras,0),
       'numerador', v.num, 'divisor', v.div_rateio,
       'valor', round(CASE WHEN v.div_rateio IS NULL THEN 0 ELSE v.num/v.div_rateio END, 4))
    WHEN p_custo_fixo_m2 IS NOT NULL THEN jsonb_build_object(
       'metodo','m2_digitado', 'origem','manual',
       'numerador', NULL, 'divisor', NULL, 'valor', round(p_custo_fixo_m2,4))
    ELSE jsonb_build_object(
       'metodo','mensal_div_meta', 'origem','manual', 'base','meta',
       'mensal', COALESCE(p_custo_fixo_mensal,0), 'despesas_financeiras', COALESCE(p_despesas_financeiras,0),
       'numerador', v.num, 'divisor', v.div_meta,
       'valor', round(CASE WHEN v.div_meta IS NULL THEN 0 ELSE v.num/v.div_meta END, 4))
  END
  FROM v;
$function$;
REVOKE ALL ON FUNCTION public.fn_precificacao_custo_fixo_calc(numeric,numeric,numeric,numeric,numeric,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_precificacao_custo_fixo_calc(numeric,numeric,numeric,numeric,numeric,text,text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 1) MÃO DE OBRA: fallback de produtividade por m² só vale p/ serviço medido em m².
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_precificar_montagem_mao_obra(p_servico_id uuid, p_company_id uuid, p_business_line_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cfg RECORD; v_custo_mo numeric := 0; v_horas numeric := 0;
  v_imposto numeric; v_mo_ci numeric; v_margem numeric; v_venda numeric;
  v_fonte text; v_itens jsonb; v_unidade text;
BEGIN
  IF p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  SELECT * INTO v_cfg FROM erp_precificacao_config
   WHERE company_id = p_company_id AND ativo
     AND (business_line_id = p_business_line_id OR business_line_id IS NULL)
   ORDER BY (business_line_id = p_business_line_id) DESC NULLS LAST, vigencia_inicio DESC LIMIT 1;
  IF v_cfg.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_config_precificacao'); END IF;

  SELECT lower(btrim(unidade)) INTO v_unidade FROM projetos_servicos WHERE id = p_servico_id;

  -- FONTE 1 (verdade): BOM de mão de obra POR PRODUTO = Σ (horas × custo_hora vivo da função)
  SELECT
    COALESCE(SUM(b.quantidade * COALESCE(mo.custo_hora, b.custo_unitario, 0)), 0),
    COALESCE(SUM(b.quantidade), 0),
    jsonb_agg(jsonb_build_object('funcao', mo.funcao, 'horas_m2', b.quantidade,
       'custo_hora', COALESCE(mo.custo_hora, b.custo_unitario),
       'custo', round(b.quantidade * COALESCE(mo.custo_hora, b.custo_unitario,0),2)) ORDER BY b.ordem)
  INTO v_custo_mo, v_horas, v_itens
  FROM projetos_servicos_bom b
  LEFT JOIN projetos_mao_obra mo ON mo.id = b.mao_obra_id
  WHERE b.servico_id = p_servico_id AND b.tipo = 'mao_obra';

  IF v_custo_mo > 0 THEN
    v_fonte := 'bom_por_produto';
  ELSIF v_unidade IN ('m2','m²') THEN
    -- fallback de produtividade (tempo_m2_min) só vale para serviço medido em m²
    v_horas    := COALESCE(v_cfg.tempo_m2_min,0)/60.0;
    v_custo_mo := v_horas * COALESCE(v_cfg.custo_folha_hora,0);
    v_fonte    := 'fallback_config';
    v_itens    := '[]'::jsonb;
  ELSE
    -- outras unidades (m, ml, m³, un…) sem MO no BOM: NÃO aplica o fallback de m²
    v_horas := 0; v_custo_mo := 0; v_fonte := 'sem_mo_bom'; v_itens := '[]'::jsonb;
  END IF;

  v_imposto := v_custo_mo * COALESCE(v_cfg.imposto_mo_pct,0)/100.0;
  v_mo_ci   := v_custo_mo + v_imposto;
  v_margem  := v_mo_ci * COALESCE(v_cfg.margem_mo_pct,0)/100.0;
  v_venda   := v_mo_ci + v_margem;

  RETURN jsonb_build_object('ok', true, 'fonte', v_fonte, 'horas_m2', round(v_horas,4),
    'custo_mo', round(v_custo_mo,2), 'imposto_mo', round(v_imposto,2), 'mo_com_imposto', round(v_mo_ci,2),
    'margem_mo', round(v_margem,2), 'venda_mo', round(v_venda,2), 'itens', v_itens);
END $function$;
REVOKE ALL ON FUNCTION public.fn_precificar_montagem_mao_obra(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_precificar_montagem_mao_obra(uuid,uuid,uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- MOTOR: usa o helper de custo fixo (com despesas financeiras) e devolve o "em uso".
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_precificar_montagem(p_servico_id uuid, p_company_id uuid, p_business_line_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cfg RECORD; v_mat jsonb; v_mo jsonb;
  v_subtotal numeric; v_comissao numeric; v_cf numeric; v_cf_json jsonb;
  v_total numeric; v_custo_total numeric; v_margem numeric;
BEGIN
  IF p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  v_mat := fn_precificar_montagem_material(p_servico_id, p_company_id, p_business_line_id);
  v_mo  := fn_precificar_montagem_mao_obra(p_servico_id, p_company_id, p_business_line_id);
  IF (v_mat->>'ok')::bool IS NOT TRUE THEN RETURN v_mat; END IF;

  SELECT * INTO v_cfg FROM erp_precificacao_config
   WHERE company_id=p_company_id AND ativo
     AND (business_line_id=p_business_line_id OR business_line_id IS NULL)
   ORDER BY (business_line_id=p_business_line_id) DESC NULLS LAST, vigencia_inicio DESC LIMIT 1;

  v_subtotal := COALESCE((v_mat->>'venda_material')::numeric,0) + COALESCE((v_mo->>'venda_mo')::numeric,0);
  v_comissao := v_subtotal * COALESCE(v_cfg.comissao_pct,0)/100.0;

  -- CUSTO FIXO por m²: R$/m² digitado OU (mensal + despesas financeiras) ÷ produção (meta/realizado)
  v_cf_json := fn_precificacao_custo_fixo_calc(v_cfg.custo_fixo_m2, v_cfg.custo_fixo_mensal,
                 v_cfg.despesas_financeiras_mensais, v_cfg.meta_producao_m2, v_cfg.realizado_producao_m2,
                 v_cfg.base_custo_fixo, v_cfg.custo_fixo_origem);
  v_cf := COALESCE((v_cf_json->>'valor')::numeric, 0);

  v_total := v_subtotal + v_comissao + v_cf;
  v_custo_total := COALESCE((v_mat->>'custo_capado')::numeric,0) + COALESCE((v_mat->>'impostos_saida')::numeric,0)
                 + COALESCE((v_mo->>'mo_com_imposto')::numeric,0) + v_comissao + v_cf;
  v_margem := v_total - v_custo_total;

  RETURN jsonb_build_object('ok', true, 'material', v_mat, 'mao_obra', v_mo,
    'venda_material', round(COALESCE((v_mat->>'venda_material')::numeric,0),2),
    'venda_mo', round(COALESCE((v_mo->>'venda_mo')::numeric,0),2),
    'subtotal_m2', round(v_subtotal,2), 'comissao', round(v_comissao,2),
    'custo_fixo_m2', round(v_cf,2), 'custo_fixo_origem', COALESCE(v_cfg.custo_fixo_origem,'manual'),
    'custo_fixo_em_uso', v_cf_json,
    'total_m2', round(v_total,2), 'margem_rs', round(v_margem,2),
    'margem_pct', CASE WHEN v_total>0 THEN round(v_margem/v_total*100,2) ELSE 0 END);
END $function$;
REVOKE ALL ON FUNCTION public.fn_precificar_montagem(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_precificar_montagem(uuid,uuid,uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- COMPOSIÇÃO (detalhe / catálogo): o "Custo" inclui a MO que o motor aplicou,
--   para o BDI deixar de sair absurdo. Devolve mo_fonte p/ a tela avisar "sem MO no BOM".
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_servico_composicao_detalhe(p_company_id uuid, p_servico_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_srv RECORD; v_cfg RECORD; v_regime text; v_has_cfg boolean;
  v_itens jsonb := '[]'::jsonb;
  v_cm numeric := 0; v_cmo numeric := 0; v_ceq numeric := 0; v_cepi numeric := 0; v_cfer numeric := 0; v_ct numeric := 0;
  v_eng jsonb; v_venda numeric; v_bdi numeric;
  v_mo_eng numeric; v_mo_fonte text; v_cmo_efetivo numeric;
BEGIN
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  SELECT s.* INTO v_srv FROM projetos_servicos s
   WHERE s.id = p_servico_id AND (s.company_id = p_company_id OR s.is_publico);
  IF v_srv.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'servico_nao_encontrado'); END IF;

  SELECT regime_tributario INTO v_regime FROM companies WHERE id = p_company_id;

  SELECT * INTO v_cfg FROM erp_precificacao_config
   WHERE company_id = p_company_id AND ativo
     AND (business_line_id = v_srv.business_line_id OR business_line_id IS NULL)
   ORDER BY (business_line_id = v_srv.business_line_id) DESC NULLS LAST, vigencia_inicio DESC LIMIT 1;
  v_has_cfg := v_cfg.id IS NOT NULL;

  WITH linhas AS (
    SELECT b.ordem,
      CASE WHEN b.tipo = 'equipamento' OR upper(COALESCE(i.category,'')) LIKE '%EQUIP%' THEN 'equipamento'
           WHEN b.tipo = 'epi' THEN 'epi' WHEN b.tipo = 'ferramenta' THEN 'ferramentas' ELSE 'material' END AS bucket,
      i.erp_code AS codigo, i.name AS descricao, COALESCE(b.unidade, i.unit) AS unidade,
      COALESCE(b.perda_pct,0)::numeric AS perda_pct,
      round(b.quantidade * (1 + COALESCE(b.perda_pct,0)/100.0), 6) AS coeficiente,
      COALESCE(i.current_cost,0)::numeric AS custo_unitario,
      round(b.quantidade * (1 + COALESCE(b.perda_pct,0)/100.0) * COALESCE(i.current_cost,0), 4) AS custo_no_servico
    FROM projetos_servicos_bom b JOIN m16_insumos i ON i.id = b.insumo_id
    WHERE b.servico_id = p_servico_id AND b.insumo_id IS NOT NULL
    UNION ALL
    SELECT b.ordem,
      CASE WHEN b.tipo = 'equipamento' THEN 'equipamento' WHEN b.tipo = 'epi' THEN 'epi'
           WHEN b.tipo = 'ferramenta' THEN 'ferramentas' ELSE 'material' END,
      p.codigo, p.nome, COALESCE(b.unidade, p.unidade),
      COALESCE(b.perda_pct,0)::numeric,
      round(b.quantidade * (1 + COALESCE(b.perda_pct,0)/100.0), 6),
      COALESCE(NULLIF(p.preco_custo_medio,0), p.preco_custo, 0)::numeric,
      round(b.quantidade * (1 + COALESCE(b.perda_pct,0)/100.0) * COALESCE(NULLIF(p.preco_custo_medio,0), p.preco_custo, 0), 4)
    FROM projetos_servicos_bom b JOIN erp_produtos p ON p.id = b.produto_id
    WHERE b.servico_id = p_servico_id AND b.produto_id IS NOT NULL
    UNION ALL
    SELECT b.ordem,
      CASE WHEN b.tipo = 'equipamento' THEN 'equipamento' WHEN b.tipo = 'epi' THEN 'epi'
           WHEN b.tipo = 'ferramenta' THEN 'ferramentas' WHEN b.tipo = 'mao_obra' THEN 'mao_obra' ELSE 'material' END,
      NULL::text, b.item_nome_manual, b.unidade,
      COALESCE(b.perda_pct,0)::numeric,
      round(b.quantidade * (CASE WHEN b.tipo = 'mao_obra' THEN 1 ELSE 1 + COALESCE(b.perda_pct,0)/100.0 END), 6),
      COALESCE(b.custo_unitario_manual,0)::numeric,
      round(b.quantidade * (CASE WHEN b.tipo = 'mao_obra' THEN 1 ELSE 1 + COALESCE(b.perda_pct,0)/100.0 END) * COALESCE(b.custo_unitario_manual,0), 4)
    FROM projetos_servicos_bom b
    WHERE b.servico_id = p_servico_id AND b.insumo_id IS NULL AND b.produto_id IS NULL AND b.mao_obra_id IS NULL AND b.item_nome_manual IS NOT NULL
    UNION ALL
    SELECT b.ordem, 'mao_obra',
      mo.codigo, COALESCE(mo.funcao, mo.descricao), COALESCE(b.unidade,'h'),
      0::numeric, round(b.quantidade, 6),
      COALESCE(mo.custo_hora, b.custo_unitario, 0)::numeric,
      round(b.quantidade * COALESCE(mo.custo_hora, b.custo_unitario, 0), 4)
    FROM projetos_servicos_bom b LEFT JOIN projetos_mao_obra mo ON mo.id = b.mao_obra_id
    WHERE b.servico_id = p_servico_id AND b.mao_obra_id IS NOT NULL
  ),
  calc AS (
    SELECT l.*,
      CASE WHEN NOT v_has_cfg THEN NULL
           WHEN bucket = 'mao_obra' THEN custo_no_servico
           ELSE round(custo_no_servico * (1 - COALESCE(v_cfg.creditos_pct,0)/100.0), 4) END AS custo_capado,
      CASE WHEN NOT v_has_cfg THEN NULL
           WHEN bucket = 'mao_obra' THEN round(custo_no_servico * COALESCE(v_cfg.imposto_mo_pct,0)/100.0, 4)
           ELSE round(custo_no_servico * (1 - COALESCE(v_cfg.creditos_pct,0)/100.0)
                      * (COALESCE(v_cfg.icms_pct,0) + COALESCE(v_cfg.pis_cofins_pct,0))/100.0, 4) END AS impostos
    FROM linhas l
  ),
  calc2 AS (
    SELECT c.*,
      CASE WHEN NOT v_has_cfg THEN NULL
           WHEN bucket = 'mao_obra' THEN round((custo_capado + impostos) * COALESCE(v_cfg.margem_mo_pct,0)/100.0, 4)
           ELSE round((custo_capado + impostos) * COALESCE(v_cfg.margem_material_pct,0)/100.0, 4) END AS margem
    FROM calc c
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'tipo', bucket, 'codigo', codigo, 'descricao', descricao, 'unidade', unidade,
      'coeficiente', coeficiente, 'perda_pct', perda_pct, 'custo_unitario', custo_unitario,
      'custo_no_servico', round(custo_no_servico,2),
      'custo_capado', round(custo_capado,2), 'impostos', round(impostos,2),
      'margem', round(margem,2),
      'preco_final', CASE WHEN v_has_cfg THEN round(custo_capado + impostos + margem, 2) ELSE NULL END
    ) ORDER BY (bucket='mao_obra'), ordem), '[]'::jsonb),
    COALESCE(SUM(custo_no_servico) FILTER (WHERE bucket='material'), 0),
    COALESCE(SUM(custo_no_servico) FILTER (WHERE bucket='mao_obra'), 0),
    COALESCE(SUM(custo_no_servico) FILTER (WHERE bucket='equipamento'), 0),
    COALESCE(SUM(custo_no_servico) FILTER (WHERE bucket='epi'), 0),
    COALESCE(SUM(custo_no_servico) FILTER (WHERE bucket='ferramentas'), 0)
  INTO v_itens, v_cm, v_cmo, v_ceq, v_cepi, v_cfer
  FROM calc2;

  -- motor (preço) — chamado antes do custo total p/ trazer a MO efetiva usada no preço
  IF v_has_cfg THEN
    v_eng := fn_precificar_montagem(p_servico_id, p_company_id, v_srv.business_line_id);
    IF COALESCE((v_eng->>'ok')::boolean, false) THEN
      v_mo_eng   := COALESCE((v_eng->'mao_obra'->>'custo_mo')::numeric, 0);
      v_mo_fonte := v_eng->'mao_obra'->>'fonte';
    END IF;
  END IF;

  -- "Custo" do catálogo inclui a MO do preço: BOM quando existe, senão a MO que o motor aplicou.
  v_cmo_efetivo := CASE WHEN v_cmo > 0 THEN v_cmo ELSE COALESCE(v_mo_eng, 0) END;
  v_ct := round(v_cm + v_cmo_efetivo + v_ceq + v_cepi + v_cfer, 2);

  IF v_has_cfg AND COALESCE((v_eng->>'ok')::boolean, false) THEN
    v_venda := (v_eng->>'total_m2')::numeric;
    v_bdi := CASE WHEN v_ct > 0 AND v_venda IS NOT NULL THEN round((v_venda / v_ct - 1) * 100, 2) ELSE NULL END;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'servico', jsonb_build_object('id', v_srv.id, 'codigo', v_srv.codigo, 'nome', v_srv.nome,
       'unidade', v_srv.unidade, 'categoria', v_srv.categoria, 'business_line_id', v_srv.business_line_id),
    'regime_tributario', v_regime,
    'sem_config', NOT v_has_cfg,
    'config', CASE WHEN v_has_cfg THEN jsonb_build_object(
       'creditos_pct', v_cfg.creditos_pct, 'icms_pct', v_cfg.icms_pct, 'pis_cofins_pct', v_cfg.pis_cofins_pct,
       'margem_material_pct', v_cfg.margem_material_pct, 'imposto_mo_pct', v_cfg.imposto_mo_pct,
       'margem_mo_pct', v_cfg.margem_mo_pct, 'comissao_pct', v_cfg.comissao_pct) ELSE NULL END,
    'itens', v_itens,
    'header', jsonb_build_object(
       'custo_material', round(v_cm,2), 'custo_mao_obra', round(v_cmo_efetivo,2), 'custo_equipamento', round(v_ceq,2),
       'custo_epi', round(v_cepi,2), 'custo_ferramentas', round(v_cfer,2),
       'custo_mao_obra_bom', round(v_cmo,2), 'mo_fonte', v_mo_fonte,
       'custo_total', v_ct,
       'venda_material', v_eng->'venda_material', 'venda_mo', v_eng->'venda_mo',
       'comissao', v_eng->'comissao', 'custo_fixo_unidade', v_eng->'custo_fixo_m2',
       'custo_fixo_em_uso', v_eng->'custo_fixo_em_uso',
       'preco_venda', v_venda, 'margem_rs', v_eng->'margem_rs', 'margem_pct', v_eng->'margem_pct',
       'bdi_pct', v_bdi)
  );
END $function$;
REVOKE ALL ON FUNCTION public.fn_servico_composicao_detalhe(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_servico_composicao_detalhe(uuid,uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- CATÁLOGO (lista): devolve se a empresa está com custo fixo zerado (alerta na tela).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_projetos_catalogo_precos(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s record; d jsonb; h jsonb; v_bdi_emp numeric; v_out jsonb := '[]'::jsonb;
  v_custo numeric; v_preco numeric; v_bdi numeric; v_fonte text;
  v_tem_precif boolean := false; v_cf_max numeric := 0;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT bdi_total_pct INTO v_bdi_emp FROM public.projetos_modulo_config WHERE company_id = p_company_id;

  -- custo fixo por m² em uso (máximo entre as configs ativas) p/ o alerta "sem custo fixo"
  SELECT count(*) > 0,
         COALESCE(max((public.fn_precificacao_custo_fixo_calc(cfg.custo_fixo_m2, cfg.custo_fixo_mensal,
            cfg.despesas_financeiras_mensais, cfg.meta_producao_m2, cfg.realizado_producao_m2,
            cfg.base_custo_fixo, cfg.custo_fixo_origem)->>'valor')::numeric), 0)
  INTO v_tem_precif, v_cf_max
  FROM public.erp_precificacao_config cfg
  WHERE cfg.company_id = p_company_id AND cfg.ativo;

  FOR s IN
    SELECT sv.id, sv.custo_unitario_total,
           (SELECT count(*) FROM public.projetos_servicos_bom b WHERE b.servico_id = sv.id AND b.tipo IN ('insumo','equipamento')) AS n_ins,
           (SELECT count(*) FROM public.projetos_servicos_bom b JOIN public.m16_insumos i ON i.id = b.insumo_id
             WHERE b.servico_id = sv.id AND b.tipo IN ('insumo','equipamento') AND i.produto_id IS NOT NULL) AS n_lig
      FROM public.projetos_servicos sv
     WHERE sv.company_id = p_company_id AND NOT sv.is_publico AND sv.ativo AND sv.deleted_at IS NULL
     ORDER BY sv.codigo LIMIT 300
  LOOP
    d := public.fn_servico_composicao_detalhe(p_company_id, s.id);
    h := coalesce(d->'header', '{}'::jsonb);
    v_custo := CASE WHEN coalesce((h->>'custo_total')::numeric, 0) > 0 THEN (h->>'custo_total')::numeric ELSE s.custo_unitario_total END;
    IF (h->>'preco_venda') IS NOT NULL AND coalesce((d->>'sem_config')::boolean, false) = false THEN
      v_preco := (h->>'preco_venda')::numeric; v_bdi := (h->>'bdi_pct')::numeric; v_fonte := 'motor';
    ELSIF v_bdi_emp IS NOT NULL AND v_custo IS NOT NULL THEN
      v_preco := round(v_custo * (1 + v_bdi_emp / 100), 2); v_bdi := v_bdi_emp; v_fonte := 'bdi_empresa';
    ELSE
      v_preco := NULL; v_bdi := NULL; v_fonte := 'sem_bdi';
    END IF;
    v_out := v_out || jsonb_build_object('servico_id', s.id, 'custo', v_custo, 'preco_venda', v_preco,
                                         'bdi_pct', v_bdi, 'fonte', v_fonte, 'mo_fonte', h->>'mo_fonte',
                                         'insumos_total', s.n_ins, 'insumos_ligados_estoque', s.n_lig);
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'servicos', v_out,
    'tem_precificacao', v_tem_precif, 'custo_fixo_em_uso_max', round(v_cf_max,2),
    'sem_custo_fixo', (v_tem_precif AND COALESCE(v_cf_max,0) <= 0));
END
$function$;
REVOKE ALL ON FUNCTION public.fn_projetos_catalogo_precos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_projetos_catalogo_precos(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- CONFIG (obter): devolve o custo fixo por m² "em uso" por linha (o que o motor usa).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_precificacao_config_obter(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  IF p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  SELECT jsonb_build_object(
    'ok', true,
    'linhas', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', bl.id, 'nome', bl.name) ORDER BY bl.ln_number)
                        FROM business_lines bl WHERE bl.company_id = p_company_id AND bl.is_active), '[]'::jsonb),
    'config', COALESCE((SELECT jsonb_agg(
                          to_jsonb(p) || jsonb_build_object('custo_fixo_em_uso',
                            public.fn_precificacao_custo_fixo_calc(p.custo_fixo_m2, p.custo_fixo_mensal,
                              p.despesas_financeiras_mensais, p.meta_producao_m2, p.realizado_producao_m2,
                              p.base_custo_fixo, p.custo_fixo_origem))
                          ORDER BY p.business_line_id NULLS FIRST)
                        FROM erp_precificacao_config p WHERE p.company_id = p_company_id AND p.ativo), '[]'::jsonb)
  ) INTO v;
  RETURN v;
END $function$;
REVOKE ALL ON FUNCTION public.fn_precificacao_config_obter(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_precificacao_config_obter(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- CONFIG (salvar): grava despesas financeiras mensais (preserva o que não vier no payload).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_precificacao_config_salvar(p_company_id uuid, p_business_line_id uuid, p_premissas jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  IF p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  UPDATE public.erp_precificacao_config SET
    custo_folha_hora   = (p_premissas->>'custo_folha_hora')::numeric,
    tempo_m2_min       = (p_premissas->>'tempo_m2_min')::numeric,
    imposto_mo_pct     = (p_premissas->>'imposto_mo_pct')::numeric,
    margem_mo_pct      = (p_premissas->>'margem_mo_pct')::numeric,
    margem_material_pct= (p_premissas->>'margem_material_pct')::numeric,
    icms_pct           = (p_premissas->>'icms_pct')::numeric,
    pis_cofins_pct     = (p_premissas->>'pis_cofins_pct')::numeric,
    creditos_pct       = (p_premissas->>'creditos_pct')::numeric,
    comissao_pct       = (p_premissas->>'comissao_pct')::numeric,
    meta_producao_m2   = (p_premissas->>'meta_producao_m2')::numeric,
    base_custo_fixo    = COALESCE(p_premissas->>'base_custo_fixo','meta'),
    custo_fixo_m2         = CASE WHEN p_premissas ? 'custo_fixo_m2'         THEN (p_premissas->>'custo_fixo_m2')::numeric         ELSE custo_fixo_m2 END,
    custo_fixo_mensal     = CASE WHEN p_premissas ? 'custo_fixo_mensal'     THEN (p_premissas->>'custo_fixo_mensal')::numeric     ELSE custo_fixo_mensal END,
    despesas_financeiras_mensais = CASE WHEN p_premissas ? 'despesas_financeiras_mensais' THEN (p_premissas->>'despesas_financeiras_mensais')::numeric ELSE despesas_financeiras_mensais END,
    realizado_producao_m2 = CASE WHEN p_premissas ? 'realizado_producao_m2' THEN (p_premissas->>'realizado_producao_m2')::numeric ELSE realizado_producao_m2 END,
    custo_fixo_origem     = CASE WHEN p_premissas ? 'custo_fixo_origem'     THEN COALESCE(p_premissas->>'custo_fixo_origem','manual') ELSE custo_fixo_origem END,
    updated_at = now()
  WHERE company_id = p_company_id AND ativo
    AND (business_line_id IS NOT DISTINCT FROM p_business_line_id)
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    INSERT INTO public.erp_precificacao_config
      (company_id, business_line_id, custo_folha_hora, tempo_m2_min, imposto_mo_pct, margem_mo_pct,
       margem_material_pct, icms_pct, pis_cofins_pct, creditos_pct, comissao_pct, meta_producao_m2, base_custo_fixo,
       custo_fixo_m2, custo_fixo_mensal, despesas_financeiras_mensais, realizado_producao_m2, custo_fixo_origem, created_by)
    VALUES (p_company_id, p_business_line_id,
      (p_premissas->>'custo_folha_hora')::numeric, (p_premissas->>'tempo_m2_min')::numeric,
      (p_premissas->>'imposto_mo_pct')::numeric, (p_premissas->>'margem_mo_pct')::numeric,
      (p_premissas->>'margem_material_pct')::numeric, (p_premissas->>'icms_pct')::numeric,
      (p_premissas->>'pis_cofins_pct')::numeric, (p_premissas->>'creditos_pct')::numeric,
      (p_premissas->>'comissao_pct')::numeric, (p_premissas->>'meta_producao_m2')::numeric,
      COALESCE(p_premissas->>'base_custo_fixo','meta'),
      (p_premissas->>'custo_fixo_m2')::numeric, (p_premissas->>'custo_fixo_mensal')::numeric,
      (p_premissas->>'despesas_financeiras_mensais')::numeric,
      (p_premissas->>'realizado_producao_m2')::numeric, COALESCE(p_premissas->>'custo_fixo_origem','manual'), auth.uid())
    RETURNING id INTO v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_precificacao_config_salvar(uuid,uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_precificacao_config_salvar(uuid,uuid,jsonb) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- AJUDA (RD-95): texto novo do custo fixo mensal + campo novo de despesas financeiras.
-- -----------------------------------------------------------------------------
UPDATE public.erp_ajuda_campo SET
  rotulo = 'Custo fixo mensal (R$) — dividido pela meta de produção',
  o_que_preencher = 'Some as despesas fixas do mês (aluguel, salários do escritório, pró-labore, contador, veículos, seguros, juros...).',
  para_que_serve = 'O sistema divide pela meta de m² e soma em cada m² vendido.',
  erro_comum = 'Incluir aqui custos que já estão nos serviços (material, mão de obra direta).',
  status = 'publicado',
  atualizado_em = now()
WHERE chave = 'projetos.precificacao.custo_fixo_mensal';

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, status)
SELECT 'projetos.precificacao.despesas_financeiras_mensais', '/dashboard/projetos/configuracoes',
       'Premissas de precificação', 14, 'Despesas financeiras mensais (R$)',
       'Juros e encargos de empréstimos e financiamentos pagos no mês.',
       'Entra junto com o custo fixo mensal na divisão pela meta de m².',
       'R$ 5.000,00', 'Lançar o valor total do empréstimo em vez dos juros do mês.',
       'hub_projetos', 'publicado'
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'projetos.precificacao.despesas_financeiras_mensais');
