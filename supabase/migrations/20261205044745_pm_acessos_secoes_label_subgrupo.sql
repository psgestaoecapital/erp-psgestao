-- P&M · Acessos da agência · PARTE 2 item 5 (spec CODE_MANUAL_7454) · nomes das seções no quadro de função
-- O quadro "o que esta pessoa vai ver" listava as seções P&M com rótulo cru (initcap: "Pm Rotina",
-- "Pm Gestao Producao", "Pm Resultado"). A matriz da P&M tem rótulos próprios em module_subgrupos.label
-- ("Meu trabalho", "Gestão da produção", "Resultado (custo e margem)", "Estúdio", "Mídia", "Portal do cliente"…).
-- Esta migration só REESCREVE a função de LEITURA fn_acessos_papeis_rbac para, no ELSE do mapa de seções,
-- preferir module_subgrupos.label quando existir (join por id = subgrupo), caindo no initcap só sem label.
-- Mantém intactos os rótulos genéricos já tratados no CASE e TODA a lógica de guarda/permissão. Aditiva de
-- comportamento (só muda o TEXTO das seções), SECURITY DEFINER, guarda fn_acessos_pode_gerir inalterada.

CREATE OR REPLACE FUNCTION public.fn_acessos_papeis_rbac(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_result    jsonb;
  v_verticais text[];
BEGIN
  IF NOT public.fn_acessos_pode_gerir(p_company_id) THEN
    RAISE EXCEPTION 'Sem permissão para gerir acessos desta empresa';
  END IF;
  SELECT COALESCE(array_agg(DISTINCT v), '{}')
    INTO v_verticais
  FROM (
    SELECT CASE s.area_slug
             WHEN 'industrial' THEN 'industria'
             WHEN 'compliance' THEN 'industria'
             WHEN 'pm'  THEN 'pm'
             WHEN 'crm' THEN 'crm'
             WHEN 'hub' THEN 'hub'
             ELSE s.area_slug
           END AS v
    FROM public.fn_empresa_areas_status(p_company_id) s
    WHERE s.habilitada
  ) m
  WHERE v IN ('industria','pm','crm','hub');
  SELECT jsonb_build_object(
    'verticais', to_jsonb(v_verticais),
    'papeis', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'slug',   p.slug,
        'nome',   p.nome,
        'area',   p.area,
        'camada', p.camada,
        'secoes', COALESCE((
          SELECT jsonb_agg(DISTINCT CASE a.subgrupo
                   WHEN 'inicio'            THEN 'Início'
                   WHEN 'financeiro'        THEN 'Financeiro'
                   WHEN 'administracao'     THEN 'Administração'
                   WHEN 'cadastros'         THEN 'Cadastros'
                   WHEN 'analises'          THEN 'Análises & Relatórios'
                   WHEN 'contratos_vendas'  THEN 'Contratos & Vendas'
                   WHEN 'docs_regulatorios' THEN 'Documentos Regulatórios'
                   WHEN 'controle_epis'     THEN 'Controle de EPIs'
                   ELSE COALESCE(
                          (SELECT ms.label FROM public.module_subgrupos ms
                            WHERE ms.id = a.subgrupo AND ms.ativo IS NOT FALSE),
                          initcap(replace(a.subgrupo, '_', ' ')))
                 END)
          FROM public.rbac_papel_acesso a WHERE a.papel_slug = p.slug), '[]'::jsonb),
        'itens', COALESCE((
          SELECT jsonb_agg(mc.nome ORDER BY mc.nome)
          FROM public.rbac_papel_modulo rpm
          JOIN public.module_catalog mc ON mc.id = rpm.module_id
          WHERE rpm.papel_slug = p.slug), '[]'::jsonb)
      ) ORDER BY p.camada, p.nome)
      FROM public.rbac_papel p
      WHERE p.ativo = true AND p.vertical = ANY(v_verticais)
    ), '[]'::jsonb),
    'atuais', COALESCE((
      SELECT jsonb_object_agg(us.user_id::text, us.papel_slug)
      FROM public.user_scope us
      WHERE us.company_id = p_company_id AND us.ativo = true
        AND us.papel_slug IS NOT NULL AND us.papel_slug <> ''
    ), '{}'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END
$function$;

-- Guarda de superfície: leitura sensível (RBAC) nunca para anon/PUBLIC (idempotente).
REVOKE EXECUTE ON FUNCTION public.fn_acessos_papeis_rbac(uuid) FROM anon, PUBLIC;
