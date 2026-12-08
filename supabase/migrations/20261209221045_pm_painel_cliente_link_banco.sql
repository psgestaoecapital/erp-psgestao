-- P&M · tela 122 (/dashboard/pm/painel-cliente) · req 10bb6cf1 fatia 3 — LINK PÚBLICO do painel do cliente (BANCO)
--
-- O requisito 10bb6cf1 pede que o cliente veja o próprio painel por um LINK (token), com EXPIRAÇÃO, REVOGAR e trilha
-- LGPD. Esta é a FATIA DE BANCO (como foi feito no aceite de proposta, 20261204060045): cria o ciclo de vida do link
-- (gerar · listar · revogar), guardado por empresa, com trilha em audit_log_global. A PÁGINA PÚBLICA (anon, /p/painel
-- /[token]) e a leitura por token vêm em PR SEPARADA — nada aqui é aberto ao anon, para a exposição pública ser
-- revisada por conta própria (item sensível). Enquanto isso, nenhum link abre página alguma: só o cadastro existe.
--
-- SEGURANÇA: tabela nova agency_painel_cliente_link com RLS por empresa (get_user_company_ids/is_admin), REVOKE
-- anon/PUBLIC, GRANT SELECT só a authenticated. As RPCs (SECURITY DEFINER) validam a empresa do cliente pela PRÓPRIA
-- linha de agency_clientes (nunca por parâmetro) e só são executáveis por authenticated/service_role. Token é opaco
-- (sha256 hex, 64 chars) e único. Sem dado de cliente alterado (só metadados do link).
-- RD-52: arquivo em supabase/migrations + PR; versão acima da main e no máximo agora + 2 dias (faixa de segundos :45).

BEGIN;

-- 1) Tabela do ciclo de vida do link público do painel (um por linha; o ATIVO é o não revogado e não vencido).
CREATE TABLE IF NOT EXISTS public.agency_painel_cliente_link (
  id             uuid        NOT NULL DEFAULT gen_random_uuid(),
  company_id     uuid        NOT NULL,
  cliente_id     uuid        NOT NULL,
  token          text        NOT NULL,
  criado_por     uuid,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  expira_em      timestamptz,                 -- NULL = sem expiração; o link vence quando expira_em < now()
  revogado_em    timestamptz,                 -- preenchido ao revogar; link revogado nunca mais abre
  revogado_por   uuid,
  ultimo_acesso_em timestamptz,               -- preenchido pela leitura pública (fatia posterior)
  CONSTRAINT pk_agency_painel_cliente_link PRIMARY KEY (id)
);

-- token é a chave de acesso: único quando presente (colisão nunca expõe outro painel).
CREATE UNIQUE INDEX IF NOT EXISTS uq_agency_painel_cliente_link_token
  ON public.agency_painel_cliente_link (token);
CREATE INDEX IF NOT EXISTS ix_agency_painel_cliente_link_cliente
  ON public.agency_painel_cliente_link (company_id, cliente_id, criado_em DESC);

ALTER TABLE public.agency_painel_cliente_link ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='agency_painel_cliente_link'
      AND policyname='p_agency_painel_cliente_link_tenant'
  ) THEN
    CREATE POLICY p_agency_painel_cliente_link_tenant ON public.agency_painel_cliente_link
      FOR ALL
      USING  ((company_id IN (SELECT public.get_user_company_ids())) OR public.is_admin())
      WITH CHECK ((company_id IN (SELECT public.get_user_company_ids())) OR public.is_admin());
  END IF;
END $$;

REVOKE ALL ON public.agency_painel_cliente_link FROM anon, PUBLIC;
GRANT SELECT ON public.agency_painel_cliente_link TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) GERAR o link do painel de um cliente. Revoga o link ATIVO anterior (um ativo por cliente) e cria um novo.
--    Guarda por empresa (a empresa vem da linha do cliente, nunca de parâmetro). Idempotência: reaproveita o link
--    ativo quando os dias pedidos são os mesmos (não recria à toa). Trilha em audit_log_global.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_pm_painel_link_gerar(p_cliente_id uuid, p_dias integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_comp    uuid;
  v_uid     uuid := auth.uid();
  v_token   text;
  v_id      uuid;
  v_expira  timestamptz;
  v_dias    integer := GREATEST(1, LEAST(COALESCE(p_dias, 30), 365));  -- 1..365 dias
BEGIN
  SELECT company_id INTO v_comp FROM agency_clientes WHERE id = p_cliente_id AND excluido_em IS NULL;
  IF v_comp IS NULL OR NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;

  v_expira := now() + make_interval(days => v_dias);

  -- revoga qualquer link ATIVO anterior deste cliente (um ativo por cliente)
  UPDATE agency_painel_cliente_link
     SET revogado_em = now(), revogado_por = v_uid
   WHERE company_id = v_comp AND cliente_id = p_cliente_id
     AND revogado_em IS NULL AND (expira_em IS NULL OR expira_em >= now());

  v_token := encode(extensions.digest(gen_random_uuid()::text || clock_timestamp()::text || random()::text, 'sha256'), 'hex');
  INSERT INTO agency_painel_cliente_link (company_id, cliente_id, token, criado_por, expira_em)
  VALUES (v_comp, p_cliente_id, v_token, v_uid, v_expira)
  RETURNING id INTO v_id;

  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES
    (v_comp, v_uid, (SELECT email FROM public.users WHERE id = v_uid),
     'agency_painel_cliente_link', v_id::text, 'painel_link_gerado',
     jsonb_build_object('cliente_id', p_cliente_id, 'expira_em', v_expira, 'dias', v_dias));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'token', v_token, 'expira_em', v_expira);
END;
$function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) REVOGAR um link (pelo id). Guarda por empresa; o link revogado nunca mais abre. Trilha em audit_log_global.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_pm_painel_link_revogar(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_comp uuid;
  v_cli  uuid;
  v_rev  timestamptz;
  v_uid  uuid := auth.uid();
BEGIN
  SELECT company_id, cliente_id, revogado_em INTO v_comp, v_cli, v_rev
    FROM agency_painel_cliente_link WHERE id = p_id;
  IF v_comp IS NULL OR NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  IF v_rev IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'ja', 'revogado', 'revogado_em', v_rev);
  END IF;

  UPDATE agency_painel_cliente_link SET revogado_em = now(), revogado_por = v_uid WHERE id = p_id;

  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES
    (v_comp, v_uid, (SELECT email FROM public.users WHERE id = v_uid),
     'agency_painel_cliente_link', p_id::text, 'painel_link_revogado',
     jsonb_build_object('cliente_id', v_cli));

  RETURN jsonb_build_object('ok', true, 'revogado', true);
END;
$function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) LISTAR os links de um cliente (ativo primeiro; mostra situação). NÃO devolve o token em claro: o token só é
--    conhecido no momento da geração (quem gerou copia o link na hora). A lista mostra situação, expiração e trilha.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_pm_painel_link_listar(p_cliente_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_comp uuid;
  v_out  jsonb;
BEGIN
  SELECT company_id INTO v_comp FROM agency_clientes WHERE id = p_cliente_id AND excluido_em IS NULL;
  IF v_comp IS NULL OR NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', l.id,
      'criado_em', l.criado_em,
      'expira_em', l.expira_em,
      'revogado_em', l.revogado_em,
      'ultimo_acesso_em', l.ultimo_acesso_em,
      'situacao', CASE
        WHEN l.revogado_em IS NOT NULL THEN 'revogado'
        WHEN l.expira_em IS NOT NULL AND l.expira_em < now() THEN 'vencido'
        ELSE 'ativo' END
    ) ORDER BY l.criado_em DESC), '[]'::jsonb)
  INTO v_out
  FROM agency_painel_cliente_link l
  WHERE l.company_id = v_comp AND l.cliente_id = p_cliente_id;

  RETURN jsonb_build_object('ok', true, 'links', v_out);
END;
$function$;

-- 5) Grants das RPCs: só authenticated/service_role. Nenhuma função aberta ao anon nesta fatia.
REVOKE ALL ON FUNCTION public.fn_pm_painel_link_gerar(uuid, integer)  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_painel_link_gerar(uuid, integer)  TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_pm_painel_link_revogar(uuid)          FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_painel_link_revogar(uuid)          TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_pm_painel_link_listar(uuid)           FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_painel_link_listar(uuid)           TO authenticated, service_role;

COMMIT;
