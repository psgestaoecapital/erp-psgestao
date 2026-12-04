-- Hub · Catálogo de serviços · CPU da mão de obra: aplicar os encargos ao custo/hora da ficha
-- (fatia F4 da tarefa "Catálogo: mão de obra e produtividade que batem", Eng. Chefe 03/12).
--
-- PROBLEMA (RD-38, auditoria Eng. Chefe na Tryo): a linha de mão de obra da composição (CPU)
-- usava mo.custo_hora SEM aplicar projetos_mao_obra.encargos_pct. Ex. (DEMO Construtora
-- b0700000-0000-4000-a000-000000000006, serviço DEMO-S01 "Forro de gesso acartonado"):
--   Gesseiro  0,6 h x R$ 32,00/h            = R$ 19,20  (hoje, SEM encargos)
--   Gesseiro  0,6 h x R$ 32,00 x (1+72/100) = R$ 33,02  (com encargos 72%)
--   Servente  0,3 h x R$ 18,00/h            = R$  5,40  (hoje)
--   Servente  0,3 h x R$ 18,00 x (1+72/100) = R$  9,29  (com encargos 72%)
-- O custo/hora digitado na ficha é salário "limpo"; o CPU precisa do custo/hora COM encargos.
--
-- CORREÇÃO: na única linha que lê a ficha (b.mao_obra_id IS NOT NULL), o custo/hora usado no CPU
-- passa a ser mo.custo_hora x (1 + encargos_pct/100). O fallback manual b.custo_unitario (quando a
-- ficha não tem custo_hora) NÃO recebe encargos — ele já é o valor que o usuário digitou à mão.
-- Nada mais da função muda; os demais buckets (material, equipamento, EPI, ferramentas) ficam iguais.
-- Aditiva: CREATE OR REPLACE, mesma assinatura, mesmas permissões (preservadas pelo REPLACE).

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
      COALESCE(mo.custo_hora * (1 + COALESCE(mo.encargos_pct,0)/100.0), b.custo_unitario, 0)::numeric,
      round(b.quantidade * COALESCE(mo.custo_hora * (1 + COALESCE(mo.encargos_pct,0)/100.0), b.custo_unitario, 0), 4)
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

-- Guarda de função (check-fn-guards): SECURITY DEFINER fechada ao anon/PUBLIC; só quem está logado executa.
-- O CREATE OR REPLACE preserva as permissões atuais (authenticated/service_role com EXECUTE); o REVOKE só
-- reafirma que anon e PUBLIC não podem chamar esta RPC direto.
REVOKE ALL ON FUNCTION public.fn_servico_composicao_detalhe(uuid, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_servico_composicao_detalhe(uuid, uuid) TO authenticated;
