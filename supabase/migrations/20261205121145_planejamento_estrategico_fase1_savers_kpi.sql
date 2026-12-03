-- Planejamento estratégico · FASE 1 · PR PE-1a parte 2c (savers do KPI do objetivo) · CEO 02/12
-- Depende das tabelas e da guarda da fundação (#7497) e segue o padrão guardado das partes 2a (#7500) e
-- 2b (#7521). Adiciona o write-path da etapa 4 (Metas e KPIs): salvar/excluir o KPI de um objetivo (vínculo
-- ao catálogo de indicadores, linha de base, meta anual, sentido, peso e sazonalidade). O DESDOBRAMENTO mês a
-- mês (grava ind_indicador_meta, perguntando antes de sobrescrever) vem na parte seguinte (2d).
-- Escrita só por RPC SECURITY DEFINER com guarda (fn__pe_pode 'editar'); ciclo 'aprovado'/'encerrado' imutável;
-- erro em JSON com o motivo (RD-95). Aditiva/idempotente (RD-52). LGPD: nenhum campo guarda nome ou salário.

-- =====================================================================================================
-- 1) KPI do objetivo · salvar (insere ou edita). O objetivo tem de pertencer ao ciclo; o indicador, quando
--    informado, tem de existir no catálogo da empresa (ind_indicador_catalogo).
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_kpi_salvar(p_ciclo_id uuid, p_objetivo_id uuid, p_item jsonb, p_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text; v_id uuid; v_ind uuid; v_sentido text; v_saz text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  SELECT company_id, status INTO v_company, v_status FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;

  -- objetivo tem de ser deste ciclo
  IF NOT EXISTS (SELECT 1 FROM pe_objetivo WHERE id = p_objetivo_id AND ciclo_id = p_ciclo_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'objetivo_fora_do_ciclo'); END IF;

  -- sentido / sazonalidade validados (quando informados)
  v_sentido := NULLIF(p_item->>'sentido','');
  IF v_sentido IS NOT NULL AND v_sentido NOT IN ('maior','menor','neutro') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sentido_invalido'); END IF;
  v_saz := COALESCE(NULLIF(p_item->>'sazonalidade',''), 'historica');
  IF v_saz NOT IN ('historica','linear','manual') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sazonalidade_invalida'); END IF;

  -- indicador do catálogo (opcional): se informado, tem de existir e ser da empresa
  v_ind := NULLIF(p_item->>'indicador_id','')::uuid;
  IF v_ind IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ind_indicador_catalogo c
       WHERE c.id = v_ind
         AND (c.company_id = v_company OR c.company_id IS NULL OR c.sugerido_global = true)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'indicador_invalido'); END IF;

  IF p_id IS NULL THEN
    INSERT INTO pe_objetivo_kpi (ciclo_id, company_id, objetivo_id, indicador_id, linha_base,
                                 linha_base_fonte, meta_ano, sentido, peso, sazonalidade)
    VALUES (p_ciclo_id, v_company, p_objetivo_id, v_ind,
            NULLIF(p_item->>'linha_base','')::numeric, p_item->>'linha_base_fonte',
            NULLIF(p_item->>'meta_ano','')::numeric, v_sentido,
            NULLIF(p_item->>'peso','')::numeric, v_saz)
    RETURNING id INTO v_id;
  ELSE
    UPDATE pe_objetivo_kpi SET
      objetivo_id = p_objetivo_id,
      indicador_id = v_ind,
      linha_base = NULLIF(p_item->>'linha_base','')::numeric,
      linha_base_fonte = p_item->>'linha_base_fonte',
      meta_ano = NULLIF(p_item->>'meta_ano','')::numeric,
      sentido = v_sentido,
      peso = NULLIF(p_item->>'peso','')::numeric,
      sazonalidade = v_saz
    WHERE id = p_id AND ciclo_id = p_ciclo_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_kpi_salvar(uuid, uuid, jsonb, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_kpi_salvar(uuid, uuid, jsonb, uuid) TO authenticated;

-- =====================================================================================================
-- 2) KPI do objetivo · excluir (RD-98). Não toca em ind_indicador_meta (as metas desdobradas vivem lá e
--    são removidas pelo caminho próprio na parte 2d); aqui removemos só o vínculo do KPI ao objetivo.
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_kpi_excluir(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  SELECT k.company_id, c.status INTO v_company, v_status
    FROM pe_objetivo_kpi k JOIN pe_ciclo c ON c.id = k.ciclo_id WHERE k.id = p_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;
  DELETE FROM pe_objetivo_kpi WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_kpi_excluir(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_kpi_excluir(uuid) TO authenticated;
