-- Hub · Obras · tela 321 (Diário / RDO) · req 55677f26
-- "Relatório semanal lista as equipes e fornecedores envolvidos e guarda o HISTÓRICO
--  de todos os relatórios emitidos." [escopo 19 · V30 reconciliação]
--
-- Fatia BANCO 1 (independente do front em voo das PRs #8204/#8155/#8025/#7835): cria a
-- tabela de histórico de relatórios emitidos da obra e a RPC de registro. O front (botão
-- "registrar emissão" no relatório consolidado e a lista "Relatórios emitidos") vem na
-- fatia seguinte, quando a fila drenar as PRs que tocam os arquivos da tela.
--
-- Aditiva e idempotente. RLS por company_id (SELECT); escrita só pela RPC SECURITY DEFINER
-- com guarda de empresa (fn__guarda_empresa) e emitido_por = auth.uid(). REVOKE anon/PUBLIC.
-- Mesma convenção de projetos_obra_rdo (policy de leitura is_admin() OR company_id IN get_user_company_ids()).

CREATE TABLE IF NOT EXISTS public.projetos_obra_relatorio_emitido (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL,
  obra_id        uuid NOT NULL REFERENCES public.projetos_obras(id) ON DELETE CASCADE,
  tipo           text NOT NULL CHECK (tipo IN ('semanal', 'consolidado', 'visita')),
  periodo_inicio date NOT NULL,
  periodo_fim    date NOT NULL,
  titulo         text,
  observacao     text,
  emitido_por    uuid,
  emitido_em     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT projetos_obra_relatorio_emitido_periodo_ck CHECK (periodo_fim >= periodo_inicio)
);

COMMENT ON TABLE public.projetos_obra_relatorio_emitido IS
  'Histórico de relatórios do diário de obra (semanal/consolidado/visita) emitidos ao cliente. Tela 321, req 55677f26.';

CREATE INDEX IF NOT EXISTS ix_projetos_obra_relatorio_emitido_obra
  ON public.projetos_obra_relatorio_emitido (obra_id, emitido_em DESC);

ALTER TABLE public.projetos_obra_relatorio_emitido ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy
    WHERE polrelid = 'public.projetos_obra_relatorio_emitido'::regclass
      AND polname = 'projetos_obra_relatorio_emitido_ler'
  ) THEN
    CREATE POLICY projetos_obra_relatorio_emitido_ler
      ON public.projetos_obra_relatorio_emitido
      FOR SELECT
      USING (is_admin() OR (company_id IN (SELECT get_user_company_ids())));
  END IF;
END $$;

REVOKE ALL ON public.projetos_obra_relatorio_emitido FROM anon, PUBLIC;
GRANT SELECT ON public.projetos_obra_relatorio_emitido TO authenticated;

-- Registro de uma emissão. Valida empresa (fn__guarda_empresa) e a obra; grava quem emitiu.
CREATE OR REPLACE FUNCTION public.fn_obra_relatorio_emitido_registrar(
  p_obra_id        uuid,
  p_tipo           text,
  p_periodo_inicio date,
  p_periodo_fim    date,
  p_titulo         text DEFAULT NULL,
  p_observacao     text DEFAULT NULL
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_id uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.projetos_obras WHERE id = p_obra_id;
  IF v_company IS NULL THEN RAISE EXCEPTION 'Obra não encontrada'; END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  IF p_tipo NOT IN ('semanal', 'consolidado', 'visita') THEN
    RAISE EXCEPTION 'Tipo de relatório inválido (use semanal, consolidado ou visita)';
  END IF;
  IF p_periodo_inicio IS NULL OR p_periodo_fim IS NULL THEN
    RAISE EXCEPTION 'Informe o período do relatório';
  END IF;
  IF p_periodo_fim < p_periodo_inicio THEN
    RAISE EXCEPTION 'O fim do período não pode ser antes do início';
  END IF;

  INSERT INTO public.projetos_obra_relatorio_emitido
    (company_id, obra_id, tipo, periodo_inicio, periodo_fim, titulo, observacao, emitido_por)
  VALUES
    (v_company, p_obra_id, p_tipo, p_periodo_inicio, p_periodo_fim,
     NULLIF(btrim(COALESCE(p_titulo, '')), ''),
     NULLIF(btrim(COALESCE(p_observacao, '')), ''),
     auth.uid())
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$function$;

REVOKE ALL ON FUNCTION public.fn_obra_relatorio_emitido_registrar(uuid, text, date, date, text, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_obra_relatorio_emitido_registrar(uuid, text, date, date, text, text) TO authenticated;
