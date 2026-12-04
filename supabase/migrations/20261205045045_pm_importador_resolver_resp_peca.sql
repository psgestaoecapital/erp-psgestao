-- P&M · Importador de pauta v2 · RESOLVEDORES de RESPONSÁVEL e PEÇA (CEO 02/12 · CODE_MANUAL_pm_importar_pauta_v2)
-- A fundação (#7493: pm_importacao_vinculo + fn_pm_importacao_resolver_cliente) já liga CLIENTE sozinho.
-- Faltavam os passos "Quem é quem" (responsável → agency_equipe) e "Peças" (sinônimo → agency_servico).
-- Esta fatia é SÓ banco: dois resolvedores NOVOS, espelhando o de cliente (aprendido → nome exato → semelhança
-- por pg_trgm), para a tela de "Ligar / Quem é quem / Peças" sugerir sozinha. 100% ADITIVO: funções NOVAS.
--   • NÃO escreve em nada: só LÊ agency_equipe / agency_servico da PRÓPRIA empresa para sugerir. A escolha
--     aprendida é gravada pela tela via fn_pm_importacao_vinculo_salvar (tipo 'responsavel' | 'peca'), que já existe.
--   • Não lê salário/custo: devolve só id + nome (agency_equipe.custo_hora NÃO entra no retorno).
-- Segurança: SECURITY DEFINER com guarda de empresa (fn_agency_assert), REVOKE anon/PUBLIC, GRANT só authenticated.
-- Retorno igual ao do cliente para a tela reaproveitar o mesmo componente:
--   { ok, via: aprendido|nome_exato|sugestao|sem_match|false, match: {..._id, nome, ambiguo} | null, sugestoes: [...] }

-- =====================================================================================================
-- Responsável: texto do sistema anterior  →  membro da equipe (agency_equipe)
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pm_importacao_resolver_responsavel(p_company_id uuid, p_nome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_norm    text := public.fn_pm_importacao_norm(p_nome);
  v_id      uuid;
  v_nome    text;
  v_ambiguo boolean := false;
  v_sug     jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  IF v_norm = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'texto_vazio',
      'detalhe', 'informe o nome do responsável para ligar à equipe');
  END IF;

  -- (0) vínculo aprendido pelo texto do sistema anterior
  SELECT destino_id INTO v_id
    FROM public.pm_importacao_vinculo
   WHERE company_id = p_company_id AND tipo = 'responsavel' AND texto_norm = v_norm
   LIMIT 1;
  IF FOUND THEN
    SELECT e.nome INTO v_nome
      FROM public.agency_equipe e
     WHERE e.id = v_id AND e.company_id = p_company_id AND e.excluido_em IS NULL;
    IF v_nome IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'via', 'aprendido',
        'match', jsonb_build_object('responsavel_id', v_id, 'nome', v_nome, 'ambiguo', false),
        'sugestoes', '[]'::jsonb);
    END IF;
  END IF;

  -- (1) nome EXATO (normalizado); pode haver homônimos → marca ambíguo
  WITH cand AS (
    SELECT e.id, e.nome
      FROM public.agency_equipe e
     WHERE e.company_id = p_company_id AND e.excluido_em IS NULL
       AND public.fn_pm_importacao_norm(e.nome) = v_norm
  )
  SELECT id, nome, (SELECT count(*) FROM cand) > 1
    INTO v_id, v_nome, v_ambiguo
    FROM cand ORDER BY nome LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'via', 'nome_exato',
      'match', jsonb_build_object('responsavel_id', v_id, 'nome', v_nome, 'ambiguo', v_ambiguo),
      'sugestoes', '[]'::jsonb);
  END IF;

  -- (2) sem match: top-3 por semelhança (pg_trgm) sobre a equipe da empresa
  SELECT COALESCE(jsonb_agg(x ORDER BY x.score DESC), '[]'::jsonb) INTO v_sug
  FROM (
    SELECT e.id AS responsavel_id, e.nome,
           round(similarity(public.fn_pm_importacao_norm(e.nome), v_norm)::numeric, 3) AS score
      FROM public.agency_equipe e
     WHERE e.company_id = p_company_id AND e.excluido_em IS NULL
       AND similarity(public.fn_pm_importacao_norm(e.nome), v_norm) >= 0.30
     ORDER BY similarity(public.fn_pm_importacao_norm(e.nome), v_norm) DESC
     LIMIT 3
  ) x;
  RETURN jsonb_build_object('ok', true,
    'via', CASE WHEN v_sug = '[]'::jsonb THEN 'sem_match' ELSE 'sugestao' END,
    'match', NULL, 'sugestoes', v_sug);
END $function$;

-- =====================================================================================================
-- Peça: sinônimo do sistema anterior  →  serviço do catálogo (agency_servico)
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pm_importacao_resolver_peca(p_company_id uuid, p_nome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_norm    text := public.fn_pm_importacao_norm(p_nome);
  v_id      uuid;
  v_nome    text;
  v_ambiguo boolean := false;
  v_sug     jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  IF v_norm = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'texto_vazio',
      'detalhe', 'informe o nome da peça para ligar ao catálogo');
  END IF;

  -- (0) vínculo aprendido pelo texto do sistema anterior
  SELECT destino_id INTO v_id
    FROM public.pm_importacao_vinculo
   WHERE company_id = p_company_id AND tipo = 'peca' AND texto_norm = v_norm
   LIMIT 1;
  IF FOUND THEN
    SELECT s.nome INTO v_nome
      FROM public.agency_servico s
     WHERE s.id = v_id AND s.company_id = p_company_id AND s.deleted_at IS NULL;
    IF v_nome IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'via', 'aprendido',
        'match', jsonb_build_object('peca_id', v_id, 'nome', v_nome, 'ambiguo', false),
        'sugestoes', '[]'::jsonb);
    END IF;
  END IF;

  -- (1) nome EXATO (normalizado); pode haver homônimos → marca ambíguo
  WITH cand AS (
    SELECT s.id, s.nome
      FROM public.agency_servico s
     WHERE s.company_id = p_company_id AND s.deleted_at IS NULL
       AND public.fn_pm_importacao_norm(s.nome) = v_norm
  )
  SELECT id, nome, (SELECT count(*) FROM cand) > 1
    INTO v_id, v_nome, v_ambiguo
    FROM cand ORDER BY nome LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'via', 'nome_exato',
      'match', jsonb_build_object('peca_id', v_id, 'nome', v_nome, 'ambiguo', v_ambiguo),
      'sugestoes', '[]'::jsonb);
  END IF;

  -- (2) sem match: top-3 por semelhança (pg_trgm) sobre o catálogo da empresa
  SELECT COALESCE(jsonb_agg(x ORDER BY x.score DESC), '[]'::jsonb) INTO v_sug
  FROM (
    SELECT s.id AS peca_id, s.nome,
           round(similarity(public.fn_pm_importacao_norm(s.nome), v_norm)::numeric, 3) AS score
      FROM public.agency_servico s
     WHERE s.company_id = p_company_id AND s.deleted_at IS NULL
       AND similarity(public.fn_pm_importacao_norm(s.nome), v_norm) >= 0.30
     ORDER BY similarity(public.fn_pm_importacao_norm(s.nome), v_norm) DESC
     LIMIT 3
  ) x;
  RETURN jsonb_build_object('ok', true,
    'via', CASE WHEN v_sug = '[]'::jsonb THEN 'sem_match' ELSE 'sugestao' END,
    'match', NULL, 'sugestoes', v_sug);
END $function$;

-- Permissões: só a pessoa logada (authenticated); nunca anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_pm_importacao_resolver_responsavel(uuid, text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_importacao_resolver_peca(uuid, text)        FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_resolver_responsavel(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_resolver_peca(uuid, text)        TO authenticated;
