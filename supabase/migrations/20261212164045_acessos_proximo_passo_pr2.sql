-- Admin › Acessos · "o sistema diz o próximo passo" — PR2 (CEO 09/12). Complementa a tela do PR1 com as AÇÕES:
--   5) Cancelar convite pendente (não apaga — trilha; expira na hora para não ser mais aceito).
--   6) Corrigir e-mail: convite pendente → cancela o antigo e cria um novo com o e-mail certo, COPIANDO tudo.
--   7) Link de primeiro acesso (token opaco, 7 dias, uso único) para a Situação 2 (tem conta e nunca entrou).
--   8) Bug conhecido: ao remover a pessoa, DESATIVAR o acesso de vendedor dela naquela empresa (recadastro reativa).
-- Tudo aditivo e idempotente. Funções SECURITY DEFINER com guarda fn_acessos_pode_gerir + autoria por auth.uid().
-- Nada é cravado para cliente nenhum; vale para todas as empresas/verticais.

-- ───────────────────────────────────────────────────────────────────────────────────────────────
-- 5) invites ganha a trilha de cancelamento (aditivo).
ALTER TABLE public.invites ADD COLUMN IF NOT EXISTS cancelado_em  timestamptz;
ALTER TABLE public.invites ADD COLUMN IF NOT EXISTS cancelado_por uuid;

-- Cancelar convite: marca cancelado (trilha) e EXPIRA na hora (expires_at=now()), então o fluxo de aceite
-- existente (fn_convite_aceitar/fn_convite_ler) já recusa por "expirado" — sem tocar o caminho de autenticação.
CREATE OR REPLACE FUNCTION public.fn_acessos_convite_cancelar(p_invite_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE v_caller uuid := auth.uid(); inv public.invites%ROWTYPE;
BEGIN
  SELECT * INTO inv FROM public.invites WHERE id = p_invite_id;
  IF inv.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Convite não encontrado.'); END IF;
  IF NOT public.fn_acessos_pode_gerir(inv.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem permissão para gerir acessos desta empresa.'); END IF;
  IF inv.is_used IS TRUE THEN RETURN jsonb_build_object('ok', false, 'erro', 'Este convite já foi aceito — não dá para cancelar.'); END IF;
  IF inv.cancelado_em IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'ja_cancelado', true); END IF;

  UPDATE public.invites SET cancelado_em = now(), cancelado_por = v_caller, expires_at = now() WHERE id = inv.id;
  INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
  VALUES ('invites','ACESSO_CONVITE_CANCELADO', inv.id::text,
    jsonb_build_object('company_id',inv.company_id,'email',inv.email), v_caller, now());
  RETURN jsonb_build_object('ok', true, 'acao', 'cancelado');
END; $function$;

-- 6) Corrigir o e-mail de um convite pendente: cancela o antigo e cria um novo com o e-mail certo, COPIANDO
-- áreas, função, plantas, horário, papel e código de vendedor. Um clique → volta um convite novo (SIT 1).
CREATE OR REPLACE FUNCTION public.fn_acessos_convite_corrigir_email(p_invite_id uuid, p_email_novo text, p_base_url text DEFAULT NULL)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid(); inv public.invites%ROWTYPE;
  v_email text := lower(btrim(coalesce(p_email_novo,''))); v_code text; v_new uuid; v_link text; v_empresa text; v_mail jsonb;
BEGIN
  SELECT * INTO inv FROM public.invites WHERE id = p_invite_id;
  IF inv.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Convite não encontrado.'); END IF;
  IF NOT public.fn_acessos_pode_gerir(inv.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem permissão para gerir acessos desta empresa.'); END IF;
  IF inv.is_used IS TRUE THEN RETURN jsonb_build_object('ok', false, 'erro', 'Este convite já foi aceito.'); END IF;
  IF v_email = '' OR position('@' in v_email) = 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe um e-mail válido.'); END IF;
  IF v_email = lower(btrim(coalesce(inv.email,''))) THEN RETURN jsonb_build_object('ok', false, 'erro', 'O e-mail é o mesmo — nada a corrigir.'); END IF;

  -- cancela o antigo (trilha + expira na hora)
  UPDATE public.invites SET cancelado_em = now(), cancelado_por = v_caller, expires_at = now() WHERE id = inv.id;

  -- cria o novo COPIANDO tudo, com o e-mail certo e código/validade novos
  v_code := replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.invites (company_id, email, role, invite_code, created_by, areas_liberadas, plantas, horario,
    client_role, papel_slug, vendedor_codigo, group_id, org_id, expires_at, is_used, created_at)
  VALUES (inv.company_id, v_email, inv.role, v_code, v_caller, inv.areas_liberadas, inv.plantas, inv.horario,
    inv.client_role, inv.papel_slug, inv.vendedor_codigo, inv.group_id, inv.org_id, now()+interval '14 days', false, now())
  RETURNING id INTO v_new;

  INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
  VALUES ('invites','ACESSO_CONVITE_EMAIL_CORRIGIDO', v_new::text,
    jsonb_build_object('company_id',inv.company_id,'de',inv.email,'para',v_email,'origem_invite',inv.id), v_caller, now());

  v_link := COALESCE(NULLIF(rtrim(p_base_url,'/'),''),'') || '/convite?code=' || v_code;
  SELECT nome_fantasia INTO v_empresa FROM companies WHERE id = inv.company_id;
  v_mail := public.fn_enviar_email(v_email, 'convite',
    jsonb_build_object('nome', NULL, 'empresa', v_empresa, 'link', v_link, 'idempotency_key', v_code, 'company_id', inv.company_id));

  RETURN jsonb_build_object('ok', true, 'acao','corrigido', 'invite_id', v_new, 'invite_code', v_code,
    'link', '/convite?code='||v_code, 'email_enviado', COALESCE((v_mail->>'ok')::boolean, false));
END; $function$;

-- ───────────────────────────────────────────────────────────────────────────────────────────────
-- 7) Link de primeiro acesso — token opaco, uso único, 7 dias; só vale se a conta AINDA não entrou.
CREATE TABLE IF NOT EXISTS public.acesso_primeiro_acesso_token (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token       text NOT NULL UNIQUE,
  user_id     uuid NOT NULL,
  company_id  uuid NOT NULL,
  criado_por  uuid,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  expira_em   timestamptz NOT NULL DEFAULT now() + interval '7 days',
  usado_em    timestamptz
);
CREATE INDEX IF NOT EXISTS ix_primeiro_acesso_token_user ON public.acesso_primeiro_acesso_token (user_id, company_id);
-- Só a conexão de serviço enxerga/escreve (dado sensível de acesso). RLS ligada e SEM policies → anon/authenticated não leem.
ALTER TABLE public.acesso_primeiro_acesso_token ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.acesso_primeiro_acesso_token FROM anon;
REVOKE ALL ON TABLE public.acesso_primeiro_acesso_token FROM authenticated;
GRANT ALL ON TABLE public.acesso_primeiro_acesso_token TO service_role;

-- Cria o token (o master gera; a rota /primeiro-acesso consome). Só se a pessoa é da empresa e NUNCA entrou.
CREATE OR REPLACE FUNCTION public.fn_acessos_primeiro_acesso_criar(p_user_id uuid, p_company_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE v_caller uuid := auth.uid(); v_token text; v_ja timestamptz;
BEGIN
  IF NOT public.fn_acessos_pode_gerir(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem permissão para gerir acessos desta empresa.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM user_companies WHERE user_id = p_user_id AND company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Pessoa não pertence a esta empresa.'); END IF;
  SELECT last_sign_in_at INTO v_ja FROM auth.users WHERE id = p_user_id;
  IF v_ja IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Esta pessoa já entrou pelo menos uma vez — mande o e-mail de senha nova, não o link de primeiro acesso.'); END IF;

  v_token := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  INSERT INTO public.acesso_primeiro_acesso_token (token, user_id, company_id, criado_por)
  VALUES (v_token, p_user_id, p_company_id, v_caller);
  INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
  VALUES ('acesso_primeiro_acesso_token','ACESSO_PRIMEIRO_LINK_CRIADO', p_user_id::text,
    jsonb_build_object('company_id',p_company_id), v_caller, now());
  RETURN jsonb_build_object('ok', true, 'token', v_token);
END; $function$;

-- ───────────────────────────────────────────────────────────────────────────────────────────────
-- 8) Remover a pessoa também DESATIVA o acesso de vendedor dela naquela empresa (o recadastro reativa pelo
--    fn_com_vendedor_acesso_salvar). Antes ficava "preso" e o código continuava ligado a quem saiu.
CREATE OR REPLACE FUNCTION public.fn_acessos_remover_pessoa(p_company_id uuid, p_user_id uuid, p_modo text DEFAULT 'desvincular'::text)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_modo text := lower(btrim(coalesce(p_modo,'desvincular')));
  v_alvo_owner boolean;
  v_owners_ativos int;
BEGIN
  IF NOT public.fn_acessos_pode_gerir(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem permissão para gerir acessos desta empresa.');
  END IF;
  IF v_modo NOT IN ('desvincular','inativar') THEN v_modo := 'desvincular'; END IF;
  IF NOT EXISTS (SELECT 1 FROM user_companies WHERE user_id=p_user_id AND company_id=p_company_id)
     AND NOT EXISTS (SELECT 1 FROM tenant_user_roles WHERE user_id=p_user_id AND company_id=p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Usuário não pertence a esta empresa.');
  END IF;

  v_alvo_owner := EXISTS (SELECT 1 FROM tenant_user_roles WHERE user_id=p_user_id AND company_id=p_company_id AND role='CLIENT_OWNER' AND is_active=true);
  IF v_alvo_owner THEN
    SELECT count(*) INTO v_owners_ativos FROM tenant_user_roles
     WHERE company_id=p_company_id AND role='CLIENT_OWNER' AND is_active=true;
    IF v_owners_ativos <= 1 THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Não é possível remover o ÚLTIMO master da empresa. Defina outro master antes.');
    END IF;
  END IF;

  -- NOVO (CEO 09/12): desliga o acesso de vendedor da pessoa nesta empresa (recadastro reativa).
  UPDATE public.com_vendedor_acesso SET ativo=false, atualizado_em=now(), atualizado_por=v_caller
   WHERE company_id=p_company_id AND user_id=p_user_id AND ativo IS DISTINCT FROM false;

  IF v_modo = 'inativar' THEN
    UPDATE tenant_user_roles SET is_active=false, assigned_by=v_caller, assigned_at=now()
     WHERE user_id=p_user_id AND company_id=p_company_id;
    INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
    VALUES ('tenant_user_roles','ACESSO_INATIVADO', p_user_id::text,
      jsonb_build_object('company_id',p_company_id), v_caller, now());
    RETURN jsonb_build_object('ok', true, 'acao', 'inativado');
  ELSE
    DELETE FROM user_companies WHERE user_id=p_user_id AND company_id=p_company_id;
    UPDATE tenant_user_roles SET is_active=false, assigned_by=v_caller, assigned_at=now()
     WHERE user_id=p_user_id AND company_id=p_company_id;
    DELETE FROM user_plantas WHERE user_id=p_user_id AND company_id=p_company_id;
    INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
    VALUES ('user_companies','ACESSO_DESVINCULADO', p_user_id::text,
      jsonb_build_object('company_id',p_company_id), v_caller, now());
    RETURN jsonb_build_object('ok', true, 'acao', 'desvinculado');
  END IF;
END; $function$;

-- ───────────────────────────────────────────────────────────────────────────────────────────────
-- Guardas das funções SECURITY DEFINER (check_fn_guards): nunca anon; execução pra authenticated/service_role.
REVOKE ALL ON FUNCTION public.fn_acessos_convite_cancelar(uuid)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_acessos_convite_corrigir_email(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_acessos_primeiro_acesso_criar(uuid, uuid)   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_acessos_remover_pessoa(uuid, uuid, text)     FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acessos_convite_cancelar(uuid)              TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_acessos_convite_corrigir_email(uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_acessos_primeiro_acesso_criar(uuid, uuid)   TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_acessos_remover_pessoa(uuid, uuid, text)     TO authenticated, service_role;

-- ───────────────────────────────────────────────────────────────────────────────────────────────
-- RD-95: "?" do campo novo "Corrigir e-mail" (chave usada por <AjudaCampo chave="acessos.corrigir_email">).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status, atualizado_em, criado_em)
VALUES ('acessos.corrigir_email', '/dashboard/admin/acessos', 'pessoa', 'Corrigir e-mail',
  'Digite o e-mail certo da pessoa.',
  'Quando o e-mail foi digitado errado: no convite pendente, cancela o antigo e cria um novo já com o e-mail certo (copiando áreas, função, plantas, horário e código). Em quem tem conta e nunca entrou, troca o e-mail de login.',
  'maria.silva@empresa.com.br',
  'Trocar por um e-mail que já é de outra conta — nesse caso o sistema avisa e oferece vincular a conta existente.',
  NULL, 14, 1, 'publicado', now(), now())
ON CONFLICT (chave) DO UPDATE SET rotulo=EXCLUDED.rotulo, o_que_preencher=EXCLUDED.o_que_preencher,
  para_que_serve=EXCLUDED.para_que_serve, exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, atualizado_em=now();
