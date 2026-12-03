-- P&M · Biblioteca: marcação (tags) por peça final (PRIORIDADE 09/12 · fatia 2).
--
-- A fatia 1 (em produção) tem a rota /api/pm/sugerir-tags, que SÓ sugere (a IA lê título + descrição e devolve até 5
-- tags) e NÃO persiste nada — a gravação da tag é ATO DA PESSOA. Esta fatia dá o lugar de guardar e o caminho de
-- gravar: coluna `tags` na peça final + RPC SECURITY DEFINER que valida a empresa do usuário. A busca por tag na
-- Biblioteca (fatia seguinte) usa esta coluna; por isso o índice GIN já entra aqui.
--
-- Aditiva e idempotente: coluna NOVA com default, índice NOVO, função NOVA. Nenhuma linha de cliente é alterada;
-- RLS da tabela e grants já existentes (20261202004645) ficam intactos. REVOKE anon/PUBLIC na função nova.

-- ── 1) coluna de tags (aditiva, nunca nula) ─────────────────────────────────────────────────────────────────────
ALTER TABLE public.agency_job_peca_final
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}'::text[];
COMMENT ON COLUMN public.agency_job_peca_final.tags IS
  'P&M · tags da peça (minúsculas, sem #, até 5), para busca na Biblioteca. Gravadas pela pessoa via fn_agency_peca_tags_gravar.';

-- índice GIN para a busca por tag (contains) na Biblioteca
CREATE INDEX IF NOT EXISTS agency_job_peca_final_tags_gin
  ON public.agency_job_peca_final USING gin (tags);

-- ── 2) gravar as tags de uma peça (ato da pessoa; normaliza e limita a 5) ───────────────────────────────────────
-- Normalização determinística: minúsculas, sem espaços nas pontas, sem '#', descarta vazias, remove duplicadas
-- preservando a 1ª ocorrência e corta em 5 (mesma régua do MAX_TAGS da rota de sugestão).
CREATE OR REPLACE FUNCTION public.fn_agency_peca_tags_gravar(
  p_peca_id uuid,
  p_tags    text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_tags    text[];
BEGIN
  SELECT company_id INTO v_company FROM public.agency_job_peca_final WHERE id = p_peca_id;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Peça não encontrada.');
  END IF;
  -- valida que o usuário é da empresa da peça (levanta exceção se não for)
  PERFORM public.fn_agency_assert(v_company);

  WITH limpa AS (
    SELECT lower(btrim(replace(e, '#', ''))) AS tag, ord
    FROM unnest(COALESCE(p_tags, ARRAY[]::text[])) WITH ORDINALITY AS u(e, ord)
    WHERE length(btrim(replace(e, '#', ''))) > 0
  ),
  dedup AS (
    SELECT tag, min(ord) AS ord FROM limpa GROUP BY tag
  )
  SELECT COALESCE(array_agg(tag ORDER BY ord), '{}'::text[])
    INTO v_tags
    FROM (SELECT tag, ord FROM dedup ORDER BY ord LIMIT 5) s;

  UPDATE public.agency_job_peca_final
     SET tags = v_tags
   WHERE id = p_peca_id;

  RETURN jsonb_build_object('ok', true, 'id', p_peca_id, 'tags', v_tags);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_peca_tags_gravar(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_peca_tags_gravar(uuid, text[]) TO authenticated, service_role;
