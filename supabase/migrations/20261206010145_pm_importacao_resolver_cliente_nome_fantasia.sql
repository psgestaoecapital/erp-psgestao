-- HOTFIX P&M · importar pauta do sistema anterior: o resolvedor de cliente só comparava a RAZÃO SOCIAL.
-- Na Pdois a maior parte do cadastro tem só o NOME FANTASIA (razão vazia), então só 10 dos 67 clientes casavam.
-- Agora compara razão social, nome fantasia e o nome do cliente na agência (exato e semelhança).
-- Medido no banco (03/12): 10 → 61 de 67 casam sozinhos; sobram 6 que não existem no cadastro.
-- Mesma assinatura, mesmo retorno, mesma ordem de prioridade (aprendido → CNPJ → nome exato → sugestões).
CREATE OR REPLACE FUNCTION public.fn_pm_importacao_resolver_cliente(p_company_id uuid, p_nome text, p_cnpj text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_norm      text := public.fn_pm_importacao_norm(p_nome);
  v_cnpj      text := regexp_replace(COALESCE(p_cnpj, ''), '\D', '', 'g');
  v_erp       uuid;
  v_ag        uuid;
  v_nome      text;
  v_ambiguo   boolean := false;
  v_sug       jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  IF v_norm = '' AND v_cnpj = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'texto_vazio',
      'detalhe', 'informe o nome do cliente (ou o CNPJ) para ligar'); END IF;

  -- (0) vínculo aprendido pelo texto do sistema anterior
  IF v_norm <> '' THEN
    SELECT destino_id INTO v_ag
      FROM public.pm_importacao_vinculo
     WHERE company_id = p_company_id AND tipo = 'cliente' AND texto_norm = v_norm
     LIMIT 1;
    IF FOUND THEN
      SELECT a.erp_cliente_id, a.nome INTO v_erp, v_nome
        FROM public.agency_clientes a
       WHERE a.id = v_ag AND a.company_id = p_company_id;
      RETURN jsonb_build_object('ok', true, 'via', 'aprendido',
        'match', jsonb_build_object('erp_cliente_id', v_erp, 'agency_cliente_id', v_ag,
                                    'nome', v_nome, 'ambiguo', false),
        'sugestoes', '[]'::jsonb);
    END IF;
  END IF;

  -- (1) CNPJ (autoritativo) — só 11 ou 14 dígitos valem
  IF v_cnpj <> '' AND char_length(v_cnpj) IN (11, 14) THEN
    SELECT e.id, a.id, COALESCE(a.nome, NULLIF(e.nome_fantasia, ''), e.razao_social)
      INTO v_erp, v_ag, v_nome
      FROM public.erp_clientes e
      LEFT JOIN public.agency_clientes a
             ON a.erp_cliente_id = e.id AND a.company_id = p_company_id AND a.excluido_em IS NULL
     WHERE e.company_id = p_company_id
       AND e.excluido_em IS NULL
       AND e.documento_digitos = v_cnpj
     ORDER BY (a.id IS NOT NULL) DESC, COALESCE(e.ativo, true) DESC, e.created_at ASC
     LIMIT 1;
    IF v_erp IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'via', 'cnpj',
        'match', jsonb_build_object('erp_cliente_id', v_erp, 'agency_cliente_id', v_ag,
                                    'nome', v_nome, 'ambiguo', false),
        'sugestoes', '[]'::jsonb);
    END IF;
  END IF;

  -- (2) nome EXATO (normalizado) na razão social, no nome fantasia ou no nome da agência
  IF v_norm <> '' THEN
    WITH cand AS (
      SELECT e.id AS erp_id, a.id AS ag_id, COALESCE(a.nome, NULLIF(e.nome_fantasia, ''), e.razao_social) AS nome,
             e.documento_digitos, e.created_at, (a.id IS NOT NULL) AS tem_ag,
             COALESCE(e.ativo, true) AS ativo
        FROM public.erp_clientes e
        LEFT JOIN public.agency_clientes a
               ON a.erp_cliente_id = e.id AND a.company_id = p_company_id AND a.excluido_em IS NULL
       WHERE e.company_id = p_company_id
         AND e.excluido_em IS NULL
         AND v_norm IN (public.fn_pm_importacao_norm(e.razao_social),
                        public.fn_pm_importacao_norm(e.nome_fantasia),
                        public.fn_pm_importacao_norm(a.nome))
    )
    SELECT erp_id, ag_id, nome,
           (SELECT count(DISTINCT COALESCE(documento_digitos, '')) FROM cand) > 1
      INTO v_erp, v_ag, v_nome, v_ambiguo
      FROM cand
     ORDER BY tem_ag DESC, ativo DESC, created_at ASC
     LIMIT 1;
    IF v_erp IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'via', 'nome_exato',
        'match', jsonb_build_object('erp_cliente_id', v_erp, 'agency_cliente_id', v_ag,
                                    'nome', v_nome, 'ambiguo', v_ambiguo),
        'sugestoes', '[]'::jsonb);
    END IF;
  END IF;

  -- (3) sem match: top-3 por semelhança (pg_trgm) na razão social, no nome fantasia e no nome da agência
  IF v_norm <> '' THEN
    SELECT COALESCE(jsonb_agg(x ORDER BY x.score DESC), '[]'::jsonb) INTO v_sug
    FROM (
      SELECT erp_cliente_id, agency_cliente_id, nome, round(sc::numeric, 3) AS score
        FROM (
          SELECT e.id AS erp_cliente_id, a.id AS agency_cliente_id,
                 COALESCE(a.nome, NULLIF(e.nome_fantasia, ''), e.razao_social) AS nome,
                 GREATEST(similarity(public.fn_pm_importacao_norm(e.razao_social), v_norm),
                          similarity(public.fn_pm_importacao_norm(e.nome_fantasia), v_norm),
                          COALESCE(similarity(public.fn_pm_importacao_norm(a.nome), v_norm), 0)) AS sc
            FROM public.erp_clientes e
            LEFT JOIN public.agency_clientes a
                   ON a.erp_cliente_id = e.id AND a.company_id = p_company_id AND a.excluido_em IS NULL
           WHERE e.company_id = p_company_id
             AND e.excluido_em IS NULL
        ) y
       WHERE sc >= 0.30
       ORDER BY sc DESC
       LIMIT 3
    ) x;
    RETURN jsonb_build_object('ok', true, 'via', 'sugestao',
      'match', NULL, 'sugestoes', v_sug);
  END IF;

  RETURN jsonb_build_object('ok', true, 'via', 'sem_match', 'match', NULL, 'sugestoes', '[]'::jsonb);
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_importacao_resolver_cliente(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_resolver_cliente(uuid, text, text) TO authenticated;