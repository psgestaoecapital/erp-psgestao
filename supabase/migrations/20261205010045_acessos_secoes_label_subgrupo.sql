-- Acessos da agência (P&M · PARTE 2): o "o que vai ver" rotula as seções pelo module_subgrupos.label.
-- =============================================================================
-- Até aqui, a RPC de leitura fn_acessos_papeis_rbac montava o nome das seções por um CASE fixo
-- (só as seções da GE) e, no resto, por initcap(slug) — então as seções da agência apareciam como
-- "Pm Comercial", "Pm Financeiro", "Pm Producao"… no resumo "Esta função vê:" e no menu.
-- Esta migration:
--   1) dá rótulo amigável (fonte única: module_subgrupos.label) aos subgrupos P&M que ficaram com
--      o label auto-gerado;
--   2) faz a RPC rotular as seções POR module_subgrupos.label, mantendo os rótulos já cuidados da GE
--      e um fallback legível.
-- Aditivo/idempotente. NÃO toca dado de empresa (só catálogo module_subgrupos e uma RPC de leitura).
-- Não mexe em grupo/ordem/ativo dos subgrupos (só o texto do label), para não mover seções do menu.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) Rótulos amigáveis dos subgrupos P&M (catálogo global; só o texto do label).
-- -----------------------------------------------------------------------------
UPDATE public.module_subgrupos SET label = 'Comercial'     WHERE id = 'pm_comercial'    AND label <> 'Comercial';
UPDATE public.module_subgrupos SET label = 'Produção'      WHERE id = 'pm_producao'      AND label <> 'Produção';
UPDATE public.module_subgrupos SET label = 'Configurações' WHERE id = 'pm_configuracao'  AND label <> 'Configurações';
UPDATE public.module_subgrupos SET label = 'Financeiro'    WHERE id = 'pm_financeiro'    AND label <> 'Financeiro';
UPDATE public.module_subgrupos SET label = 'Inteligência'  WHERE id = 'pm_inteligencia'  AND label <> 'Inteligência';

-- -----------------------------------------------------------------------------
-- 2) A RPC passa a rotular as seções pelo module_subgrupos.label (fonte única),
--    preservando os rótulos já cuidados da GE e um fallback legível.
--    Corpo idêntico ao vivo, só o cálculo de 'secoes' muda.
-- -----------------------------------------------------------------------------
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

-- Guarda de função (REVOKE anon + GRANT por papel): mantém o estado vivo (authenticated + service_role),
-- deixando explícito no texto da migration que a RPC de leitura não é aberta a anônimo.
REVOKE ALL ON FUNCTION public.fn_acessos_papeis_rbac(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acessos_papeis_rbac(uuid) TO authenticated, service_role;
