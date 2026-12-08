-- P&M · tela 123 (Social media) · req f556f98f · fatia 1 (BANCO) — SMARTLINK (link na bio) com seções e cliques
--
-- Requisito f556f98f: "Link na bio (SmartLink) com seções e rastreio de cliques" — uma página pública por link
-- com blocos de links agrupados em seções, e contagem de cliques por link (sem custo / sem integração paga).
--
-- Esta fatia (banco, só authenticated) cria a ESTRUTURA e o CRUD de gestão (criar a página, seções/itens,
-- editar, excluir — RD-98). A PÁGINA PÚBLICA (/p/bio/[slug]) e o incremento ANÔNIMO de cliques são fatia
-- própria (acesso anônimo = mudança sensível, entra com OK). A coluna `cliques` já nasce aqui (DEFAULT 0) para
-- a fatia pública só incrementar. Aditiva e idempotente. RLS por company_id, REVOKE anon/PUBLIC.

-- 1) Página SmartLink por empresa (slug público global) -----------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agency_smartlink (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  slug          text NOT NULL UNIQUE,
  titulo        text NOT NULL,
  descricao     text,
  cor_destaque  text,
  logo_url      text,
  ativo         boolean NOT NULL DEFAULT true,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agency_smartlink_slug_chk CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  CONSTRAINT agency_smartlink_cor_chk  CHECK (cor_destaque IS NULL OR cor_destaque ~ '^#[0-9a-fA-F]{6}$'),
  CONSTRAINT agency_smartlink_logo_chk CHECK (logo_url IS NULL OR logo_url ~* '^https?://[^[:space:]]{1,500}$'),
  CONSTRAINT agency_smartlink_titulo_chk CHECK (char_length(titulo) BETWEEN 1 AND 120),
  CONSTRAINT agency_smartlink_descricao_chk CHECK (descricao IS NULL OR char_length(descricao) <= 300)
);
CREATE INDEX IF NOT EXISTS ix_agency_smartlink_company ON public.agency_smartlink (company_id);

ALTER TABLE public.agency_smartlink ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_smartlink FROM anon, PUBLIC;
DROP POLICY IF EXISTS smartlink_sel ON public.agency_smartlink;
CREATE POLICY smartlink_sel ON public.agency_smartlink
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 2) Itens (links) da página, agrupados por seção (rótulo textual opcional) + contagem de cliques ------------
CREATE TABLE IF NOT EXISTS public.agency_smartlink_item (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  smartlink_id uuid NOT NULL REFERENCES public.agency_smartlink(id) ON DELETE CASCADE,
  company_id   uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  secao        text,
  rotulo       text NOT NULL,
  url          text NOT NULL,
  ordem        integer NOT NULL DEFAULT 0,
  ativo        boolean NOT NULL DEFAULT true,
  cliques      integer NOT NULL DEFAULT 0,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agency_smartlink_item_rotulo_chk CHECK (char_length(rotulo) BETWEEN 1 AND 80),
  CONSTRAINT agency_smartlink_item_secao_chk  CHECK (secao IS NULL OR char_length(secao) <= 60),
  CONSTRAINT agency_smartlink_item_url_chk    CHECK (url ~* '^https?://[^[:space:]]{1,2000}$'),
  CONSTRAINT agency_smartlink_item_cliques_chk CHECK (cliques >= 0)
);
CREATE INDEX IF NOT EXISTS ix_agency_smartlink_item_page ON public.agency_smartlink_item (smartlink_id, ordem);
CREATE INDEX IF NOT EXISTS ix_agency_smartlink_item_company ON public.agency_smartlink_item (company_id);

ALTER TABLE public.agency_smartlink_item ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_smartlink_item FROM anon, PUBLIC;
DROP POLICY IF EXISTS smartlink_item_sel ON public.agency_smartlink_item;
CREATE POLICY smartlink_item_sel ON public.agency_smartlink_item
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 3) LISTAR: páginas da empresa com seus itens (ordenados) --------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_smartlink_listar(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'titulo', p.titulo, 'descricao', p.descricao,
    'cor_destaque', p.cor_destaque, 'logo_url', p.logo_url, 'ativo', p.ativo,
    'criado_em', p.criado_em, 'atualizado_em', p.atualizado_em,
    'itens', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'secao', i.secao, 'rotulo', i.rotulo, 'url', i.url,
        'ordem', i.ordem, 'ativo', i.ativo, 'cliques', i.cliques
      ) ORDER BY i.ordem, i.criado_em)
      FROM public.agency_smartlink_item i WHERE i.smartlink_id = p.id
    ), '[]'::jsonb)
  ) ORDER BY p.criado_em DESC), '[]'::jsonb) INTO v_rows
  FROM public.agency_smartlink p
  WHERE p.company_id = p_company_id;

  RETURN jsonb_build_object('ok', true, 'paginas', v_rows);
END;
$function$;

-- 4) SALVAR página (cria/edita) — só membro da empresa ------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_smartlink_salvar(
  p_company_id uuid,
  p_titulo     text,
  p_slug       text,
  p_id         uuid DEFAULT NULL,
  p_descricao  text DEFAULT NULL,
  p_cor        text DEFAULT NULL,
  p_logo       text DEFAULT NULL,
  p_ativo      boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_tit  text := NULLIF(btrim(COALESCE(p_titulo, '')), '');
  v_slug text := lower(btrim(COALESCE(p_slug, '')));
  v_cor  text := NULLIF(btrim(COALESCE(p_cor, '')), '');
  v_logo text := NULLIF(btrim(COALESCE(p_logo, '')), '');
  v_desc text := NULLIF(btrim(COALESCE(p_descricao, '')), '');
  v_id   uuid;
  v_comp uuid;
BEGIN
  IF p_company_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio'); END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  IF v_tit IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_obrigatorio', 'mensagem', 'Dê um título para a página.');
  END IF;
  IF v_slug !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'slug_invalido',
      'mensagem', 'O endereço do link deve ter de 3 a 40 letras minúsculas, números ou hífen (ex.: minha-agencia).');
  END IF;
  IF v_cor IS NOT NULL AND v_cor !~ '^#[0-9a-fA-F]{6}$' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cor_invalida', 'mensagem', 'Use uma cor no formato #RRGGBB.');
  END IF;
  IF v_logo IS NOT NULL AND v_logo !~* '^https?://[^[:space:]]{1,500}$' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'logo_invalido', 'mensagem', 'O endereço da logo precisa começar com http:// ou https://.');
  END IF;
  -- slug único global (é a URL pública): não pode colidir com página de OUTRA linha
  IF EXISTS (SELECT 1 FROM public.agency_smartlink s WHERE s.slug = v_slug AND (p_id IS NULL OR s.id <> p_id)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'slug_em_uso', 'mensagem', 'Esse endereço já está em uso. Escolha outro.');
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.agency_smartlink (company_id, slug, titulo, descricao, cor_destaque, logo_url, ativo, criado_por)
    VALUES (p_company_id, v_slug, v_tit, v_desc, v_cor, v_logo, COALESCE(p_ativo, true), v_uid)
    RETURNING id INTO v_id;
  ELSE
    SELECT company_id INTO v_comp FROM public.agency_smartlink WHERE id = p_id;
    IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'pagina_nao_encontrada'); END IF;
    PERFORM public.fn_agency_assert(v_comp);  -- a página tem de ser da empresa do usuário
    UPDATE public.agency_smartlink
       SET slug = v_slug, titulo = v_tit, descricao = v_desc, cor_destaque = v_cor,
           logo_url = v_logo, ativo = COALESCE(p_ativo, true), atualizado_em = now()
     WHERE id = p_id
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'slug', v_slug);
END;
$function$;

-- 5) SALVAR item (link) — valida a página e a empresa -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_smartlink_item_salvar(
  p_smartlink_id uuid,
  p_rotulo       text,
  p_url          text,
  p_id           uuid DEFAULT NULL,
  p_secao        text DEFAULT NULL,
  p_ordem        integer DEFAULT 0,
  p_ativo        boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_comp uuid;
  v_rot  text := NULLIF(btrim(COALESCE(p_rotulo, '')), '');
  v_url  text := btrim(COALESCE(p_url, ''));
  v_sec  text := NULLIF(btrim(COALESCE(p_secao, '')), '');
  v_id   uuid;
  v_icomp uuid;
BEGIN
  IF p_smartlink_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'pagina_obrigatoria'); END IF;
  SELECT company_id INTO v_comp FROM public.agency_smartlink WHERE id = p_smartlink_id;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'pagina_nao_encontrada'); END IF;
  PERFORM public.fn_agency_assert(v_comp);

  IF v_rot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'rotulo_obrigatorio', 'mensagem', 'Dê um nome ao botão.'); END IF;
  IF v_url !~* '^https?://[^[:space:]]{1,2000}$' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'url_invalida', 'mensagem', 'O link precisa começar com http:// ou https://.');
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.agency_smartlink_item (smartlink_id, company_id, secao, rotulo, url, ordem, ativo)
    VALUES (p_smartlink_id, v_comp, v_sec, v_rot, v_url, COALESCE(p_ordem, 0), COALESCE(p_ativo, true))
    RETURNING id INTO v_id;
  ELSE
    SELECT company_id INTO v_icomp FROM public.agency_smartlink_item WHERE id = p_id;
    IF v_icomp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'item_nao_encontrado'); END IF;
    PERFORM public.fn_agency_assert(v_icomp);
    UPDATE public.agency_smartlink_item
       SET secao = v_sec, rotulo = v_rot, url = v_url, ordem = COALESCE(p_ordem, 0), ativo = COALESCE(p_ativo, true)
     WHERE id = p_id
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

-- 6) EXCLUIR item (remoção física do próprio item de config; RD-98 ação de excluir visível) ------------------
CREATE OR REPLACE FUNCTION public.fn_pm_smartlink_item_excluir(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_comp uuid;
BEGIN
  IF p_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'id_obrigatorio'); END IF;
  SELECT company_id INTO v_comp FROM public.agency_smartlink_item WHERE id = p_id;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'item_nao_encontrado'); END IF;
  PERFORM public.fn_agency_assert(v_comp);
  DELETE FROM public.agency_smartlink_item WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_smartlink_listar(uuid)                                            FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_smartlink_salvar(uuid, text, text, uuid, text, text, text, boolean) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_smartlink_item_salvar(uuid, text, text, uuid, text, integer, boolean) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_smartlink_item_excluir(uuid)                                       FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_smartlink_listar(uuid)                                          TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_smartlink_salvar(uuid, text, text, uuid, text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_smartlink_item_salvar(uuid, text, text, uuid, text, integer, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_smartlink_item_excluir(uuid)                                    TO authenticated;
