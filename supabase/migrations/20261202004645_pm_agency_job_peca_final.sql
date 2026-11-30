-- P&M · Acervo de peças finais por job, com versões (PRIORIDADE 08/12 · f2887e33)
--
-- Cada job tem a lista de peças FINAIS aprovadas. Uma peça nova vira v2, v3… sem apagar as anteriores (histórico vivo).
-- Guarda: versão, título, data, quem aprovou, o link de nuvem como FONTE (não como comentário) e o nome do arquivo.
--
-- Esta fatia é a FUNDAÇÃO (dados + gravação + leitura por job). A aba "Peças finais" no job (kit RD-106) e a página
-- /dashboard/pm/biblioteca listando as peças de todos os jobs com filtro por cliente vêm nas fatias seguintes.
--
-- Chave estrangeira: agency_jobs.id. Uma linha por versão de peça. RLS por company_id, nada para anônimo; gravação só
-- pela RPC SECURITY DEFINER que valida a empresa e o job recebido. Aditiva e idempotente.

-- ── 1) tabela ───────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agency_job_peca_final (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id        uuid NOT NULL REFERENCES public.agency_jobs(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  versao        integer NOT NULL,
  titulo        text NOT NULL,
  descricao     text,
  link_nuvem    text NOT NULL,              -- fonte da peça (link de nuvem), não um comentário
  arquivo_nome  text,
  aprovado_por  text,                       -- quem aprovou (nome livre registrado na aprovação)
  aprovado_em   timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid,
  CHECK (versao >= 1),
  CHECK (length(btrim(titulo)) > 0),
  CHECK (length(btrim(link_nuvem)) > 0),
  UNIQUE (job_id, versao)
);
COMMENT ON TABLE public.agency_job_peca_final IS
  'P&M · Acervo de peças finais aprovadas de um job (agency_jobs), versionado (v1, v2, …) sem apagar as anteriores. Guarda a fonte (link de nuvem), quem aprovou e quando.';
CREATE INDEX IF NOT EXISTS agency_job_peca_final_company_idx ON public.agency_job_peca_final (company_id);
CREATE INDEX IF NOT EXISTS agency_job_peca_final_job_idx     ON public.agency_job_peca_final (job_id, versao DESC);

-- ── 2) RLS: por empresa, nada para anônimo ──────────────────────────────────────────────────────────────────────
ALTER TABLE public.agency_job_peca_final ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_job_peca_final FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS agency_job_peca_final_ler ON public.agency_job_peca_final;
CREATE POLICY agency_job_peca_final_ler ON public.agency_job_peca_final FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
-- leitura direta pelo app (RLS acima); gravação só pela RPC SECURITY DEFINER (sem INSERT/UPDATE/DELETE a authenticated)
GRANT SELECT ON public.agency_job_peca_final TO authenticated;
GRANT ALL ON public.agency_job_peca_final TO service_role;

-- ── 3) adicionar uma peça final (nova versão; nunca sobrescreve) ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_peca_final_adicionar(
  p_job_id       uuid,
  p_titulo       text,
  p_descricao    text,
  p_link_nuvem   text,
  p_arquivo_nome text,
  p_aprovado_por text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_versao  integer;
  v_id      uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Job não encontrado.');
  END IF;
  PERFORM public.fn_agency_assert(v_company);

  IF length(btrim(COALESCE(p_titulo, ''))) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe o título da peça.');
  END IF;
  IF length(btrim(COALESCE(p_link_nuvem, ''))) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe o link da peça (fonte na nuvem).');
  END IF;

  -- próxima versão do job (serializa concorrência pela UNIQUE(job_id, versao))
  SELECT COALESCE(MAX(versao), 0) + 1 INTO v_versao
    FROM public.agency_job_peca_final WHERE job_id = p_job_id;

  INSERT INTO public.agency_job_peca_final
    (job_id, company_id, versao, titulo, descricao, link_nuvem, arquivo_nome, aprovado_por, created_by)
  VALUES
    (p_job_id, v_company, v_versao, btrim(p_titulo), NULLIF(btrim(COALESCE(p_descricao, '')), ''),
     btrim(p_link_nuvem), NULLIF(btrim(COALESCE(p_arquivo_nome, '')), ''),
     NULLIF(btrim(COALESCE(p_aprovado_por, '')), ''), auth.uid())
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'job_id', p_job_id, 'versao', v_versao);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_peca_final_adicionar(uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_peca_final_adicionar(uuid, text, text, text, text, text) TO authenticated, service_role;

-- ── 4) listar as peças de um job (versões, da mais nova para a mais antiga) ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_pecas_job_listar(p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_itens jsonb;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Job não encontrado.');
  END IF;
  IF NOT public.is_admin() AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a este job.');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', id, 'versao', versao, 'titulo', titulo, 'descricao', COALESCE(descricao, ''),
           'link_nuvem', link_nuvem, 'arquivo_nome', COALESCE(arquivo_nome, ''),
           'aprovado_por', COALESCE(aprovado_por, ''), 'aprovado_em', aprovado_em
         ) ORDER BY versao DESC), '[]'::jsonb)
    INTO v_itens
    FROM public.agency_job_peca_final WHERE job_id = p_job_id;

  RETURN jsonb_build_object('ok', true, 'job_id', p_job_id, 'pecas', v_itens);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_pecas_job_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_pecas_job_listar(uuid) TO authenticated, service_role;

-- ── 5) demonstração: 1 job da DEMO P&M com v1 e v2 (PROVA RD-38) ────────────────────────────────────────────────
-- Só a empresa de demonstração fixa da P&M (is_demo) e só o job "Bom dia com café coado"; idempotente.
INSERT INTO public.agency_job_peca_final (job_id, company_id, versao, titulo, descricao, link_nuvem, arquivo_nome, aprovado_por)
SELECT j.id, j.company_id, v.versao, v.titulo, v.descricao, v.link_nuvem, v.arquivo_nome, v.aprovado_por
FROM public.agency_jobs j
JOIN public.companies c ON c.id = j.company_id AND c.is_demo = true
CROSS JOIN (VALUES
    (1, 'Post — Bom dia com café coado (v1)', 'Primeira versão aprovada para o feed.',
        'https://exemplo.demo/cafe-serra-azul/bom-dia-v1.png', 'bom-dia-v1.png', 'Ana (atendimento)'),
    (2, 'Post — Bom dia com café coado (v2)', 'Ajuste de cor da legenda pedido pelo cliente.',
        'https://exemplo.demo/cafe-serra-azul/bom-dia-v2.png', 'bom-dia-v2.png', 'Ana (atendimento)')
  ) AS v(versao, titulo, descricao, link_nuvem, arquivo_nome, aprovado_por)
WHERE j.id = '8d0fe1cd-1bee-4de8-9546-f3a049ad7bb4'
  AND j.company_id = 'b0700000-0000-4000-a000-000000000002'
ON CONFLICT (job_id, versao) DO NOTHING;
