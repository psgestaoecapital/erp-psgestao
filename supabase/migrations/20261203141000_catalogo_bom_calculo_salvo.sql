-- Hub Catálogo · o card de cálculo GUARDA o que foi preenchido, POR LINHA do BOM + "Memória do cálculo" (CEO 01/12).
-- Problema (reincidência): os inputs do modal eram gravados no SERVIÇO (1 por serviço) e a gravação falhava em silêncio,
-- então ao reabrir o modal vinha vazio. Correção: guardar os inputs na LINHA do BOM (calculo_params) + um texto livre
-- (memoria_calculo), por uma RPC única com guarda e erro claro. ADITIVA: colunas novas + funções; não mexe na fórmula
-- de custo (fn_projetos_recalcular_custo_servico continua: perda × custo × quantidade).

-- 1) Colunas novas na LINHA do BOM (aditivas, nullable).
ALTER TABLE public.projetos_servicos_bom ADD COLUMN IF NOT EXISTS calculo_params        jsonb;
ALTER TABLE public.projetos_servicos_bom ADD COLUMN IF NOT EXISTS memoria_calculo        text;
ALTER TABLE public.projetos_servicos_bom ADD COLUMN IF NOT EXISTS calculo_atualizado_em  timestamptz;
ALTER TABLE public.projetos_servicos_bom ADD COLUMN IF NOT EXISTS calculo_atualizado_por uuid;

-- 2) fn_projetos_servico_completo: expõe os campos novos na LINHA do BOM (para o modal pré-preencher) + nome de quem
--    atualizou (para "atualizado por Nome em dd/mm/aaaa"). Corpo idêntico ao vivo, só com os 5 campos a mais no jsonb.
CREATE OR REPLACE FUNCTION public.fn_projetos_servico_completo(p_servico_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_servico jsonb; v_bom jsonb; v_config jsonb; v_validacao jsonb;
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

  RETURN jsonb_build_object(
    'servico', v_servico,
    'bom', COALESCE(v_bom, '[]'::jsonb),
    'config', v_config,
    'validacao', v_validacao,
    'preview', jsonb_build_object(
      'custo_total', (v_servico->>'custo_unitario_total')::numeric,
      'bdi_pct', COALESCE((v_config->>'bdi_total_pct')::numeric, 0),
      'preco_venda', round((v_servico->>'custo_unitario_total')::numeric * (1 + COALESCE((v_config->>'bdi_total_pct')::numeric, 0)/100), 2),
      'lucro_estimado', round((v_servico->>'custo_unitario_total')::numeric * COALESCE((v_config->>'bdi_lucro_pct')::numeric, 0)/100, 2)
    )
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_projetos_servico_completo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_projetos_servico_completo(uuid) TO authenticated, service_role;

-- 3) RPC única de gravação do cálculo da LINHA (substitui o update silencioso). SD + guarda de empresa + REVOKE anon.
--    Grava os inputs (calculo_params), o texto livre (memoria_calculo), a quantidade e a observação (o texto que o
--    próprio modal montou a partir dos params — carregado em p_params->>'observacao', para o que fica salvo ser
--    EXATAMENTE o que a pessoa viu, sem divergência de arredondamento). Mantém metodo/periodo quando é coeficiente.
CREATE OR REPLACE FUNCTION public.fn_bom_item_calculo_salvar(p_bom_id uuid, p_quantidade numeric, p_params jsonb, p_memoria text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE v_servico uuid; v_company uuid; v_coef boolean; v_linha jsonb; v_custo numeric;
BEGIN
  SELECT b.servico_id, s.company_id INTO v_servico, v_company
    FROM public.projetos_servicos_bom b JOIN public.projetos_servicos s ON s.id = b.servico_id
   WHERE b.id = p_bom_id;
  IF v_servico IS NULL THEN RAISE EXCEPTION 'Linha do cálculo não encontrada.' USING ERRCODE = 'P0001'; END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF p_quantidade IS NULL OR p_quantidade < 0 THEN RAISE EXCEPTION 'Quantidade inválida.' USING ERRCODE = 'P0001'; END IF;
  IF p_params IS NULL OR jsonb_typeof(p_params) <> 'object' THEN RAISE EXCEPTION 'Parâmetros do cálculo ausentes.' USING ERRCODE = 'P0001'; END IF;

  v_coef := (p_params->>'modo') = 'coeficiente';
  UPDATE public.projetos_servicos_bom SET
    quantidade = p_quantidade,
    calculo_params = p_params,
    memoria_calculo = NULLIF(btrim(p_memoria), ''),
    observacao = NULLIF(btrim(p_params->>'observacao'), ''),
    metodo_coeficiente = CASE WHEN v_coef THEN NULLIF(p_params->>'metodo', '') ELSE NULL END,
    periodo_valor   = CASE WHEN v_coef THEN NULLIF(p_params->>'periodo_valor','')::numeric   ELSE periodo_valor END,
    periodo_unidade = CASE WHEN v_coef THEN NULLIF(p_params->>'periodo_unidade','')          ELSE periodo_unidade END,
    qtd_por_periodo = CASE WHEN v_coef THEN NULLIF(p_params->>'qtd_por_periodo','')::numeric  ELSE qtd_por_periodo END,
    calculo_atualizado_em = now(),
    calculo_atualizado_por = auth.uid(),
    updated_at = now()
  WHERE id = p_bom_id;

  PERFORM public.fn_projetos_recalcular_custo_servico(v_servico);

  SELECT to_jsonb(b.*) INTO v_linha FROM public.projetos_servicos_bom b WHERE b.id = p_bom_id;
  SELECT s.custo_unitario_total INTO v_custo FROM public.projetos_servicos s WHERE s.id = v_servico;
  RETURN jsonb_build_object('ok', true, 'linha', v_linha, 'custo_servico', v_custo);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_bom_item_calculo_salvar(uuid,numeric,jsonb,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bom_item_calculo_salvar(uuid,numeric,jsonb,text) TO authenticated, service_role;

-- 4) Legado: não perder o que já foi preenchido. SÓ linhas de mão de obra cuja observacao tem o padrão certo
--    "N pessoa(s) × X un/pessoa/h". Na dúvida, não preenche. NÃO altera quantidade, custo nem observacao.
UPDATE public.projetos_servicos_bom b SET
  calculo_params = jsonb_build_object(
    'modo', 'produtividade',
    'producao_pessoa', replace((regexp_match(b.observacao, '([0-9]+) pessoa\(s\) × ([0-9]+(?:[.,][0-9]+)?) [^/]+/pessoa/h'))[2], ',', '.')::numeric,
    'base', 'hora',
    'pessoas', (regexp_match(b.observacao, '([0-9]+) pessoa\(s\) × ([0-9]+(?:[.,][0-9]+)?) [^/]+/pessoa/h'))[1]::numeric,
    'jornada', 8,
    'equipe', CASE WHEN b.observacao ILIKE '%terceir%' THEN 'terceira' ELSE 'propria' END,
    'observacao', b.observacao
  )
WHERE b.tipo = 'mao_obra'
  AND b.calculo_params IS NULL
  AND b.observacao ~ '([0-9]+) pessoa\(s\) × ([0-9]+(?:[.,][0-9]+)?) [^/]+/pessoa/h';

-- 5) Ajuda "?" do campo novo (RD-95), nos dois modais (mão de obra e coeficiente de material/EPI).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('projetos.catalogo.bom.memoria_calculo', '/dashboard/projetos/catalogo/[id]', 'Cálculo', 'Memória do cálculo / observações',
  'Explique com suas palavras de onde saiu este consumo: onde foi medido, com qual equipe, qual referência do fabricante.',
  'Guarda o raciocínio por trás do número para a próxima pessoa entender e conferir, além do texto automático do cálculo.',
  'medido na obra Vossko em nov/26: equipe do Vanderlei (8 pessoas) rendeu 25 m²/h; desgaste do disco conforme fabricante.',
  'Deixar em branco: o número fica sem explicação e a próxima pessoa não sabe de onde veio.', 'projetos', 60, 'publicado')
ON CONFLICT (chave) DO NOTHING;
