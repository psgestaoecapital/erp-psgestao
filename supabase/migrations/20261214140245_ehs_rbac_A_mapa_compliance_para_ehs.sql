-- EHS-RBAC fatia A (proposta erp_contexto_projeto 183525d8, OK do CEO 12/12 12:01) · RD-38
-- NÚCLEO RBAC/permissão. Migration aditiva, idempotente (CREATE OR REPLACE). Sem dado de cliente.
--
-- ACHADO (1) conferido no banco: fn_acessos_papeis_rbac mapeia a área 'compliance' para a vertical
--   'industria'. Efeito: empresa que só tem EHS (área 'compliance' habilitada, sem 'industrial') enxerga,
--   na tela "Gerir acessos", os papéis de FRIGORÍFICO/indústria — papéis errados para a vertical.
-- CONSERTO: 'compliance' passa a mapear para a vertical 'ehs' (e 'ehs' entra no filtro de verticais).
--   Empresa que também tem 'industrial' continua vendo os papéis da indústria (mapeamento separado).
--
-- DEPENDÊNCIA DE MERGE: esta fatia A assume que os papéis com vertical='ehs' já existem (fatia B).
--   Até a fatia B publicar, uma empresa só-EHS passa a ver ZERO papéis (em vez dos papéis errados de
--   indústria). Por isso esta PR deve ser publicada JUNTO COM ou DEPOIS da fatia B — o revisor/Eng.
--   Chefe sequencia (ambas são revisao-eng-chefe + requer OK). Nenhuma das duas publica sozinha sem OK.
--
-- PROVA (RD-38, DEMO EHS b0700000-0000-4000-a000-00000000000b, pós-fatia-B):
--   fn_acessos_papeis_rbac(<demo_ehs>) ->> 'verticais' contém 'ehs' e os papéis ehs_* (não os de indústria).
-- SECURITY DEFINER: já valida acesso (fn_acessos_pode_gerir no topo). REVOKE anon/PUBLIC reafirmado abaixo.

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
             WHEN 'compliance' THEN 'ehs'   -- fatia A: compliance = vertical EHS (antes 'industria')
             WHEN 'pm'  THEN 'pm'
             WHEN 'crm' THEN 'crm'
             WHEN 'hub' THEN 'hub'
             ELSE s.area_slug
           END AS v
    FROM public.fn_empresa_areas_status(p_company_id) s
    WHERE s.habilitada
  ) m
  WHERE v IN ('industria','pm','crm','hub','ehs');
  SELECT jsonb_build_object(
    'verticais', to_jsonb(v_verticais),
    'papeis', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'slug',   p.slug,
        'nome',   p.nome,
        'area',   p.area,
        'camada', p.camada,
        'secoes', COALESCE((
          -- Rótulo da seção: fonte única module_subgrupos.label; os rótulos já cuidados da GE
          -- têm prioridade (acentuação/expansão), e há fallback legível por fim.
          SELECT jsonb_agg(DISTINCT COALESCE(
                   CASE a.subgrupo
                     WHEN 'inicio'            THEN 'Início'
                     WHEN 'financeiro'        THEN 'Financeiro'
                     WHEN 'administracao'     THEN 'Administração'
                     WHEN 'cadastros'         THEN 'Cadastros'
                     WHEN 'analises'          THEN 'Análises & Relatórios'
                     WHEN 'contratos_vendas'  THEN 'Contratos & Vendas'
                     WHEN 'docs_regulatorios' THEN 'Documentos Regulatórios'
                     WHEN 'controle_epis'     THEN 'Controle de EPIs'
                     ELSE NULL
                   END,
                   ms.label,
                   initcap(replace(a.subgrupo, '_', ' '))
                 ))
          FROM public.rbac_papel_acesso a
          LEFT JOIN public.module_subgrupos ms ON ms.id = a.subgrupo
          WHERE a.papel_slug = p.slug), '[]'::jsonb),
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

REVOKE ALL ON FUNCTION public.fn_acessos_papeis_rbac(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acessos_papeis_rbac(uuid) TO authenticated, service_role;
