-- Hotfix chamado #12993: public.users não tem 'nome' (tem full_name) -> 42703 em fn_crm_kanban_config_obter.
-- Mesma função de 20261129150035_kanban_regras_coluna.sql; só troca COALESCE(u.nome, u.email) por full_name.
CREATE OR REPLACE FUNCTION public.fn_crm_kanban_config_obter(p_company uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_regras jsonb; v_eng jsonb; v_usuarios jsonb;
BEGIN
  IF NOT public.is_admin() AND p_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('erro','sem_acesso');
  END IF;
  SELECT COALESCE(jsonb_object_agg(etapa, sair), '{}'::jsonb) INTO v_regras
    FROM public.crm_kanban_regra WHERE company_id = p_company;
  SELECT COALESCE(jsonb_agg(user_id), '[]'::jsonb) INTO v_eng
    FROM public.crm_kanban_engenharia WHERE company_id = p_company;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', u.id, 'nome', COALESCE(NULLIF(btrim(u.full_name),''), u.email)) ORDER BY COALESCE(NULLIF(btrim(u.full_name),''), u.email)), '[]'::jsonb)
    INTO v_usuarios
    FROM public.users u
    WHERE u.id IN (SELECT user_id FROM public.user_companies WHERE company_id = p_company);
  RETURN jsonb_build_object('pode_editar', public.fn_crm_kanban_eh_dono(p_company),
    'regras', v_regras, 'engenharia', v_eng, 'usuarios', v_usuarios);
END $$;
REVOKE ALL ON FUNCTION public.fn_crm_kanban_config_obter(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_crm_kanban_config_obter(uuid) TO authenticated, service_role;
