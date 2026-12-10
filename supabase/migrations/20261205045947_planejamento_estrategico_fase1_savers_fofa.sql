-- Planejamento estratégico · FASE 1 · PR PE-1a parte 2a (savers da etapa 1: FOFA e Ambiente) · CEO 02/12
-- Depende das tabelas e da guarda criadas na PE-1a (fundação, PR #7497). Adiciona o write-path guardado da
-- etapa 1 (Diagnóstico): salvar/descartar item da FOFA, salvar/excluir fator do ambiente externo, e concluir
-- etapa com o mínimo exigido. Escrita só por RPC SECURITY DEFINER com guarda (fn__pe_pode 'editar'); o ciclo
-- 'aprovado'/'encerrado' é imutável (baseline preservada). Todo erro volta em JSON com o motivo (RD-95).
-- Aditiva/idempotente (RD-52). LGPD: nenhum campo guarda nome individual ou salário.

-- 1) FOFA · salvar (insere ou edita; "descartar" = status 'descartado', soft-delete da FOFA)
CREATE OR REPLACE FUNCTION public.fn_pe_swot_salvar(p_ciclo_id uuid, p_item jsonb, p_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text; v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  SELECT company_id, status INTO v_company, v_status FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;
  IF COALESCE(p_item->>'quadrante','') NOT IN ('forca','fraqueza','oportunidade','ameaca') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'quadrante_invalido'); END IF;
  IF COALESCE(btrim(p_item->>'texto'),'') = '' THEN RETURN jsonb_build_object('ok', false, 'erro', 'texto_vazio'); END IF;
  IF COALESCE(p_item->>'origem','equipe') NOT IN ('ia','equipe') THEN RETURN jsonb_build_object('ok', false, 'erro', 'origem_invalida'); END IF;
  IF COALESCE(p_item->>'status','sugerido') NOT IN ('sugerido','aceito','descartado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'status_invalido'); END IF;

  IF p_id IS NULL THEN
    INSERT INTO pe_swot (ciclo_id, company_id, quadrante, texto, evidencia, origem, status, prioridade, ordem)
    VALUES (p_ciclo_id, v_company, p_item->>'quadrante', btrim(p_item->>'texto'),
            CASE WHEN p_item ? 'evidencia' THEN p_item->'evidencia' ELSE NULL END,
            COALESCE(p_item->>'origem','equipe'), COALESCE(p_item->>'status','sugerido'),
            NULLIF(p_item->>'prioridade','')::int, COALESCE(NULLIF(p_item->>'ordem','')::int, 0))
    RETURNING id INTO v_id;
  ELSE
    UPDATE pe_swot SET
      quadrante = p_item->>'quadrante',
      texto = btrim(p_item->>'texto'),
      evidencia = CASE WHEN p_item ? 'evidencia' THEN p_item->'evidencia' ELSE evidencia END,
      origem = COALESCE(p_item->>'origem', origem),
      status = COALESCE(p_item->>'status', status),
      prioridade = NULLIF(p_item->>'prioridade','')::int,
      ordem = COALESCE(NULLIF(p_item->>'ordem','')::int, ordem),
      atualizado_em = now()
    WHERE id = p_id AND ciclo_id = p_ciclo_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_swot_salvar(uuid, jsonb, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_swot_salvar(uuid, jsonb, uuid) TO authenticated;

-- 2) Ambiente externo · salvar (insere ou edita um fator PESTEL/mercado)
CREATE OR REPLACE FUNCTION public.fn_pe_ambiente_salvar(p_ciclo_id uuid, p_item jsonb, p_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text; v_id uuid; v_imp int; v_prob int;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  SELECT company_id, status INTO v_company, v_status FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;
  IF COALESCE(p_item->>'dimensao','') NOT IN ('politico','economico','social','tecnologico','ambiental','legal','mercado','concorrencia','fornecedores') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'dimensao_invalida'); END IF;
  IF COALESCE(btrim(p_item->>'fator'),'') = '' THEN RETURN jsonb_build_object('ok', false, 'erro', 'fator_vazio'); END IF;
  v_imp := NULLIF(p_item->>'impacto','')::int;
  v_prob := NULLIF(p_item->>'probabilidade','')::int;
  IF v_imp IS NOT NULL AND v_imp NOT BETWEEN -2 AND 2 THEN RETURN jsonb_build_object('ok', false, 'erro', 'impacto_fora_da_faixa'); END IF;
  IF v_prob IS NOT NULL AND v_prob NOT BETWEEN 1 AND 3 THEN RETURN jsonb_build_object('ok', false, 'erro', 'probabilidade_fora_da_faixa'); END IF;

  IF p_id IS NULL THEN
    INSERT INTO pe_ambiente (ciclo_id, company_id, dimensao, fator, impacto, probabilidade, tendencia, observacao)
    VALUES (p_ciclo_id, v_company, p_item->>'dimensao', btrim(p_item->>'fator'), v_imp, v_prob, p_item->>'tendencia', p_item->>'observacao')
    RETURNING id INTO v_id;
  ELSE
    UPDATE pe_ambiente SET
      dimensao = p_item->>'dimensao', fator = btrim(p_item->>'fator'),
      impacto = v_imp, probabilidade = v_prob,
      tendencia = p_item->>'tendencia', observacao = p_item->>'observacao'
    WHERE id = p_id AND ciclo_id = p_ciclo_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_ambiente_salvar(uuid, jsonb, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_ambiente_salvar(uuid, jsonb, uuid) TO authenticated;

-- 3) Ambiente externo · excluir (RD-98: excluir visível)
CREATE OR REPLACE FUNCTION public.fn_pe_ambiente_excluir(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  SELECT a.company_id, c.status INTO v_company, v_status
    FROM pe_ambiente a JOIN pe_ciclo c ON c.id = a.ciclo_id WHERE a.id = p_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;
  DELETE FROM pe_ambiente WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_ambiente_excluir(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_ambiente_excluir(uuid) TO authenticated;

-- 4) Concluir etapa (exige o mínimo). etapa 3: ≥1 objetivo por perspectiva; etapa 4: ≥1 KPI por objetivo.
CREATE OR REPLACE FUNCTION public.fn_pe_etapa_concluir(p_ciclo_id uuid, p_etapa integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text; v_falta text; v_n int;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  IF p_etapa IS NULL OR p_etapa NOT BETWEEN 0 AND 12 THEN RETURN jsonb_build_object('ok', false, 'erro', 'etapa_invalida'); END IF;
  SELECT company_id, status INTO v_company, v_status FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;

  -- mínimo por etapa (quando houver regra)
  IF p_etapa = 2 THEN
    IF NOT EXISTS (SELECT 1 FROM pe_identidade WHERE ciclo_id = p_ciclo_id AND COALESCE(btrim(missao),'') <> '') THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'minimo_nao_atingido', 'detalhe', 'Defina ao menos a missão na etapa Identidade.'); END IF;
  ELSIF p_etapa = 3 THEN
    SELECT count(DISTINCT perspectiva) INTO v_n FROM pe_objetivo WHERE ciclo_id = p_ciclo_id;
    IF v_n < 4 THEN RETURN jsonb_build_object('ok', false, 'erro', 'minimo_nao_atingido',
      'detalhe', 'O mapa precisa de ao menos um objetivo em cada uma das 4 perspectivas.'); END IF;
  ELSIF p_etapa = 4 THEN
    SELECT count(*) INTO v_n FROM pe_objetivo o
      WHERE o.ciclo_id = p_ciclo_id AND NOT EXISTS (SELECT 1 FROM pe_objetivo_kpi k WHERE k.objetivo_id = o.id);
    IF v_n > 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'minimo_nao_atingido',
      'detalhe', 'Cada objetivo precisa de ao menos um KPI antes de concluir.'); END IF;
  END IF;

  INSERT INTO pe_etapa (ciclo_id, company_id, etapa, status, concluida_em, atualizado_em)
  VALUES (p_ciclo_id, v_company, p_etapa, 'concluida', now(), now())
  ON CONFLICT (ciclo_id, etapa) DO UPDATE SET status = 'concluida', concluida_em = now(), atualizado_em = now();

  RETURN jsonb_build_object('ok', true, 'etapa', p_etapa);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_etapa_concluir(uuid, integer) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_etapa_concluir(uuid, integer) TO authenticated;
