-- Admin › Acessos · chamado #14622 (agência piloto da P&M) — convite duplicado.
-- Diagnóstico (RD-38): na empresa piloto há 2 convites PENDENTES para o MESMO e-mail criados no mesmo dia; no banco
-- inteiro, 5 grupos (11 convites) pendentes repetidos por empresa + e-mail. Causa: fn_acessos_convidar_pessoa sempre
-- criava convite NOVO quando o e-mail ainda não tinha conta.
-- Correção: se já existe convite pendente (não usado e não cancelado) para a mesma empresa + e-mail (sem diferenciar
-- maiúsculas), a função REAPROVEITA esse convite: renova a validade (14 dias), atualiza áreas/função/nível/código de
-- vendedor/plantas/horário e reenvia o e-mail — devolve acao = 'convite_reenviado'. O link (código) continua o mesmo,
-- então um e-mail anterior também segue valendo. Uma trava por empresa+e-mail (pg_advisory_xact_lock) impede que dois
-- cliques simultâneos criem dois convites.
-- Índice único parcial (company_id, lower(email)) dos pendentes: SÓ é criado se hoje NÃO houver duplicados. Esta
-- migration NÃO apaga nem cancela convite nenhum: os duplicados existentes são resolvidos pela TELA (Cancelar convite,
-- PR #8266), por quem gere a empresa; até lá vale a guarda na função. Depois da limpeza, uma migration curta cria o índice.
-- Depende da PR #8266 (invites.cancelado_em). O ADD COLUMN IF NOT EXISTS abaixo é o MESMO da #8266 (idempotente), só
-- para esta função não depender da ordem de publicação.
-- Corpo da função = definição VIVA (pg_get_functiondef em 09/12) + o bloco de reaproveitamento; o resto é idêntico.

ALTER TABLE public.invites ADD COLUMN IF NOT EXISTS cancelado_em timestamptz;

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
  v_link text; v_mail jsonb; v_empresa text; v_reenvio boolean := false; v_outros int := 0;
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
    -- #14622: um convite pendente por empresa + e-mail. A trava serializa dois cliques simultâneos no mesmo e-mail.
    PERFORM pg_advisory_xact_lock(hashtextextended('convite:' || p_company_id::text || ':' || v_email, 0));
    SELECT id, invite_code INTO v_invite_id, v_code
      FROM invites
     WHERE company_id = p_company_id AND lower(btrim(email)) = v_email
       AND COALESCE(is_used, false) = false AND used_at IS NULL AND cancelado_em IS NULL
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE;

    IF v_invite_id IS NOT NULL THEN
      v_reenvio := true;
      -- quantos OUTROS pendentes repetidos ainda existem (sobra antiga, a limpar pela tela) — só informa, não mexe
      SELECT count(*) INTO v_outros FROM invites
       WHERE company_id = p_company_id AND lower(btrim(email)) = v_email AND id <> v_invite_id
         AND COALESCE(is_used, false) = false AND used_at IS NULL AND cancelado_em IS NULL;
      UPDATE invites
         SET role = v_role, areas_liberadas = p_areas, plantas = p_plantas, horario = p_horario, client_role = v_papel,
             papel_slug = NULLIF(btrim(COALESCE(p_papel_slug,'')),''), vendedor_codigo = NULLIF(btrim(COALESCE(p_vendedor_codigo,'')),''),
             expires_at = now() + interval '14 days'
       WHERE id = v_invite_id;
      INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
      VALUES ('invites','ACESSO_CONVITE_REENVIADO', v_invite_id::text, jsonb_build_object('company_id',p_company_id,'email',v_email,'role',v_role,'papel',v_papel,'papel_slug',p_papel_slug,'vendedor_codigo',p_vendedor_codigo,'outros_pendentes',v_outros), v_caller, now());
    ELSE
      v_code := replace(gen_random_uuid()::text, '-', '');
      INSERT INTO invites (company_id, email, role, invite_code, created_by, areas_liberadas, plantas, horario, client_role, papel_slug, vendedor_codigo, expires_at, is_used, created_at)
      VALUES (p_company_id, v_email, v_role, v_code, v_caller, p_areas, p_plantas, p_horario, v_papel, NULLIF(btrim(COALESCE(p_papel_slug,'')),''), NULLIF(btrim(COALESCE(p_vendedor_codigo,'')),''), now()+interval '14 days', false, now()) RETURNING id INTO v_invite_id;
      INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
      VALUES ('invites','ACESSO_CONVITE_CRIADO', v_invite_id::text, jsonb_build_object('company_id',p_company_id,'email',v_email,'role',v_role,'papel',v_papel,'papel_slug',p_papel_slug,'vendedor_codigo',p_vendedor_codigo), v_caller, now());
    END IF;

    v_link := COALESCE(NULLIF(rtrim(p_base_url,'/'),''),'') || '/convite?code=' || v_code;
    SELECT nome_fantasia INTO v_empresa FROM companies WHERE id = p_company_id;
    -- reenvio: chave de idempotência nova (senão o provedor descarta o e-mail repetido); o link é o mesmo
    v_mail := public.fn_enviar_email(v_email, 'convite',
      jsonb_build_object('nome', p_nome, 'empresa', v_empresa, 'link', v_link, 'company_id', p_company_id,
        'idempotency_key', CASE WHEN v_reenvio THEN v_code || '-r' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS') ELSE v_code END));

    RETURN jsonb_build_object('ok', true, 'acao', CASE WHEN v_reenvio THEN 'convite_reenviado' ELSE 'convidado' END,
      'invite_id', v_invite_id, 'invite_code', v_code,
      'link', '/convite?code='||v_code, 'email_enviado', COALESCE((v_mail->>'ok')::boolean, false), 'email_erro', v_mail->>'erro',
      'validade_ate', now() + interval '14 days', 'outros_pendentes', v_outros);
  END IF;
END; $function$;

REVOKE ALL ON FUNCTION public.fn_acessos_convidar_pessoa(uuid, text, text, text[], text, uuid[], jsonb, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acessos_convidar_pessoa(uuid, text, text, text[], text, uuid[], jsonb, text, text, text, text) TO authenticated, service_role;

-- Índice único parcial dos convites PENDENTES por empresa + e-mail — só se hoje não houver repetidos (nada é apagado).
DO $$
DECLARE v_dup int;
BEGIN
  SELECT count(*) INTO v_dup FROM (
    SELECT 1 FROM public.invites
     WHERE COALESCE(is_used, false) = false AND used_at IS NULL AND cancelado_em IS NULL
     GROUP BY company_id, lower(btrim(email)) HAVING count(*) > 1) d;
  IF v_dup = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_invites_pendente_empresa_email
      ON public.invites (company_id, lower(btrim(email)))
      WHERE COALESCE(is_used, false) = false AND used_at IS NULL AND cancelado_em IS NULL;
  ELSE
    RAISE NOTICE 'invites: % grupo(s) de convite pendente repetido — índice único adiado; a guarda da função vale. Limpe pela tela (Cancelar convite) e crie o índice numa migration seguinte.', v_dup;
  END IF;
END $$;
