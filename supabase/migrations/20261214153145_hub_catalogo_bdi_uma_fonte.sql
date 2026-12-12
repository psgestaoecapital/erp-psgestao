-- Chamado #12999 (P0 Hub · Tryo) — BDI do catálogo não bate: a lista mostra um valor e o
-- detalhe do item mostra outro.
--
-- Causa (provada no código das funções):
--   * A LISTA do catálogo (fn_projetos_catalogo_precos) e a tabela CPU usam
--     fn_servico_composicao_detalhe, cujo header.bdi_pct / header.preco_venda vêm do MOTOR de
--     precificação (fn_precificar_montagem): o BDI EFETIVO (margens + impostos + comissão + custo
--     fixo), ex.: 56,19%.
--   * O DETALHE do item (fn_projetos_servico_completo.preview) calculava por conta própria, com
--     OUTRA regra: bdi_pct = projetos_modulo_config.bdi_total_pct (BDI padrão, achatado) e
--     preco_venda = custo * (1 + bdi/100). Duas fontes de verdade → lista ≠ item.
--
-- Correção (RD-108, genérica — vale para toda vertical que usa o catálogo: Hub, P&M, GE, Revenda):
--   UMA fonte de verdade. O preview do detalhe passa a derivar bdi_pct/preco_venda/custo_total de
--   fn_servico_composicao_detalhe, com EXATAMENTE a mesma lógica de fallback da lista
--   (fn_projetos_catalogo_precos): motor quando há preço; senão BDI padrão da empresa; senão nulo.
--   Assim lista, detalhe, CPU, orçamento e proposta mostram o mesmo número.
--
-- Aditiva: só CREATE OR REPLACE da função (nenhuma mudança de estrutura, nenhum dado de cliente
-- tocado). SECURITY DEFINER e guarda de empresa preservados.

CREATE OR REPLACE FUNCTION public.fn_projetos_servico_completo(p_servico_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_servico jsonb; v_bom jsonb; v_config jsonb; v_validacao jsonb;
  v_cid uuid; v_det jsonb; v_hdr jsonb;
  v_bdi_emp numeric; v_custo numeric; v_preco numeric; v_bdi numeric; v_fonte text;
BEGIN
  SELECT to_jsonb(s.*) INTO v_servico FROM projetos_servicos s WHERE s.id = p_servico_id;
  IF v_servico IS NULL THEN RETURN jsonb_build_object('error', 'servico nao encontrado'); END IF;

  IF (v_servico->>'company_id')::uuid NOT IN (SELECT get_user_company_ids())
     AND NOT COALESCE((v_servico->>'is_publico')::boolean, false)
     AND NOT is_admin() THEN
    RETURN jsonb_build_object('error', 'sem acesso');
  END IF;

  SELECT jsonb_agg(
    jsonb_build_object(
      'id', bom.id,
      'tipo', bom.tipo,
      'item_id', COALESCE(bom.produto_id, bom.insumo_id, bom.mao_obra_id),
      'produto_id', bom.produto_id,
      'local_id', bom.local_id,
      'item_nome', COALESCE(bom.item_nome_manual, p.nome, i.name, mo.funcao),
      'item_categoria', CASE
        WHEN bom.tipo = 'mao_obra' THEN 'mao_obra'
        WHEN bom.tipo = 'epi' THEN 'epi'
        WHEN bom.produto_id IS NOT NULL THEN COALESCE(p.categoria, bom.tipo)
        ELSE COALESCE(i.category, bom.tipo)
      END,
      'quantidade', bom.quantidade,
      'unidade', bom.unidade,
      'perda_pct', bom.perda_pct,
      'custo_unitario', bom.custo_unitario,
      'custo_total', bom.custo_total,
      'ordem', bom.ordem,
      'observacao', bom.observacao,
      'periodo_valor', bom.periodo_valor,
      'periodo_unidade', bom.periodo_unidade,
      'qtd_por_periodo', bom.qtd_por_periodo,
      'metodo_coeficiente', bom.metodo_coeficiente,
      'calculo_params', bom.calculo_params,
      'memoria_calculo', bom.memoria_calculo,
      'calculo_atualizado_em', bom.calculo_atualizado_em,
      'calculo_atualizado_por', bom.calculo_atualizado_por,
      'calculo_atualizado_por_nome', (SELECT NULLIF(btrim(u.full_name), '') FROM public.users u WHERE u.id = bom.calculo_atualizado_por)
    ) ORDER BY bom.ordem, bom.id
  ) INTO v_bom
  FROM projetos_servicos_bom bom
  LEFT JOIN m16_insumos i       ON i.id = bom.insumo_id
  LEFT JOIN projetos_mao_obra mo ON mo.id = bom.mao_obra_id
  LEFT JOIN erp_produtos p       ON p.id = bom.produto_id
  WHERE bom.servico_id = p_servico_id;

  SELECT to_jsonb(c.*) INTO v_config FROM projetos_modulo_config c WHERE c.company_id = (v_servico->>'company_id')::uuid;

  v_validacao := jsonb_build_object(
    'tem_material', EXISTS (SELECT 1 FROM projetos_servicos_bom WHERE servico_id = p_servico_id AND tipo IN ('insumo', 'equipamento')),
    'tem_mao_obra', EXISTS (SELECT 1 FROM projetos_servicos_bom WHERE servico_id = p_servico_id AND tipo = 'mao_obra'),
    'tem_epi', EXISTS (SELECT 1 FROM projetos_servicos_bom WHERE servico_id = p_servico_id AND tipo = 'epi'),
    'tem_produtividade', (v_servico->>'produtividade_unidade_dia') IS NOT NULL,
    'tem_custo_calculado', (v_servico->>'custo_unitario_total')::numeric > 0,
    'qtd_itens_bom', COALESCE(jsonb_array_length(v_bom), 0)
  );

  -- UMA fonte de verdade: deriva preço/BDI de fn_servico_composicao_detalhe (mesma fonte da lista
  -- fn_projetos_catalogo_precos, da CPU, do orçamento e da proposta), com a MESMA lógica de fallback.
  v_cid := (v_servico->>'company_id')::uuid;
  v_det := public.fn_servico_composicao_detalhe(v_cid, p_servico_id);
  v_hdr := COALESCE(v_det->'header', '{}'::jsonb);
  v_bdi_emp := (v_config->>'bdi_total_pct')::numeric;
  v_custo := CASE WHEN COALESCE((v_hdr->>'custo_total')::numeric, 0) > 0 THEN (v_hdr->>'custo_total')::numeric
                  ELSE (v_servico->>'custo_unitario_total')::numeric END;
  IF (v_hdr->>'preco_venda') IS NOT NULL AND COALESCE((v_det->>'sem_config')::boolean, false) = false THEN
    v_preco := (v_hdr->>'preco_venda')::numeric; v_bdi := (v_hdr->>'bdi_pct')::numeric; v_fonte := 'motor';
  ELSIF v_bdi_emp IS NOT NULL AND v_custo IS NOT NULL THEN
    v_preco := round(v_custo * (1 + v_bdi_emp / 100), 2); v_bdi := v_bdi_emp; v_fonte := 'bdi_empresa';
  ELSE
    v_preco := NULL; v_bdi := NULL; v_fonte := 'sem_bdi';
  END IF;

  RETURN jsonb_build_object(
    'servico', v_servico,
    'bom', COALESCE(v_bom, '[]'::jsonb),
    'config', v_config,
    'validacao', v_validacao,
    'preview', jsonb_build_object(
      'custo_total', v_custo,
      'bdi_pct', v_bdi,
      'fonte', v_fonte,
      'preco_venda', v_preco,
      -- lucro sobre o custo = preço (do motor) menos o custo; coerente com o número exibido
      'lucro_estimado', CASE WHEN v_preco IS NOT NULL AND v_custo IS NOT NULL THEN round(v_preco - v_custo, 2) ELSE NULL END
    )
  );
END;
$function$;

-- SECURITY DEFINER: fecha anon/PUBLIC, mantém authenticated/service_role (check_fn_guards).
REVOKE ALL ON FUNCTION public.fn_projetos_servico_completo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_projetos_servico_completo(uuid) TO authenticated, service_role;
