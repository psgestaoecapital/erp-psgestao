-- P&M · tela 123 (Gestão de social media) · req 3707e140 · fatia 1 (BANCO) — CAIXA DE ENTRADA ÚNICA
--
-- Requisito 3707e140: "Caixa de entrada única de comentários/mensagens com marcação e sentimento."
--
-- Esta fatia (banco, só authenticated) cria a ESTRUTURA: os itens da caixa (comentários/mensagens de qualquer
-- canal), o catálogo de MARCAÇÕES (tags) por empresa, o vínculo item↔marcação, e as RPCs de gestão
-- (listar, triar SENTIMENTO, mudar STATUS, marcar/desmarcar, CRUD de marcação — RD-98). A COLETA real das
-- mensagens vem do provedor conectado (OAuth/cofre) e é fatia própria sensível; por isso `fn_pm_inbox_estado`
-- devolve o estado HONESTO (RD-42): sem integração de social conectada, a tela mostra "conecte sua conta" e a
-- caixa fica vazia — nada é inventado. Aditiva e idempotente. RLS por company_id, REVOKE anon/PUBLIC.

-- 1) Itens da caixa de entrada (um comentário/mensagem de um canal) ------------------------------------------
CREATE TABLE IF NOT EXISTS public.agency_inbox_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  canal         text NOT NULL,                       -- instagram | facebook | linkedin | tiktok | youtube | whatsapp | outro
  tipo          text NOT NULL DEFAULT 'comentario',  -- comentario | mensagem | mencao
  autor_nome    text,
  autor_handle  text,
  conteudo      text NOT NULL,
  sentimento    text NOT NULL DEFAULT 'nao_avaliado', -- positivo | neutro | negativo | nao_avaliado
  status        text NOT NULL DEFAULT 'novo',         -- novo | em_andamento | respondido | arquivado
  permalink     text,
  externo_ref   text,                                 -- id da mensagem no provedor (dedup futura)
  recebido_em   timestamptz NOT NULL DEFAULT now(),
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agency_inbox_item_canal_chk CHECK (canal IN ('instagram','facebook','linkedin','tiktok','youtube','whatsapp','outro')),
  CONSTRAINT agency_inbox_item_tipo_chk  CHECK (tipo IN ('comentario','mensagem','mencao')),
  CONSTRAINT agency_inbox_item_sent_chk  CHECK (sentimento IN ('positivo','neutro','negativo','nao_avaliado')),
  CONSTRAINT agency_inbox_item_status_chk CHECK (status IN ('novo','em_andamento','respondido','arquivado')),
  CONSTRAINT agency_inbox_item_conteudo_chk CHECK (char_length(conteudo) BETWEEN 1 AND 4000),
  CONSTRAINT agency_inbox_item_permalink_chk CHECK (permalink IS NULL OR permalink ~* '^https?://[^[:space:]]{1,2000}$')
);
CREATE INDEX IF NOT EXISTS ix_agency_inbox_item_company ON public.agency_inbox_item (company_id, status, recebido_em DESC);
-- dedup por provedor quando houver externo_ref (não impede itens manuais sem ref)
CREATE UNIQUE INDEX IF NOT EXISTS ux_agency_inbox_item_externo ON public.agency_inbox_item (company_id, canal, externo_ref) WHERE externo_ref IS NOT NULL;

ALTER TABLE public.agency_inbox_item ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_inbox_item FROM anon, PUBLIC;
DROP POLICY IF EXISTS inbox_item_sel ON public.agency_inbox_item;
CREATE POLICY inbox_item_sel ON public.agency_inbox_item
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 2) Catálogo de marcações (tags) por empresa ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agency_inbox_marcacao (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  nome        text NOT NULL,
  cor         text,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agency_inbox_marcacao_nome_chk CHECK (char_length(nome) BETWEEN 1 AND 40),
  CONSTRAINT agency_inbox_marcacao_cor_chk  CHECK (cor IS NULL OR cor ~ '^#[0-9a-fA-F]{6}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_agency_inbox_marcacao_nome ON public.agency_inbox_marcacao (company_id, lower(nome));

ALTER TABLE public.agency_inbox_marcacao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_inbox_marcacao FROM anon, PUBLIC;
DROP POLICY IF EXISTS inbox_marcacao_sel ON public.agency_inbox_marcacao;
CREATE POLICY inbox_marcacao_sel ON public.agency_inbox_marcacao
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 3) Vínculo item ↔ marcação (uma marcação aplicada a um item) ----------------------------------------------
CREATE TABLE IF NOT EXISTS public.agency_inbox_item_marcacao (
  item_id     uuid NOT NULL REFERENCES public.agency_inbox_item(id) ON DELETE CASCADE,
  marcacao_id uuid NOT NULL REFERENCES public.agency_inbox_marcacao(id) ON DELETE CASCADE,
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, marcacao_id)
);
CREATE INDEX IF NOT EXISTS ix_agency_inbox_item_marcacao_company ON public.agency_inbox_item_marcacao (company_id);

ALTER TABLE public.agency_inbox_item_marcacao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_inbox_item_marcacao FROM anon, PUBLIC;
DROP POLICY IF EXISTS inbox_item_marcacao_sel ON public.agency_inbox_item_marcacao;
CREATE POLICY inbox_item_marcacao_sel ON public.agency_inbox_item_marcacao
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 4) ESTADO HONESTO (RD-42): há social conectado? quantos itens por status? ---------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_inbox_estado(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_conectado boolean;
  v_total     integer;
  v_novos     integer;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  -- Só conta como "caixa conectada" uma integração de REDES SOCIAIS conectada (provedor 'redes').
  -- Integrações de agenda/drive existentes NÃO alimentam a caixa de entrada — por isso, sem 'redes'
  -- conectado, a tela mostra "conecte sua conta" e a caixa fica vazia (RD-42, estado honesto).
  SELECT EXISTS (
    SELECT 1 FROM public.agency_integracao i
    WHERE i.company_id = p_company_id AND i.provedor = 'redes' AND i.status = 'conectado'
  ) INTO v_conectado;

  SELECT count(*), count(*) FILTER (WHERE status = 'novo')
    INTO v_total, v_novos
    FROM public.agency_inbox_item WHERE company_id = p_company_id;

  RETURN jsonb_build_object(
    'ok', true,
    'conta_conectada', v_conectado,
    'total', COALESCE(v_total, 0),
    'novos', COALESCE(v_novos, 0)
  );
END;
$function$;

-- 5) LISTAR itens (com marcações e filtros opcionais) -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_inbox_listar(
  p_company_id uuid,
  p_status     text DEFAULT NULL,
  p_canal      text DEFAULT NULL,
  p_sentimento text DEFAULT NULL
)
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
    'id', it.id, 'canal', it.canal, 'tipo', it.tipo,
    'autor_nome', it.autor_nome, 'autor_handle', it.autor_handle,
    'conteudo', it.conteudo, 'sentimento', it.sentimento, 'status', it.status,
    'permalink', it.permalink, 'recebido_em', it.recebido_em,
    'marcacoes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', m.id, 'nome', m.nome, 'cor', m.cor) ORDER BY m.nome)
      FROM public.agency_inbox_item_marcacao im
      JOIN public.agency_inbox_marcacao m ON m.id = im.marcacao_id
      WHERE im.item_id = it.id
    ), '[]'::jsonb)
  ) ORDER BY it.recebido_em DESC), '[]'::jsonb) INTO v_rows
  FROM public.agency_inbox_item it
  WHERE it.company_id = p_company_id
    AND (p_status     IS NULL OR it.status = p_status)
    AND (p_canal      IS NULL OR it.canal = p_canal)
    AND (p_sentimento IS NULL OR it.sentimento = p_sentimento);

  RETURN jsonb_build_object('ok', true, 'itens', v_rows);
END;
$function$;

-- 6) TRIAR sentimento do item ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_inbox_item_sentimento(p_item_id uuid, p_sentimento text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_comp uuid;
BEGIN
  IF p_item_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'item_obrigatorio'); END IF;
  IF p_sentimento IS NULL OR p_sentimento NOT IN ('positivo','neutro','negativo','nao_avaliado') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sentimento_invalido', 'mensagem', 'Escolha um sentimento válido.');
  END IF;
  SELECT company_id INTO v_comp FROM public.agency_inbox_item WHERE id = p_item_id;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'item_nao_encontrado'); END IF;
  PERFORM public.fn_agency_assert(v_comp);
  UPDATE public.agency_inbox_item SET sentimento = p_sentimento, atualizado_em = now() WHERE id = p_item_id;
  RETURN jsonb_build_object('ok', true, 'id', p_item_id, 'sentimento', p_sentimento);
END;
$function$;

-- 7) MUDAR status do item (triagem/arquivar) ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_inbox_item_status(p_item_id uuid, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_comp uuid;
BEGIN
  IF p_item_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'item_obrigatorio'); END IF;
  IF p_status IS NULL OR p_status NOT IN ('novo','em_andamento','respondido','arquivado') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'status_invalido', 'mensagem', 'Escolha um status válido.');
  END IF;
  SELECT company_id INTO v_comp FROM public.agency_inbox_item WHERE id = p_item_id;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'item_nao_encontrado'); END IF;
  PERFORM public.fn_agency_assert(v_comp);
  UPDATE public.agency_inbox_item SET status = p_status, atualizado_em = now() WHERE id = p_item_id;
  RETURN jsonb_build_object('ok', true, 'id', p_item_id, 'status', p_status);
END;
$function$;

-- 8) MARCAR / DESMARCAR item com uma marcação ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_inbox_item_marcar(p_item_id uuid, p_marcacao_id uuid, p_ligar boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_comp uuid; v_mcomp uuid;
BEGIN
  IF p_item_id IS NULL OR p_marcacao_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_obrigatorios');
  END IF;
  SELECT company_id INTO v_comp  FROM public.agency_inbox_item     WHERE id = p_item_id;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'item_nao_encontrado'); END IF;
  PERFORM public.fn_agency_assert(v_comp);
  SELECT company_id INTO v_mcomp FROM public.agency_inbox_marcacao WHERE id = p_marcacao_id;
  IF v_mcomp IS NULL OR v_mcomp <> v_comp THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'marcacao_nao_encontrada', 'mensagem', 'Esta marcação não existe nesta empresa.');
  END IF;

  IF COALESCE(p_ligar, true) THEN
    INSERT INTO public.agency_inbox_item_marcacao (item_id, marcacao_id, company_id)
    VALUES (p_item_id, p_marcacao_id, v_comp)
    ON CONFLICT (item_id, marcacao_id) DO NOTHING;
  ELSE
    DELETE FROM public.agency_inbox_item_marcacao WHERE item_id = p_item_id AND marcacao_id = p_marcacao_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'marcacao_id', p_marcacao_id, 'ligado', COALESCE(p_ligar, true));
END;
$function$;

-- 9) CRUD do catálogo de marcações (RD-98) ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_inbox_marcacao_listar(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_rows jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio'); END IF;
  PERFORM public.fn_agency_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'nome', m.nome, 'cor', m.cor) ORDER BY lower(m.nome)), '[]'::jsonb)
    INTO v_rows FROM public.agency_inbox_marcacao m WHERE m.company_id = p_company_id;
  RETURN jsonb_build_object('ok', true, 'marcacoes', v_rows);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_pm_inbox_marcacao_salvar(p_company_id uuid, p_nome text, p_cor text DEFAULT NULL, p_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_nome text := NULLIF(btrim(COALESCE(p_nome, '')), '');
  v_cor  text := NULLIF(btrim(COALESCE(p_cor, '')), '');
  v_id   uuid;
  v_comp uuid;
BEGIN
  IF p_company_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio'); END IF;
  PERFORM public.fn_agency_assert(p_company_id);
  IF v_nome IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio', 'mensagem', 'Dê um nome à marcação.'); END IF;
  IF v_cor IS NOT NULL AND v_cor !~ '^#[0-9a-fA-F]{6}$' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cor_invalida', 'mensagem', 'Use uma cor no formato #RRGGBB.');
  END IF;
  IF EXISTS (SELECT 1 FROM public.agency_inbox_marcacao m
             WHERE m.company_id = p_company_id AND lower(m.nome) = lower(v_nome) AND (p_id IS NULL OR m.id <> p_id)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'marcacao_duplicada', 'mensagem', 'Já existe uma marcação com esse nome.');
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.agency_inbox_marcacao (company_id, nome, cor) VALUES (p_company_id, v_nome, v_cor) RETURNING id INTO v_id;
  ELSE
    SELECT company_id INTO v_comp FROM public.agency_inbox_marcacao WHERE id = p_id;
    IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'marcacao_nao_encontrada'); END IF;
    PERFORM public.fn_agency_assert(v_comp);
    UPDATE public.agency_inbox_marcacao SET nome = v_nome, cor = v_cor WHERE id = p_id RETURNING id INTO v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_pm_inbox_marcacao_excluir(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_comp uuid;
BEGIN
  IF p_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'id_obrigatorio'); END IF;
  SELECT company_id INTO v_comp FROM public.agency_inbox_marcacao WHERE id = p_id;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'marcacao_nao_encontrada'); END IF;
  PERFORM public.fn_agency_assert(v_comp);
  DELETE FROM public.agency_inbox_marcacao WHERE id = p_id;  -- o vínculo item↔marcação cai por ON DELETE CASCADE
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END;
$function$;

-- 10) GRANTS: só authenticated; anon/PUBLIC sem nada --------------------------------------------------------
REVOKE ALL ON FUNCTION public.fn_pm_inbox_estado(uuid)                              FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_inbox_listar(uuid, text, text, text)            FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_inbox_item_sentimento(uuid, text)               FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_inbox_item_status(uuid, text)                   FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_inbox_item_marcar(uuid, uuid, boolean)          FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_inbox_marcacao_listar(uuid)                     FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_inbox_marcacao_salvar(uuid, text, text, uuid)   FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_inbox_marcacao_excluir(uuid)                    FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_inbox_estado(uuid)                            TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_inbox_listar(uuid, text, text, text)          TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_inbox_item_sentimento(uuid, text)             TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_inbox_item_status(uuid, text)                 TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_inbox_item_marcar(uuid, uuid, boolean)        TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_inbox_marcacao_listar(uuid)                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_inbox_marcacao_salvar(uuid, text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_inbox_marcacao_excluir(uuid)                  TO authenticated;
