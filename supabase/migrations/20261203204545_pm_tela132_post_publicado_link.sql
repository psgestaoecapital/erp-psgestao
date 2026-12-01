-- Tela 132 (Publicação e métricas de volta) — FUNDAÇÃO HONESTA (banco).
-- Enquanto não há credencial de API oficial conectada por cliente (RD-42), o fluxo honesto é:
-- calendário + aprovação + LINK PUBLICADO colado à mão. Para isso faltava ONDE guardar esse link e QUANDO
-- o post foi publicado. A tela que registra/mostra o link (front) entra em PR própria; esta PR é só o banco.
--
-- Aditiva e idempotente: duas colunas nullable + uma RPC nova guardada. RLS e grants são herdados da tabela
-- agency_posts (escopo por company_id, política única + fn__guarda_empresa no gatilho trg_agency_post_validar).
-- Nenhuma linha de cliente é alterada aqui.

ALTER TABLE public.agency_posts ADD COLUMN IF NOT EXISTS link_publicado text;
ALTER TABLE public.agency_posts ADD COLUMN IF NOT EXISTS publicado_em timestamptz;

COMMENT ON COLUMN public.agency_posts.link_publicado IS
  'Tela 132: URL da publicação ao vivo. Enquanto não há API oficial conectada (RD-42), é colado à mão.';
COMMENT ON COLUMN public.agency_posts.publicado_em IS
  'Tela 132: quando o post foi marcado como publicado.';

-- RPC do fluxo honesto de publicação: marca o post como publicado e guarda o link real (quando informado).
-- Espelha fn_agency_post_gerar_job: valida login, empresa do usuário (ou admin), post existente e fora da lixeira.
-- Idempotente em publicado_em (não sobrescreve a 1ª publicação) e no link (só troca quando um novo é enviado).
CREATE OR REPLACE FUNCTION public.fn_agency_post_publicar(p_post_id uuid, p_link text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v public.agency_posts%ROWTYPE;
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Entre no sistema para publicar o post.');
  END IF;

  -- link honesto: quando informado, precisa ser uma URL http(s).
  IF v_link IS NOT NULL AND v_link !~* '^https?://' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'O link da publicação precisa começar com http:// ou https://.');
  END IF;

  SELECT * INTO v FROM public.agency_posts WHERE id = p_post_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'post_nao_encontrado');
  END IF;
  IF NOT (v.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  IF v.excluido_em IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'post_na_lixeira');
  END IF;
  -- mesma regra do gatilho: só publica com peça e data definidas (evita o erro cru do gatilho).
  IF v.servico_id IS NULL OR v.publicar_em IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe a peça e a data de publicação antes de publicar o post.');
  END IF;

  UPDATE public.agency_posts
     SET status = 'publicado',
         link_publicado = coalesce(v_link, link_publicado),
         publicado_em = coalesce(publicado_em, now()),
         updated_at = now()
   WHERE id = p_post_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', p_post_id,
    'link_publicado', coalesce(v_link, v.link_publicado),
    'publicado_em', coalesce(v.publicado_em, now())
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_agency_post_publicar(uuid, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_agency_post_publicar(uuid, text) TO authenticated;
