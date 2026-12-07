-- Hub · Pós-obra (tela 323) — Chamado de pós-obra (fatia 1: banco)
-- Requisito essencial AUSENTE (blueprint hub_projetos / tela 323):
--   "Chamado de pós-obra pelo cliente ou pela equipe: unidade/ambiente, foto, descrição; histórico."
-- Hoje NÃO existe tabela/RPC para chamado de pós-obra (gap confirmado no blueprint). Esta migration é
-- ADITIVA e INDEPENDENTE: cria a tabela nova + RLS por empresa + REVOKE anon/PUBLIC + os RPCs de
-- gravação/leitura (escrita só via função SECURITY DEFINER — RD-98 p3/p4), sem tela ainda (a UI e as
-- chaves de ajuda "?" vêm na fatia 2). Não toca dado de cliente real; o seed é SÓ-DEMO (is_demo = true).

-- 1) Tabela do chamado de pós-obra -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.projetos_obra_chamado_pos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  obra_id        uuid NOT NULL REFERENCES public.projetos_obras(id),
  estrutura_id   uuid REFERENCES public.projetos_obra_estrutura(id),  -- unidade/ambiente da obra (opcional)
  ambiente       text,                                                 -- ambiente em texto livre quando não há estrutura
  titulo         text NOT NULL,
  descricao      text NOT NULL,
  fotos          text[] NOT NULL DEFAULT '{}' CHECK (cardinality(fotos) <= 10),
  origem         text NOT NULL DEFAULT 'equipe'  CHECK (origem IN ('cliente', 'equipe')),
  prioridade     text NOT NULL DEFAULT 'media'   CHECK (prioridade IN ('baixa', 'media', 'alta')),
  status         text NOT NULL DEFAULT 'aberto'  CHECK (status IN ('aberto', 'em_atendimento', 'resolvido', 'cancelado')),
  criado_por     uuid,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  excluido_em    timestamptz,
  excluido_por   uuid
);
CREATE INDEX IF NOT EXISTS projetos_obra_chamado_pos_idx
  ON public.projetos_obra_chamado_pos (company_id, obra_id, criado_em DESC) WHERE excluido_em IS NULL;

-- 2) Isolamento por empresa (RLS + REVOKE anon) — escrita só via RPC SECURITY DEFINER ----------------
ALTER TABLE public.projetos_obra_chamado_pos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.projetos_obra_chamado_pos FROM PUBLIC, anon;
DROP POLICY IF EXISTS projetos_obra_chamado_pos_ler ON public.projetos_obra_chamado_pos;
CREATE POLICY projetos_obra_chamado_pos_ler ON public.projetos_obra_chamado_pos FOR SELECT TO authenticated
  USING (public.is_admin() OR company_id IN (SELECT public.get_user_company_ids()));
GRANT SELECT ON public.projetos_obra_chamado_pos TO authenticated;

-- 3) Gravação (criar/editar) — valida empresa, obra e ambiente da própria empresa --------------------
CREATE OR REPLACE FUNCTION public.fn_obra_chamado_pos_salvar(p_obra_id uuid, p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_company uuid; v_id uuid := NULLIF(p_dados->>'id', '')::uuid;
  v_estrutura uuid := NULLIF(p_dados->>'estrutura_id', '')::uuid;
  v_ambiente text := NULLIF(btrim(COALESCE(p_dados->>'ambiente', '')), '');
  v_titulo text := NULLIF(btrim(COALESCE(p_dados->>'titulo', '')), '');
  v_descricao text := NULLIF(btrim(COALESCE(p_dados->>'descricao', '')), '');
  v_origem text := COALESCE(NULLIF(p_dados->>'origem', ''), 'equipe');
  v_prioridade text := COALESCE(NULLIF(p_dados->>'prioridade', ''), 'media');
  v_status text := COALESCE(NULLIF(p_dados->>'status', ''), 'aberto');
  v_fotos text[] := COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_dados->'fotos', '[]'::jsonb))), '{}');
BEGIN
  SELECT company_id INTO v_company FROM public.projetos_obras WHERE id = p_obra_id;
  IF v_company IS NULL THEN RAISE EXCEPTION 'Obra não encontrada'; END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  IF v_titulo IS NULL THEN RAISE EXCEPTION 'Dê um título ao chamado'; END IF;
  IF v_descricao IS NULL THEN RAISE EXCEPTION 'Descreva o que está acontecendo'; END IF;
  IF v_origem NOT IN ('cliente', 'equipe') THEN RAISE EXCEPTION 'Origem inválida'; END IF;
  IF v_prioridade NOT IN ('baixa', 'media', 'alta') THEN RAISE EXCEPTION 'Prioridade inválida'; END IF;
  IF v_status NOT IN ('aberto', 'em_atendimento', 'resolvido', 'cancelado') THEN RAISE EXCEPTION 'Situação inválida'; END IF;
  IF cardinality(v_fotos) > 10 THEN RAISE EXCEPTION 'No máximo 10 fotos por chamado'; END IF;
  -- O ambiente/unidade, quando informado por id, tem de ser da MESMA obra (sem vazar entre empresas).
  IF v_estrutura IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.projetos_obra_estrutura e
         WHERE e.id = v_estrutura AND e.obra_id = p_obra_id AND e.company_id = v_company AND e.excluido_em IS NULL) THEN
    RAISE EXCEPTION 'Ambiente/unidade não é desta obra';
  END IF;
  -- Fotos só da pasta desta obra (mesma regra do RDO).
  IF EXISTS (SELECT 1 FROM unnest(v_fotos) f WHERE f NOT LIKE v_company::text || '/pos-obra/' || p_obra_id::text || '/%') THEN
    RAISE EXCEPTION 'Foto fora da pasta desta obra';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.projetos_obra_chamado_pos
      (company_id, obra_id, estrutura_id, ambiente, titulo, descricao, fotos, origem, prioridade, status, criado_por)
    VALUES (v_company, p_obra_id, v_estrutura, v_ambiente, v_titulo, v_descricao, v_fotos, v_origem, v_prioridade, v_status, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.projetos_obra_chamado_pos
       SET estrutura_id = v_estrutura, ambiente = v_ambiente, titulo = v_titulo, descricao = v_descricao,
           fotos = v_fotos, origem = v_origem, prioridade = v_prioridade, status = v_status, atualizado_em = now()
     WHERE id = v_id AND company_id = v_company AND excluido_em IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Chamado não encontrado nesta empresa'; END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;
REVOKE ALL ON FUNCTION public.fn_obra_chamado_pos_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_chamado_pos_salvar(uuid, jsonb) TO authenticated, service_role;

-- 4) Leitura (histórico da obra), já isolada pela própria RLS da tabela ------------------------------
CREATE OR REPLACE FUNCTION public.fn_obra_chamado_pos_listar(p_obra_id uuid)
 RETURNS TABLE (
   id uuid, obra_id uuid, estrutura_id uuid, estrutura_nome text, ambiente text, titulo text,
   descricao text, fotos text[], origem text, prioridade text, status text, criado_em timestamptz
 ) LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  SELECT c.id, c.obra_id, c.estrutura_id, e.nome, c.ambiente, c.titulo, c.descricao, c.fotos,
         c.origem, c.prioridade, c.status, c.criado_em
    FROM public.projetos_obra_chamado_pos c
    LEFT JOIN public.projetos_obra_estrutura e ON e.id = c.estrutura_id
   WHERE c.obra_id = p_obra_id AND c.excluido_em IS NULL
   ORDER BY c.criado_em DESC;
$$;
REVOKE ALL ON FUNCTION public.fn_obra_chamado_pos_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_chamado_pos_listar(uuid) TO authenticated, service_role;

-- 5) Seed SÓ-DEMO (is_demo = true): 1 chamado de pós-obra na Construtora Modelo Demonstração ---------
--    Self-locating pela empresa DEMO + obra; idempotente (não duplica no re-run / fn_demo_reset).
WITH alvo AS (
  SELECT o.id AS obra_id, o.company_id
    FROM public.projetos_obras o
    JOIN public.companies c ON c.id = o.company_id AND c.is_demo = true
   WHERE o.company_id = 'b0700000-0000-4000-a000-000000000006'::uuid
   ORDER BY o.nome
   LIMIT 1
)
INSERT INTO public.projetos_obra_chamado_pos
  (company_id, obra_id, ambiente, titulo, descricao, origem, prioridade, status)
SELECT a.company_id, a.obra_id, 'Sala comercial — forro',
       'Infiltração no forro após a entrega',
       'Cliente relatou mancha de umidade no forro de gesso da sala após a primeira chuva. Verificar calha e refazer o trecho.',
       'cliente', 'alta', 'aberto'
  FROM alvo a
 WHERE NOT EXISTS (
   SELECT 1 FROM public.projetos_obra_chamado_pos x WHERE x.company_id = a.company_id
 );
