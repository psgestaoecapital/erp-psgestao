-- Hub de Projetos · tela 321 (diário de obra) · req blueprint "visitas"
-- Visita técnica da obra: registro das visitas de acompanhamento/inspeção feitas na obra
-- (quem foi, quando, objetivo, o que foi observado, próximos passos e fotos).
-- É DISTINTA da visita comercial de oportunidade (crm_visita_oportunidade): esta é da
-- EXECUÇÃO da obra, aparece no diário/relatório, não no funil comercial.
--
-- SEGURANÇA (RD-35/RD-55):
--   * Fatia ADITIVA: só cria 1 tabela nova + 3 funções novas. Não altera nada existente.
--   * RLS por company_id (só leitura por empresa); REVOKE anon/PUBLIC.
--   * Escrita só pela função com guarda (SECURITY DEFINER): a empresa vem da OBRA, nunca
--     do cliente; fn__guarda_empresa valida que o usuário é da empresa.
--   * Exclusão lógica (RD-30/RD-98). Nenhum dado de cliente é alterado.
-- Plano de volta:
--   DROP FUNCTION public.fn_obra_visita_excluir(uuid);
--   DROP FUNCTION public.fn_obra_visita_salvar(uuid, jsonb);
--   DROP FUNCTION public.fn_obra_visita_listar(uuid);
--   DROP TABLE public.projetos_obra_visita;

-- 1) Tabela -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.projetos_obra_visita (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  obra_id         uuid NOT NULL REFERENCES public.projetos_obras(id) ON DELETE CASCADE,
  data            date NOT NULL,
  responsavel     text NOT NULL,
  participantes   text,
  objetivo        text,
  observacoes     text,
  proximos_passos text,
  fotos           text[] NOT NULL DEFAULT '{}'::text[],
  criado_por      uuid,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  excluido_em     timestamptz,
  excluido_por    uuid
);

CREATE INDEX IF NOT EXISTS projetos_obra_visita_idx
  ON public.projetos_obra_visita (company_id, obra_id, data DESC) WHERE excluido_em IS NULL;

ALTER TABLE public.projetos_obra_visita ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.projetos_obra_visita FROM PUBLIC, anon;
DROP POLICY IF EXISTS projetos_obra_visita_ler ON public.projetos_obra_visita;
CREATE POLICY projetos_obra_visita_ler ON public.projetos_obra_visita FOR SELECT TO authenticated
  USING (public.is_admin() OR company_id IN (SELECT public.get_user_company_ids()));
GRANT SELECT ON public.projetos_obra_visita TO authenticated;

-- 2) Listar -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_obra_visita_listar(p_obra_id uuid)
RETURNS SETOF public.projetos_obra_visita
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT v.*
  FROM public.projetos_obra_visita v
  JOIN public.projetos_obras o ON o.id = v.obra_id
  WHERE v.obra_id = p_obra_id
    AND v.excluido_em IS NULL
    AND (public.is_admin() OR o.company_id IN (SELECT public.get_user_company_ids()))
  ORDER BY v.data DESC, v.criado_em DESC;
$$;
REVOKE ALL ON FUNCTION public.fn_obra_visita_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_visita_listar(uuid) TO authenticated, service_role;

-- 3) Salvar (insert/update) ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_obra_visita_salvar(p_obra_id uuid, p_dados jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_company uuid;
  v_id      uuid := NULLIF(p_dados->>'id','')::uuid;
  v_data    date := (p_dados->>'data')::date;
  v_resp    text := NULLIF(btrim(p_dados->>'responsavel'),'');
  v_part    text := NULLIF(btrim(p_dados->>'participantes'),'');
  v_obj     text := NULLIF(btrim(p_dados->>'objetivo'),'');
  v_obs     text := NULLIF(btrim(p_dados->>'observacoes'),'');
  v_prox    text := NULLIF(btrim(p_dados->>'proximos_passos'),'');
  v_fotos   text[] := COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(p_dados->'fotos','[]'::jsonb)) x), '{}'::text[]);
BEGIN
  -- empresa vem SEMPRE da obra, nunca do cliente
  SELECT company_id INTO v_company FROM public.projetos_obras WHERE id = p_obra_id;
  IF v_company IS NULL THEN RAISE EXCEPTION 'Obra não encontrada'; END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  IF v_data IS NULL THEN RAISE EXCEPTION 'Informe a data da visita'; END IF;
  IF v_data > current_date THEN RAISE EXCEPTION 'A visita é de um dia que já aconteceu — a data não pode ser futura'; END IF;
  IF v_resp IS NULL THEN RAISE EXCEPTION 'Informe quem fez a visita (responsável)'; END IF;
  IF v_obs IS NULL AND v_obj IS NULL THEN RAISE EXCEPTION 'Conte o objetivo ou o que foi observado na visita'; END IF;
  IF cardinality(v_fotos) > 10 THEN RAISE EXCEPTION 'No máximo 10 fotos por visita'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_fotos) f WHERE f NOT LIKE v_company::text || '/visita/' || p_obra_id::text || '/%') THEN
    RAISE EXCEPTION 'Foto fora da pasta desta obra';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.projetos_obra_visita
      (company_id, obra_id, data, responsavel, participantes, objetivo, observacoes, proximos_passos, fotos, criado_por)
    VALUES (v_company, p_obra_id, v_data, v_resp, v_part, v_obj, v_obs, v_prox, v_fotos, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.projetos_obra_visita
       SET data = v_data, responsavel = v_resp, participantes = v_part, objetivo = v_obj,
           observacoes = v_obs, proximos_passos = v_prox, fotos = v_fotos, atualizado_em = now()
     WHERE id = v_id AND obra_id = p_obra_id AND company_id = v_company AND excluido_em IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Visita não encontrada para esta obra'; END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_obra_visita_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_visita_salvar(uuid, jsonb) TO authenticated, service_role;

-- 4) Excluir (lógico) ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_obra_visita_excluir(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.projetos_obra_visita WHERE id = p_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN RAISE EXCEPTION 'Visita não encontrada'; END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  UPDATE public.projetos_obra_visita
     SET excluido_em = now(), excluido_por = auth.uid(), atualizado_em = now()
   WHERE id = p_id AND excluido_em IS NULL;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_obra_visita_excluir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_visita_excluir(uuid) TO authenticated, service_role;
