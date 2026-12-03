-- Planejamento estratégico · FASE 1 · PR PE-1a parte 2b (savers do mapa: Identidade e Mapa BSC) · CEO 02/12
-- Depende das tabelas e da guarda criadas na PE-1a (fundação, PR #7497) e segue o padrão dos savers da
-- parte 2a (FOFA/Ambiente, PR #7500). Adiciona o write-path guardado das etapas 2 (Identidade) e 3 (Mapa
-- estratégico BSC): salvar a identidade (uma por ciclo), salvar/excluir objetivo e salvar/excluir a relação
-- de causa→efeito entre objetivos. Escrita só por RPC SECURITY DEFINER com guarda (fn__pe_pode 'editar');
-- o ciclo 'aprovado'/'encerrado' é imutável (baseline preservada). Todo erro volta em JSON com o motivo (RD-95).
-- Aditiva/idempotente (RD-52). LGPD: nenhum campo guarda nome individual ou salário (dono_user_id é um vínculo,
-- não um dado pessoal). Excluir visível (RD-98).

-- =====================================================================================================
-- 1) Identidade · salvar (upsert por ciclo — a tabela tem UNIQUE(ciclo_id), uma identidade por ciclo)
--    Campos: missão, visão, prazo da visão, valores[], proposta de valor (jsonb por canal/segmento).
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_identidade_salvar(p_ciclo_id uuid, p_item jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text; v_id uuid; v_valores text[];
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  SELECT company_id, status INTO v_company, v_status FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;

  -- valores: aceita array JSON (["a","b"]) ou ausente → {}
  IF p_item ? 'valores' AND jsonb_typeof(p_item->'valores') = 'array' THEN
    SELECT COALESCE(array_agg(btrim(v)) FILTER (WHERE btrim(v) <> ''), '{}')
      INTO v_valores
      FROM jsonb_array_elements_text(p_item->'valores') AS v;
  ELSE
    v_valores := '{}';
  END IF;

  INSERT INTO pe_identidade (ciclo_id, company_id, missao, visao, visao_prazo, valores, proposta_valor, atualizado_em)
  VALUES (p_ciclo_id, v_company,
          NULLIF(btrim(p_item->>'missao'),''), NULLIF(btrim(p_item->>'visao'),''),
          NULLIF(btrim(p_item->>'visao_prazo'),''), COALESCE(v_valores,'{}'),
          CASE WHEN p_item ? 'proposta_valor' THEN p_item->'proposta_valor' ELSE NULL END, now())
  ON CONFLICT (ciclo_id) DO UPDATE SET
    missao = NULLIF(btrim(p_item->>'missao'),''),
    visao = NULLIF(btrim(p_item->>'visao'),''),
    visao_prazo = NULLIF(btrim(p_item->>'visao_prazo'),''),
    valores = COALESCE(v_valores,'{}'),
    proposta_valor = CASE WHEN p_item ? 'proposta_valor' THEN p_item->'proposta_valor' ELSE pe_identidade.proposta_valor END,
    atualizado_em = now()
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_identidade_salvar(uuid, jsonb) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_identidade_salvar(uuid, jsonb) TO authenticated;

-- =====================================================================================================
-- 2) Objetivo do mapa (BSC) · salvar (insere ou edita um objetivo numa das 4 perspectivas)
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_objetivo_salvar(p_ciclo_id uuid, p_item jsonb, p_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text; v_id uuid; v_dono uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  SELECT company_id, status INTO v_company, v_status FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;
  IF COALESCE(p_item->>'perspectiva','') NOT IN ('financeira','clientes','processos','pessoas') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'perspectiva_invalida'); END IF;
  IF COALESCE(btrim(p_item->>'titulo'),'') = '' THEN RETURN jsonb_build_object('ok', false, 'erro', 'titulo_vazio'); END IF;
  v_dono := NULLIF(p_item->>'dono_user_id','')::uuid;

  IF p_id IS NULL THEN
    INSERT INTO pe_objetivo (ciclo_id, company_id, perspectiva, codigo, titulo, descricao, dono_user_id, ordem)
    VALUES (p_ciclo_id, v_company, p_item->>'perspectiva', NULLIF(btrim(p_item->>'codigo'),''),
            btrim(p_item->>'titulo'), p_item->>'descricao', v_dono,
            COALESCE(NULLIF(p_item->>'ordem','')::int, 0))
    RETURNING id INTO v_id;
  ELSE
    UPDATE pe_objetivo SET
      perspectiva = p_item->>'perspectiva',
      codigo = NULLIF(btrim(p_item->>'codigo'),''),
      titulo = btrim(p_item->>'titulo'),
      descricao = p_item->>'descricao',
      dono_user_id = v_dono,
      ordem = COALESCE(NULLIF(p_item->>'ordem','')::int, ordem)
    WHERE id = p_id AND ciclo_id = p_ciclo_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_objetivo_salvar(uuid, jsonb, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_objetivo_salvar(uuid, jsonb, uuid) TO authenticated;

-- =====================================================================================================
-- 3) Objetivo · excluir (RD-98). As relações apontando a ele caem por ON DELETE CASCADE; os KPIs também.
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_objetivo_excluir(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  SELECT o.company_id, c.status INTO v_company, v_status
    FROM pe_objetivo o JOIN pe_ciclo c ON c.id = o.ciclo_id WHERE o.id = p_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;
  DELETE FROM pe_objetivo WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_objetivo_excluir(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_objetivo_excluir(uuid) TO authenticated;

-- =====================================================================================================
-- 4) Relação causa→efeito · salvar (liga dois objetivos do MESMO ciclo; sem autoligação; sem duplicar)
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_relacao_salvar(p_ciclo_id uuid, p_de uuid, p_para uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text; v_id uuid; v_ok_de boolean; v_ok_para boolean;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  SELECT company_id, status INTO v_company, v_status FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;
  IF p_de IS NULL OR p_para IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'objetivo_obrigatorio'); END IF;
  IF p_de = p_para THEN RETURN jsonb_build_object('ok', false, 'erro', 'autoligacao'); END IF;
  -- ambos os objetivos têm de pertencer a ESTE ciclo
  SELECT EXISTS (SELECT 1 FROM pe_objetivo WHERE id = p_de   AND ciclo_id = p_ciclo_id),
         EXISTS (SELECT 1 FROM pe_objetivo WHERE id = p_para AND ciclo_id = p_ciclo_id)
    INTO v_ok_de, v_ok_para;
  IF NOT (v_ok_de AND v_ok_para) THEN RETURN jsonb_build_object('ok', false, 'erro', 'objetivo_fora_do_ciclo'); END IF;

  INSERT INTO pe_objetivo_relacao (ciclo_id, company_id, de_objetivo_id, para_objetivo_id)
  VALUES (p_ciclo_id, v_company, p_de, p_para)
  ON CONFLICT (de_objetivo_id, para_objetivo_id) DO UPDATE SET ciclo_id = EXCLUDED.ciclo_id
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_relacao_salvar(uuid, uuid, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_relacao_salvar(uuid, uuid, uuid) TO authenticated;

-- =====================================================================================================
-- 5) Relação causa→efeito · excluir (RD-98)
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_relacao_excluir(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_company uuid; v_status text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); END IF;
  SELECT r.company_id, c.status INTO v_company, v_status
    FROM pe_objetivo_relacao r JOIN pe_ciclo c ON c.id = r.ciclo_id WHERE r.id = p_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status IN ('aprovado','encerrado') THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); END IF;
  DELETE FROM pe_objetivo_relacao WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_relacao_excluir(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_relacao_excluir(uuid) TO authenticated;
