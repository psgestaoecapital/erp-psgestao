-- Cadastrar vendedor em UM passo (Frioeste, CEO 02/12). Hoje o código do vendedor só é escolhido depois que a pessoa
-- aceita o convite (2 etapas). Agora o convite GUARDA o papel e o código, e a função + o código são aplicados sozinhos
-- quando a pessoa aceita. Tudo aditivo e à prova de falha (o bloco novo nunca derruba o provisionamento do convite).

-- 1) O convite carrega o papel real e o código do vendedor (aditivo).
ALTER TABLE public.invites ADD COLUMN IF NOT EXISTS papel_slug text;
ALTER TABLE public.invites ADD COLUMN IF NOT EXISTS vendedor_codigo text;

-- 2) convidar: aceita p_papel_slug e p_vendedor_codigo e os guarda no convite (caminho "convidado"). O caminho
-- "vinculado" (pessoa já tem login) segue idêntico — a tela aplica função + código com as RPCs com guarda.
DROP FUNCTION IF EXISTS public.fn_acessos_convidar_pessoa(uuid,text,text,text[],text,uuid[],jsonb,text,text);
CREATE OR REPLACE FUNCTION public.fn_acessos_convidar_pessoa(p_company_id uuid, p_email text, p_nome text DEFAULT NULL::text, p_areas text[] DEFAULT NULL::text[], p_role text DEFAULT 'viewer'::text, p_plantas uuid[] DEFAULT NULL::uuid[], p_horario jsonb DEFAULT NULL::jsonb, p_papel_gestao text DEFAULT 'CLIENT_VIEWER'::text, p_base_url text DEFAULT NULL::text, p_papel_slug text DEFAULT NULL::text, p_vendedor_codigo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_email text := lower(btrim(coalesce(p_email,''))); v_role text := lower(btrim(coalesce(p_role,'viewer')));
  v_papel text := upper(btrim(coalesce(p_papel_gestao,'CLIENT_VIEWER'))); v_caller uuid := auth.uid();
  v_caller_owner boolean; v_uid uuid; v_invite_id uuid; v_code text; v_contratadas text[]; v_bad text[];
  v_link text; v_mail jsonb; v_empresa text;
BEGIN
  IF NOT public.fn_acessos_pode_gerir(p_company_id) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Sem permissão para gerir acessos desta empresa.'); END IF;
  PERFORM public.fn_acessos_areas_obrigatorias(p_areas, false);
  IF v_email = '' OR position('@' in v_email) = 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe um e-mail válido.'); END IF;
  IF v_papel NOT IN ('CLIENT_OWNER','CLIENT_MANAGER','CLIENT_OPERATOR','CLIENT_VIEWER') THEN v_papel := 'CLIENT_VIEWER'; END IF;
  v_caller_owner := EXISTS (SELECT 1 FROM tenant_user_roles WHERE user_id=v_caller AND company_id=p_company_id AND role='CLIENT_OWNER' AND is_active=true)
                 OR EXISTS (SELECT 1 FROM users WHERE id=v_caller AND system_role IN ('PS_ADMIN','PS_ADMIN_CVM'));
  IF v_papel='CLIENT_OWNER' AND NOT v_caller_owner THEN RETURN jsonb_build_object('ok', false, 'erro', 'Só um master pode conceder o papel de master.'); END IF;
  IF v_role IN ('adm','admin','acesso_total','ps_admin','adm_investimentos') OR public.fn_role_to_nivel(v_role)='administrador' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Nível não permitido (sem escalação para admin).'); END IF;

  SELECT array_agg(area_slug) INTO v_contratadas FROM fn_empresa_areas_status(p_company_id) WHERE habilitada;
  IF p_areas IS NOT NULL THEN
    SELECT array_agg(a) INTO v_bad FROM unnest(p_areas) a WHERE a <> ALL(COALESCE(v_contratadas,'{}'));
    IF v_bad IS NOT NULL AND cardinality(v_bad) > 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Área(s) não contratada(s): '||array_to_string(v_bad,', ')); END IF;
  END IF;
  IF p_plantas IS NOT NULL AND cardinality(p_plantas) > 0 THEN
    IF EXISTS (SELECT 1 FROM unnest(p_plantas) pid WHERE NOT EXISTS (SELECT 1 FROM industrial_plants ip WHERE ip.id=pid AND ip.company_id=p_company_id)) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Planta(s) não pertencem a esta empresa.'); END IF;
  END IF;

  -- Código de vendedor: se informado, precisa existir (equipe OU com venda nos últimos 90 dias) e não estar com
  -- outra pessoa ativa — recusa cedo, com o motivo (um passo: nada de "escolha o código depois").
  IF NULLIF(btrim(COALESCE(p_vendedor_codigo,'')),'') IS NOT NULL THEN
    IF NOT (EXISTS (SELECT 1 FROM public.fn_com_equipe(p_company_id) e WHERE e.codigo = p_vendedor_codigo)
         OR EXISTS (SELECT 1 FROM public.bi_comercial_venda_item_mv m WHERE m.company_id = p_company_id AND m.vendedor = p_vendedor_codigo AND m.dia >= current_date - 90)) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Código do vendedor não existe nesta empresa.'); END IF;
    IF EXISTS (SELECT 1 FROM public.com_vendedor_acesso a WHERE a.company_id = p_company_id AND a.codigo = p_vendedor_codigo AND a.ativo
               AND a.user_id IS DISTINCT FROM (SELECT id FROM users WHERE lower(email)=v_email LIMIT 1)) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Este código já é de outra pessoa ativa. Troque o código ou retire o acesso atual antes.'); END IF;
  END IF;

  SELECT id INTO v_uid FROM users WHERE lower(email)=v_email LIMIT 1;

  IF v_uid IS NOT NULL THEN
    INSERT INTO user_companies (user_id, company_id, role, created_at) VALUES (v_uid, p_company_id, v_role, now())
      ON CONFLICT (user_id, company_id) DO UPDATE SET role=EXCLUDED.role;
    INSERT INTO tenant_user_roles (user_id, company_id, role, is_active, assigned_by, assigned_at, observacao)
      VALUES (v_uid, p_company_id, v_papel, true, v_caller, now(), 'Vinculado via Acessos')
      ON CONFLICT (user_id, company_id) DO UPDATE SET role=EXCLUDED.role, is_active=true, assigned_by=v_caller, assigned_at=now();
    IF p_areas IS NOT NULL AND cardinality(p_areas) > 0 THEN
      INSERT INTO user_areas_allowed (user_id, areas_allowed, restricted, motivo, granted_by, granted_at, updated_at)
        VALUES (v_uid, p_areas, true, 'Concedido via Acessos', v_caller, now(), now())
        ON CONFLICT (user_id) DO UPDATE SET areas_allowed=EXCLUDED.areas_allowed, restricted=true, granted_by=v_caller, updated_at=now();
    END IF;
    IF p_plantas IS NOT NULL AND cardinality(p_plantas) > 0 THEN
      DELETE FROM user_plantas WHERE user_id=v_uid AND company_id=p_company_id;
      INSERT INTO user_plantas (user_id, plant_id, company_id) SELECT v_uid, pid, p_company_id FROM unnest(p_plantas) pid ON CONFLICT (user_id, plant_id) DO NOTHING;
    END IF;
    IF p_horario IS NOT NULL AND p_horario <> 'null'::jsonb THEN
      INSERT INTO user_horario_acesso (user_id, company_id, dias_semana, hora_inicio, hora_fim, timezone, ativo, updated_at)
      VALUES (v_uid, p_company_id,
        COALESCE((SELECT array_agg((x)::int) FROM jsonb_array_elements_text(COALESCE(p_horario->'dias_semana','[]'::jsonb)) x),'{}'),
        NULLIF(p_horario->>'hora_inicio','')::time, NULLIF(p_horario->>'hora_fim','')::time,
        COALESCE(NULLIF(p_horario->>'timezone',''),'America/Sao_Paulo'), COALESCE((p_horario->>'ativo')::boolean,true), now())
      ON CONFLICT (user_id, company_id) DO UPDATE SET dias_semana=EXCLUDED.dias_semana, hora_inicio=EXCLUDED.hora_inicio,
        hora_fim=EXCLUDED.hora_fim, timezone=EXCLUDED.timezone, ativo=EXCLUDED.ativo, updated_at=now();
    END IF;

    PERFORM public.fn_provisionar_user_scope(v_uid, p_company_id, v_role, p_areas);

    INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
    VALUES ('tenant_user_roles','ACESSO_VINCULO_DIRETO', v_uid::text, jsonb_build_object('company_id',p_company_id,'role',v_role,'papel',v_papel,'areas',p_areas), v_caller, now());
    RETURN jsonb_build_object('ok', true, 'acao','vinculado', 'user_id', v_uid);
  ELSE
    v_code := replace(gen_random_uuid()::text, '-', '');
    INSERT INTO invites (company_id, email, role, invite_code, created_by, areas_liberadas, plantas, horario, client_role, papel_slug, vendedor_codigo, expires_at, is_used, created_at)
    VALUES (p_company_id, v_email, v_role, v_code, v_caller, p_areas, p_plantas, p_horario, v_papel, NULLIF(btrim(COALESCE(p_papel_slug,'')),''), NULLIF(btrim(COALESCE(p_vendedor_codigo,'')),''), now()+interval '14 days', false, now()) RETURNING id INTO v_invite_id;
    INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
    VALUES ('invites','ACESSO_CONVITE_CRIADO', v_invite_id::text, jsonb_build_object('company_id',p_company_id,'email',v_email,'role',v_role,'papel',v_papel,'papel_slug',p_papel_slug,'vendedor_codigo',p_vendedor_codigo), v_caller, now());

    v_link := COALESCE(NULLIF(rtrim(p_base_url,'/'),''),'') || '/convite?code=' || v_code;
    SELECT nome_fantasia INTO v_empresa FROM companies WHERE id = p_company_id;
    v_mail := public.fn_enviar_email(v_email, 'convite',
      jsonb_build_object('nome', p_nome, 'empresa', v_empresa, 'link', v_link, 'idempotency_key', v_code, 'company_id', p_company_id));

    RETURN jsonb_build_object('ok', true, 'acao','convidado', 'invite_id', v_invite_id, 'invite_code', v_code,
      'link', '/convite?code='||v_code, 'email_enviado', COALESCE((v_mail->>'ok')::boolean, false), 'email_erro', v_mail->>'erro');
  END IF;
END; $function$;
REVOKE ALL ON FUNCTION public.fn_acessos_convidar_pessoa(uuid,text,text,text[],text,uuid[],jsonb,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acessos_convidar_pessoa(uuid,text,text,text[],text,uuid[],jsonb,text,text,text,text) TO authenticated, service_role;

-- 3) Ao ACEITAR o convite, aplica sozinho a função (user_scope.papel_slug) e o código do vendedor. Bloco aditivo e
-- à prova de falha: se algo der errado aqui, registra e segue — o provisionamento básico do convite não é derrubado
-- (no pior caso cai no fluxo antigo de ajustar depois, nunca deixa a pessoa sem acesso).
-- ci-sem-guarda: fn_provisionar_acesso_por_invite — função de PROVISIONAMENTO chamada pelo gatilho quando o usuário
-- convidado aceita (não é chamada interativa). A autorização já foi feita quando o admin criou o convite
-- (fn_acessos_convidar_pessoa confere fn_acessos_pode_gerir); aqui só se age sobre inv.company_id do próprio convite.
CREATE OR REPLACE FUNCTION public.fn_provisionar_acesso_por_invite(p_invite_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  inv invites%ROWTYPE; v_areas text[]; v_client_role text; v_full_name text; v_email text; v_restringir boolean := true;
BEGIN
  SELECT * INTO inv FROM invites WHERE id = p_invite_id;
  IF inv.id IS NULL OR inv.used_by IS NULL OR inv.company_id IS NULL THEN RETURN; END IF;

  SELECT au.email, COALESCE(au.raw_user_meta_data->>'full_name', au.raw_user_meta_data->>'name')
    INTO v_email, v_full_name FROM auth.users au WHERE au.id = inv.used_by;
  v_email := COALESCE(v_email, inv.email);
  v_full_name := COALESCE(v_full_name, split_part(COALESCE(v_email,'usuario@local'),'@',1));

  INSERT INTO public.users (id, email, full_name, role, is_active, created_at)
  VALUES (inv.used_by, v_email, v_full_name,
    CASE WHEN inv.role IN ('adm','admin','acesso_total') THEN 'socio'
      WHEN inv.role IN ('adm_investimentos','socio','diretor_industrial','gerente_planta','financeiro','comercial','supervisor','coordenador','operacional','consultor','conselheiro','visualizador','operador_bpo','supervisor_bpo','gestor_mfo','analista','cliente_pf','compliance','contador','dev','wealth_advisor','viewer') THEN inv.role
      ELSE 'viewer' END, true, now())
  ON CONFLICT (id) DO UPDATE SET email = COALESCE(EXCLUDED.email, public.users.email), full_name = COALESCE(public.users.full_name, EXCLUDED.full_name), is_active = true;

  v_client_role := COALESCE(NULLIF(inv.client_role,''), public.fn_map_invite_role_to_client_role(inv.role));
  INSERT INTO tenant_user_roles (user_id, company_id, role, is_active, assigned_by, assigned_at, observacao)
  VALUES (inv.used_by, inv.company_id, v_client_role, true, inv.created_by, now(), 'Convite '||inv.invite_code)
  ON CONFLICT (user_id, company_id) DO UPDATE SET role = EXCLUDED.role, is_active = true;

  INSERT INTO user_companies (user_id, company_id, role, created_at)
  VALUES (inv.used_by, inv.company_id, COALESCE(inv.role,'geral'), now())
  ON CONFLICT (user_id, company_id) DO UPDATE SET role = EXCLUDED.role;

  IF inv.group_id IS NOT NULL THEN
    INSERT INTO tenant_user_roles (user_id, company_id, role, is_active, assigned_by, assigned_at)
    SELECT inv.used_by, ch.company_id, v_client_role, true, inv.created_by, now()
    FROM company_hierarchy ch WHERE ch.parent_id = inv.group_id OR ch.id = inv.group_id
    ON CONFLICT (user_id, company_id) DO NOTHING;
  END IF;

  IF inv.areas_liberadas IS NOT NULL AND array_length(inv.areas_liberadas,1) > 0 THEN
    v_restringir := true;
    SELECT array_agg(s.area_slug) INTO v_areas FROM fn_empresa_areas_status(inv.company_id) s WHERE s.habilitada AND s.area_slug = ANY(inv.areas_liberadas);
  ELSIF v_client_role = 'CLIENT_OWNER' THEN
    v_restringir := false;
    SELECT array_agg(s.area_slug) INTO v_areas FROM fn_empresa_areas_status(inv.company_id) s WHERE s.habilitada;
  END IF;

  IF v_areas IS NOT NULL AND array_length(v_areas,1) > 0 THEN
    INSERT INTO user_areas_allowed (user_id, areas_allowed, restricted, motivo, granted_by, granted_at)
    VALUES (inv.used_by, v_areas, v_restringir, 'Provisionado via convite', inv.created_by, now())
    ON CONFLICT (user_id) DO UPDATE SET areas_allowed = EXCLUDED.areas_allowed, restricted = EXCLUDED.restricted, motivo = EXCLUDED.motivo, granted_by = EXCLUDED.granted_by, updated_at = now();
  END IF;

  IF inv.plantas IS NOT NULL AND array_length(inv.plantas,1) > 0 THEN
    DELETE FROM user_plantas WHERE user_id = inv.used_by AND company_id = inv.company_id;
    INSERT INTO user_plantas (user_id, plant_id, company_id)
    SELECT inv.used_by, pid, inv.company_id FROM unnest(inv.plantas) pid
    WHERE EXISTS (SELECT 1 FROM industrial_plants ip WHERE ip.id = pid AND ip.company_id = inv.company_id)
    ON CONFLICT (user_id, plant_id) DO NOTHING;
  END IF;

  IF inv.horario IS NOT NULL AND inv.horario <> 'null'::jsonb THEN
    INSERT INTO user_horario_acesso (user_id, company_id, dias_semana, hora_inicio, hora_fim, timezone, ativo, updated_at)
    VALUES (inv.used_by, inv.company_id,
      COALESCE((SELECT array_agg((x)::int) FROM jsonb_array_elements_text(COALESCE(inv.horario->'dias_semana','[]'::jsonb)) x),'{}'),
      NULLIF(inv.horario->>'hora_inicio','')::time, NULLIF(inv.horario->>'hora_fim','')::time,
      COALESCE(NULLIF(inv.horario->>'timezone',''),'America/Sao_Paulo'), COALESCE((inv.horario->>'ativo')::boolean,true), now())
    ON CONFLICT (user_id, company_id) DO UPDATE SET dias_semana = EXCLUDED.dias_semana, hora_inicio = EXCLUDED.hora_inicio, hora_fim = EXCLUDED.hora_fim, timezone = EXCLUDED.timezone, ativo = EXCLUDED.ativo, updated_at = now();
  END IF;

  -- NOVO (um passo): função real (user_scope.papel_slug) e código do vendedor aplicados do convite.
  BEGIN
    IF NULLIF(btrim(COALESCE(inv.papel_slug,'')),'') IS NOT NULL THEN
      PERFORM public.fn_provisionar_user_scope(inv.used_by, inv.company_id, inv.role, inv.areas_liberadas);
      UPDATE public.user_scope SET papel_slug = inv.papel_slug WHERE user_id = inv.used_by AND company_id = inv.company_id;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
    VALUES ('invites','PROVISION_PAPEL_FALHOU', inv.id::text, jsonb_build_object('papel_slug',inv.papel_slug,'erro',SQLERRM), inv.used_by, now());
  END;
  BEGIN
    IF NULLIF(btrim(COALESCE(inv.vendedor_codigo,'')),'') IS NOT NULL THEN
      INSERT INTO public.com_vendedor_acesso (company_id, user_id, codigo, ativo, criado_por, atualizado_por)
      VALUES (inv.company_id, inv.used_by, inv.vendedor_codigo, true, inv.created_by, inv.created_by)
      ON CONFLICT (company_id, user_id) DO UPDATE SET codigo = EXCLUDED.codigo, ativo = true, atualizado_em = now(), atualizado_por = inv.created_by;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
    VALUES ('invites','PROVISION_CODIGO_FALHOU', inv.id::text, jsonb_build_object('vendedor_codigo',inv.vendedor_codigo,'erro',SQLERRM), inv.used_by, now());
  END;

  INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
  VALUES ('tenant_user_roles','PROVISION_VIA_INVITE',inv.id::text,
    jsonb_build_object('user_id',inv.used_by,'company_id',inv.company_id,'invite_role',inv.role,'client_role',v_client_role,'areas',v_areas,'restringir',v_restringir,'papel_slug',inv.papel_slug,'vendedor_codigo',inv.vendedor_codigo),
    inv.created_by, now());
END;
$function$;
-- Superfície mínima: função de PROVISIONAMENTO chamada SÓ pelo gatilho (fn_invite_consumido_criar_vinculo,
-- SECURITY DEFINER) quando o convite é consumido — nunca interativa e sem conferir o chamador. Não deixamos
-- usuário logado executá-la direto (evita provisionar acesso de um convite arbitrário). Só service_role.
REVOKE ALL ON FUNCTION public.fn_provisionar_acesso_por_invite(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_provisionar_acesso_por_invite(uuid) TO service_role;

-- 4) Trocar o código de um convite pendente (só dono/gerente/admin). Valida o código como o convidar.
CREATE OR REPLACE FUNCTION public.fn_acessos_convite_trocar_codigo(p_invite_id uuid, p_codigo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_cod text := NULLIF(btrim(COALESCE(p_codigo,'')),'');
BEGIN
  SELECT company_id INTO v_company FROM public.invites WHERE id = p_invite_id AND is_used = false;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'convite_invalido'); END IF;
  IF NOT public.fn_acessos_pode_gerir(v_company) THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_cod IS NOT NULL AND NOT (EXISTS (SELECT 1 FROM public.fn_com_equipe(v_company) e WHERE e.codigo = v_cod)
       OR EXISTS (SELECT 1 FROM public.bi_comercial_venda_item_mv m WHERE m.company_id = v_company AND m.vendedor = v_cod AND m.dia >= current_date - 90)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'codigo_inexistente');
  END IF;
  UPDATE public.invites SET vendedor_codigo = v_cod WHERE id = p_invite_id;
  RETURN jsonb_build_object('ok', true, 'vendedor_codigo', v_cod);
END $function$;
REVOKE ALL ON FUNCTION public.fn_acessos_convite_trocar_codigo(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acessos_convite_trocar_codigo(uuid,text) TO authenticated, service_role;
