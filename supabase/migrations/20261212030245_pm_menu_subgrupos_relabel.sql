-- P0 CEO 03/12 (cd75ccdd + complemento efe12cb3) — Menu P&M · Fatia 2 (display-only, sensível)
-- Rótulos crus "PM ROTINA"/"PM ESTUDIO"/"PM COMERCIAL"… vêm da função fn_modulos_sidebar_por_area,
-- que calcula secao_label por um CASE cujo ELSE faz REPLACE(UPPER(subgrupo),'_',' '). Os rótulos em
-- português já existem em module_subgrupos.label, mas a função IGNORAVA a tabela.
-- Fatia 2 (SÓ rótulo exibido, nenhum gate/ordem/acesso muda):
--   1) corrige os 5 rótulos ainda crus em module_subgrupos (pm_*), idempotente (só troca "Pm Xxx");
--   2) na função, para subgrupos pm_* passa a usar module_subgrupos.label (COALESCE → fallback antigo),
--      nos dois blocos de secao_label (área + compartilhado). Só a coluna secao_label muda.
-- Aditiva. RD-38: prova antes/depois no corpo da PR (BEGIN…ROLLBACK em produção, só leitura).

-- 1) rótulos em português para os subgrupos pm_* ainda crus (idempotente)
UPDATE module_subgrupos SET label = 'Comercial'              WHERE id = 'pm_comercial'    AND label = 'Pm Comercial';
UPDATE module_subgrupos SET label = 'Configurações'          WHERE id = 'pm_configuracao' AND label = 'Pm Configuracao';
UPDATE module_subgrupos SET label = 'Financeiro da produção' WHERE id = 'pm_financeiro'   AND label = 'Pm Financeiro';
UPDATE module_subgrupos SET label = 'Inteligência'           WHERE id = 'pm_inteligencia' AND label = 'Pm Inteligencia';
UPDATE module_subgrupos SET label = 'Produção'               WHERE id = 'pm_producao'     AND label = 'Pm Producao';

-- 2) função passa a usar module_subgrupos.label para os subgrupos pm_* (display-only)
CREATE OR REPLACE FUNCTION public.fn_modulos_sidebar_por_area(p_area_id text, p_company_id uuid DEFAULT NULL::uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(secao text, secao_label text, modulo_id text, nome text, rota text, icone text, ordem integer, status text, badge_label text, badge_color text, diferencial boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_role text; v_user_nivel text;
  v_aplicar_filtro_empresa boolean; v_aplicar_filtro_nivel boolean;
  v_ramos text[];
  v_papel_slug text;
  v_is_ps boolean := false;
BEGIN
  p_user_id := COALESCE(p_user_id, auth.uid());
  v_aplicar_filtro_empresa := (p_company_id IS NOT NULL);
  v_aplicar_filtro_nivel := (p_user_id IS NOT NULL);
  v_ramos := public.ramos_da_empresa(p_company_id);

  -- selo-interno-so-ps (P0 FC Pisos, CEO 01/12): o selo de estado é dado interno da PS.
  -- Só a equipe PS vê badge_label/badge_color; o cliente nunca. Gate no ponto de montagem.
  IF p_user_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM users u
      WHERE u.id = p_user_id AND u.system_role IN ('PS_ADMIN','PS_ADMIN_CVM','PS_SUPPORT')
    ) INTO v_is_ps;
  END IF;

  IF p_user_id IS NOT NULL AND p_area_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM user_areas_allowed uaa WHERE uaa.user_id = p_user_id AND uaa.restricted = true)
     AND NOT EXISTS (SELECT 1 FROM user_areas_allowed uaa WHERE uaa.user_id = p_user_id AND uaa.restricted = true AND p_area_id = ANY(uaa.areas_allowed))
     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p_user_id AND u.system_role IS NOT NULL)
  THEN RETURN; END IF;

  IF v_aplicar_filtro_nivel THEN
    SELECT u.role INTO v_user_role FROM users u WHERE u.id = p_user_id;
    v_user_nivel := public.fn_role_to_nivel(v_user_role);
  END IF;

  -- F1 (menu por papel RBAC): papel ativo do usuário nesta empresa, resolvido UMA vez.
  -- Usuário sem papel => v_papel_slug NULL => gate no-op (RD-97, nada muda). PS vê tudo.
  IF p_user_id IS NOT NULL AND p_company_id IS NOT NULL THEN
    SELECT us.papel_slug INTO v_papel_slug
    FROM public.user_scope us
    WHERE us.user_id = p_user_id AND us.company_id = p_company_id
      AND us.ativo = true AND us.papel_slug IS NOT NULL AND us.papel_slug <> ''
    LIMIT 1;
    IF v_papel_slug IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.users u WHERE u.id = p_user_id
        AND u.system_role IN ('PS_ADMIN','PS_ADMIN_CVM')) THEN
      v_papel_slug := NULL;
    END IF;
    -- MUDANÇA LGPD (CEO 01/12): o master (CLIENT_OWNER) deixa de ANULAR a Função. Só anula quando o papel é da
    -- camada 'propriedade' (dono/sócio — vê tudo). Papel não-propriedade vale mesmo sendo master (antes, qualquer
    -- master via o menu inteiro). Master SEM papel segue com v_papel_slug NULL (gate de papel no-op) e cai no gate de
    -- categoria sensível abaixo.
    IF v_papel_slug IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.rbac_papel rp WHERE rp.slug = v_papel_slug AND rp.camada = 'propriedade')
       AND EXISTS (SELECT 1 FROM public.tenant_user_roles t WHERE t.user_id = p_user_id AND t.company_id = p_company_id AND t.role = 'CLIENT_OWNER' AND t.is_active) THEN
      v_papel_slug := NULL;
    END IF;
  END IF;

  RETURN QUERY
  WITH
  modulos_pagos_empresa AS (
    SELECT DISTINCT pm.module_id FROM tenant_subscriptions ts
    JOIN plan_catalog pc ON pc.id = ts.plan_id JOIN plan_modules pm ON pm.plan_id = pc.id
    WHERE ts.status = 'active' AND pc.ativo = true AND ts.company_id = p_company_id
  ),
  todos AS (
    SELECT
      COALESCE(UPPER(mc.subgrupo), 'AREA')::text AS secao,
      CASE
        WHEN mc.subgrupo = 'inicio' THEN 'INÍCIO' WHEN mc.subgrupo = 'financeiro' THEN 'FINANCEIRO'
        WHEN mc.subgrupo = 'contratos_vendas' THEN 'CONTRATOS & VENDAS' WHEN mc.subgrupo = 'analises' THEN 'ANÁLISES & RELATÓRIOS'
        WHEN mc.subgrupo = 'inteligencia_protecao' THEN 'INTELIGÊNCIA & PROTEÇÃO' WHEN mc.subgrupo = 'cadastros' THEN 'CADASTROS'
        WHEN mc.subgrupo = 'administracao' THEN 'ADMINISTRAÇÃO' WHEN mc.subgrupo = 'docs_regulatorios' THEN 'DOCUMENTOS REGULATORIOS'
        WHEN mc.subgrupo = 'controle_epis' THEN 'CONTROLE DE EPIs' WHEN mc.subgrupo = 'producao_marketing' THEN 'PRODUCAO E MARKETING'
        WHEN mc.subgrupo = 'financeiro_recorrente' THEN 'FINANCEIRO RECORRENTE' WHEN mc.subgrupo = 'financeiro_unificado' THEN 'FINANCEIRO UNIFICADO'
        WHEN mc.subgrupo = 'visao_executiva' THEN 'VISAO EXECUTIVA' WHEN mc.subgrupo = 'crm_atendimento' THEN 'CRM E ATENDIMENTO'
        WHEN mc.subgrupo = 'vendas_propostas' THEN 'VENDAS E PROPOSTAS' WHEN mc.subgrupo = 'incidentes_riscos' THEN 'INCIDENTES E RISCOS'
        WHEN mc.subgrupo = 'quimicos_ambiente' THEN 'QUIMICOS E AMBIENTE' WHEN mc.subgrupo = 'saude_ocupacional' THEN 'SAUDE OCUPACIONAL'
        WHEN mc.subgrupo = 'compliance_legal' THEN 'COMPLIANCE LEGAL' WHEN mc.subgrupo = 'campo_mobile' THEN 'CAMPO MOBILE'
        WHEN mc.subgrupo IS NULL THEN UPPER(a.nome_menu) WHEN left(mc.subgrupo,3) = 'pm_' THEN COALESCE(NULLIF((SELECT ms.label FROM module_subgrupos ms WHERE ms.id = mc.subgrupo),''), REPLACE(UPPER(mc.subgrupo), '_', ' ')) ELSE REPLACE(UPPER(mc.subgrupo), '_', ' ')
      END::text AS secao_label,
      mc.id AS modulo_id, mc.nome,
      CASE
        WHEN COALESCE(mc.rota, a.rota_raiz || '/' || replace(mc.id, a.id || '_', '')) IS NULL THEN NULL
        WHEN p_area_id IS NULL OR p_area_id = '' THEN COALESCE(mc.rota, a.rota_raiz || '/' || replace(mc.id, a.id || '_', ''))
        ELSE (CASE
          WHEN COALESCE(mc.rota, a.rota_raiz) LIKE '%?area=%' OR COALESCE(mc.rota, a.rota_raiz) LIKE '%&area=%'
            THEN COALESCE(mc.rota, a.rota_raiz || '/' || replace(mc.id, a.id || '_', ''))
          WHEN COALESCE(mc.rota, '') LIKE '%#%' THEN SPLIT_PART(mc.rota, '#', 1)
            || (CASE WHEN SPLIT_PART(mc.rota, '#', 1) LIKE '%?%' THEN '&' ELSE '?' END) || 'area=' || p_area_id || '#' || SPLIT_PART(mc.rota, '#', 2)
          WHEN COALESCE(mc.rota, '') LIKE '%?%' THEN mc.rota || '&area=' || p_area_id
          ELSE COALESCE(mc.rota, a.rota_raiz || '/' || replace(mc.id, a.id || '_', '')) || '?area=' || p_area_id
        END)
      END AS rota,
      COALESCE(mc.icone, 'Box') AS icone, mc.ordem,
      COALESCE((SELECT CASE WHEN count(*)=0 THEN NULL WHEN count(*) FILTER (WHERE fc.status='pronto')=count(*) THEN 'pronto' WHEN count(*) FILTER (WHERE fc.status IN ('pronto','parcial','em_construcao'))>0 THEN 'parcial' ELSE 'previsto' END FROM feature_catalog fc WHERE fc.module_id = mc.id), NULL) AS status,
      CASE COALESCE((SELECT CASE WHEN count(*)=0 THEN NULL WHEN count(*) FILTER (WHERE fc.status='pronto')=count(*) THEN 'pronto' WHEN count(*) FILTER (WHERE fc.status IN ('pronto','parcial','em_construcao'))>0 THEN 'parcial' ELSE 'previsto' END FROM feature_catalog fc WHERE fc.module_id = mc.id), NULL)
        WHEN 'pronto' THEN 'Pronto' WHEN 'parcial' THEN 'Parcial' WHEN 'em_construcao' THEN 'Em construção' WHEN 'previsto' THEN 'Previsto' END AS badge_label,
      CASE COALESCE((SELECT CASE WHEN count(*)=0 THEN NULL WHEN count(*) FILTER (WHERE fc.status='pronto')=count(*) THEN 'pronto' WHEN count(*) FILTER (WHERE fc.status IN ('pronto','parcial','em_construcao'))>0 THEN 'parcial' ELSE 'previsto' END FROM feature_catalog fc WHERE fc.module_id = mc.id), NULL)
        WHEN 'pronto' THEN '#10b981' WHEN 'parcial' THEN '#C8941A' WHEN 'em_construcao' THEN '#3D2314' WHEN 'previsto' THEN '#94a3b8' END AS badge_color,
      COALESCE(mc.diferencial, false) AS diferencial,
      CASE
        WHEN mc.subgrupo = 'inicio' THEN 0 WHEN mc.subgrupo = 'financeiro' THEN 1 WHEN mc.subgrupo = 'contratos_vendas' THEN 2
        WHEN mc.subgrupo = 'analises' THEN 3 WHEN mc.subgrupo = 'inteligencia_protecao' THEN 4 WHEN mc.subgrupo = 'cadastros' THEN 5
        WHEN mc.subgrupo = 'administracao' THEN 9 WHEN mc.subgrupo = 'visao_executiva' THEN 0 WHEN mc.subgrupo = 'docs_regulatorios' THEN 1
        WHEN mc.subgrupo = 'producao_marketing' THEN 1 WHEN mc.subgrupo = 'controle_epis' THEN 2 WHEN mc.subgrupo = 'financeiro_recorrente' THEN 2
        WHEN mc.subgrupo = 'financeiro_unificado' THEN 3 WHEN mc.subgrupo = 'vendas_propostas' THEN 4 WHEN mc.subgrupo = 'crm_atendimento' THEN 5
        WHEN mc.subgrupo IS NOT NULL THEN 6 ELSE 10 END AS secao_ordem
    FROM module_catalog mc CROSS JOIN area_menu_config a
    WHERE mc.ativo = true AND mc.legacy = false AND mc.grupo = p_area_id AND a.id = p_area_id AND p_area_id IS NOT NULL
      AND (NOT v_aplicar_filtro_empresa OR mc.id IN (SELECT module_id FROM modulos_pagos_empresa))
      AND (NOT v_aplicar_filtro_empresa OR mc.ramos_aplicaveis IS NULL OR cardinality(mc.ramos_aplicaveis) = 0 OR mc.ramos_aplicaveis && v_ramos)

    UNION ALL

    SELECT
      COALESCE(UPPER(mc.subgrupo), 'COMPARTILHADO')::text AS secao,
      CASE
        WHEN mc.subgrupo = 'inicio' THEN 'INÍCIO' WHEN mc.subgrupo = 'financeiro' THEN 'FINANCEIRO'
        WHEN mc.subgrupo = 'contratos_vendas' THEN 'CONTRATOS & VENDAS' WHEN mc.subgrupo = 'analises' THEN 'ANÁLISES & RELATÓRIOS'
        WHEN mc.subgrupo = 'inteligencia_protecao' THEN 'INTELIGÊNCIA & PROTEÇÃO' WHEN mc.subgrupo = 'cadastros' THEN 'CADASTROS'
        WHEN mc.subgrupo = 'administracao' THEN 'ADMINISTRAÇÃO' WHEN mc.subgrupo = 'financeiro_recorrente' THEN 'FINANCEIRO RECORRENTE'
        WHEN mc.subgrupo = 'financeiro_unificado' THEN 'FINANCEIRO UNIFICADO' WHEN mc.subgrupo = 'visao_executiva' THEN 'VISAO EXECUTIVA'
        WHEN mc.subgrupo = 'crm_atendimento' THEN 'CRM E ATENDIMENTO' WHEN mc.subgrupo = 'vendas_propostas' THEN 'VENDAS E PROPOSTAS'
        WHEN mc.subgrupo IS NULL THEN 'COMPARTILHADO' WHEN left(mc.subgrupo,3) = 'pm_' THEN COALESCE(NULLIF((SELECT ms.label FROM module_subgrupos ms WHERE ms.id = mc.subgrupo),''), REPLACE(UPPER(mc.subgrupo), '_', ' ')) ELSE REPLACE(UPPER(mc.subgrupo), '_', ' ')
      END::text AS secao_label,
      mc.id AS modulo_id, mc.nome,
      CASE
        WHEN mc.rota IS NULL THEN NULL WHEN p_area_id IS NULL OR p_area_id = '' THEN mc.rota
        WHEN mc.rota LIKE '%?area=%' OR mc.rota LIKE '%&area=%' THEN mc.rota
        WHEN mc.rota LIKE '%#%' THEN SPLIT_PART(mc.rota, '#', 1)
          || (CASE WHEN SPLIT_PART(mc.rota, '#', 1) LIKE '%?%' THEN '&' ELSE '?' END) || 'area=' || p_area_id || '#' || SPLIT_PART(mc.rota, '#', 2)
        WHEN mc.rota LIKE '%?%' THEN mc.rota || '&area=' || p_area_id ELSE mc.rota || '?area=' || p_area_id
      END AS rota,
      COALESCE(mc.icone, 'Box') AS icone, mc.ordem,
      COALESCE((SELECT CASE WHEN count(*)=0 THEN NULL WHEN count(*) FILTER (WHERE fc.status='pronto')=count(*) THEN 'pronto' WHEN count(*) FILTER (WHERE fc.status IN ('pronto','parcial','em_construcao'))>0 THEN 'parcial' ELSE 'previsto' END FROM feature_catalog fc WHERE fc.module_id = mc.id), NULL) AS status,
      CASE COALESCE((SELECT CASE WHEN count(*)=0 THEN NULL WHEN count(*) FILTER (WHERE fc.status='pronto')=count(*) THEN 'pronto' WHEN count(*) FILTER (WHERE fc.status IN ('pronto','parcial','em_construcao'))>0 THEN 'parcial' ELSE 'previsto' END FROM feature_catalog fc WHERE fc.module_id = mc.id), NULL)
        WHEN 'pronto' THEN 'Pronto' WHEN 'parcial' THEN 'Parcial' WHEN 'em_construcao' THEN 'Em construção' WHEN 'previsto' THEN 'Previsto' END AS badge_label,
      CASE COALESCE((SELECT CASE WHEN count(*)=0 THEN NULL WHEN count(*) FILTER (WHERE fc.status='pronto')=count(*) THEN 'pronto' WHEN count(*) FILTER (WHERE fc.status IN ('pronto','parcial','em_construcao'))>0 THEN 'parcial' ELSE 'previsto' END FROM feature_catalog fc WHERE fc.module_id = mc.id), NULL)
        WHEN 'pronto' THEN '#10b981' WHEN 'parcial' THEN '#C8941A' WHEN 'em_construcao' THEN '#3D2314' WHEN 'previsto' THEN '#94a3b8' END AS badge_color,
      COALESCE(mc.diferencial, false) AS diferencial,
      CASE
        WHEN mc.subgrupo = 'inicio' THEN 0 WHEN mc.subgrupo = 'financeiro' THEN 1 WHEN mc.subgrupo = 'contratos_vendas' THEN 2
        WHEN mc.subgrupo = 'analises' THEN 3 WHEN mc.subgrupo = 'inteligencia_protecao' THEN 4 WHEN mc.subgrupo = 'cadastros' THEN 5
        WHEN mc.subgrupo = 'administracao' THEN 9 WHEN mc.subgrupo = 'visao_executiva' THEN 0 WHEN mc.subgrupo = 'financeiro_recorrente' THEN 2
        WHEN mc.subgrupo = 'financeiro_unificado' THEN 3 WHEN mc.subgrupo = 'vendas_propostas' THEN 4 WHEN mc.subgrupo = 'crm_atendimento' THEN 5
        ELSE 7 END AS secao_ordem
    FROM module_catalog mc
    WHERE mc.ativo = true AND mc.legacy = false AND mc.is_shared = true
      AND mc.surface_in_groups @> ARRAY[p_area_id]::text[] AND mc.grupo != p_area_id AND p_area_id IS NOT NULL
      AND (NOT v_aplicar_filtro_empresa OR mc.ramos_aplicaveis IS NULL OR cardinality(mc.ramos_aplicaveis) = 0 OR mc.ramos_aplicaveis && v_ramos)
  )
  SELECT t.secao, t.secao_label, t.modulo_id, t.nome, t.rota, t.icone, t.ordem, t.status,
    -- selo-interno-so-ps: badge só para a equipe PS; cliente recebe NULL.
    CASE WHEN v_is_ps THEN t.badge_label END AS badge_label,
    CASE WHEN v_is_ps THEN t.badge_color END AS badge_color,
    t.diferencial
  FROM todos t
  WHERE (NOT v_aplicar_filtro_nivel OR NOT EXISTS (
    SELECT 1 FROM permissoes_nivel pn WHERE pn.modulo_id = t.modulo_id AND pn.nivel = v_user_nivel AND pn.pode_ver = false))
    AND NOT (
      t.modulo_id IN ('oficina_aprovacao_cliente','oficina_comissao','oficina_whatsapp_ia')
      AND p_company_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM tenant_user_roles tur
                  WHERE tur.user_id = p_user_id AND tur.company_id = p_company_id
                    AND tur.role = 'OFICINA_MECANICO' AND tur.is_active = true))
    AND (
      NOT COALESCE((SELECT mc2.so_ps FROM module_catalog mc2 WHERE mc2.id = t.modulo_id), false)
      OR EXISTS (SELECT 1 FROM users u2 WHERE u2.id = p_user_id
                 AND u2.system_role IN ('PS_ADMIN','PS_ADMIN_CVM')))
    AND (
      NOT COALESCE((SELECT mc3.so_demo FROM module_catalog mc3 WHERE mc3.id = t.modulo_id), false)
      OR (p_company_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM companies c3 WHERE c3.id = p_company_id AND c3.is_demo = true)))
    AND (
      (SELECT mc4.ehs_modulo FROM module_catalog mc4 WHERE mc4.id = t.modulo_id) IS NULL
      OR p_company_id IS NULL
      OR CASE
           WHEN EXISTS (SELECT 1 FROM empresa_ehs_modulo e WHERE e.company_id = p_company_id)
             THEN EXISTS (
               SELECT 1 FROM empresa_ehs_modulo e
               WHERE e.company_id = p_company_id
                 AND (e.modulo = 'completo'
                      OR e.modulo = (SELECT mc4.ehs_modulo FROM module_catalog mc4 WHERE mc4.id = t.modulo_id)))
           ELSE (SELECT mc4.ehs_modulo FROM module_catalog mc4 WHERE mc4.id = t.modulo_id) <> 'completo'
         END)
    AND (
      v_papel_slug IS NULL
      OR (SELECT mcp.subgrupo FROM module_catalog mcp WHERE mcp.id = t.modulo_id) = 'inicio'
      OR EXISTS (SELECT 1 FROM rbac_papel_acesso rpa
                 WHERE rpa.papel_slug = v_papel_slug
                   AND rpa.subgrupo = (SELECT mcp.subgrupo FROM module_catalog mcp WHERE mcp.id = t.modulo_id))
      OR EXISTS (SELECT 1 FROM rbac_papel_modulo rpm
                 WHERE rpm.papel_slug = v_papel_slug AND rpm.module_id = t.modulo_id))
    -- GATE CATEGORIA SENSÍVEL (emergência LGPD, CEO 01/12): tela com categoria_sensivel só aparece se
    -- fn_acesso_categoria_ok for true. Tela não sensível (categoria NULL) => fn devolve true (nada muda). Sem
    -- usuário/empresa no contexto o menu não é personalizado; o link direto é coberto por fn_pode_acessar_rota.
    AND (
      p_user_id IS NULL OR p_company_id IS NULL
      OR (SELECT mcx.categoria_sensivel FROM module_catalog mcx WHERE mcx.id = t.modulo_id) IS NULL
      OR public.fn_acesso_categoria_ok(p_company_id, p_user_id, (SELECT mcx.categoria_sensivel FROM module_catalog mcx WHERE mcx.id = t.modulo_id)))
    -- VENDEDOR sem BI da Planta (CEO 01/12): os papéis de vendedor não recebem industrial_bi_planta (que entra por
    -- 'inicio'). No-op para qualquer outro papel. Os demais papéis que veem o BI da Planta continuam vendo.
    AND NOT (t.modulo_id = 'industrial_bi_planta' AND v_papel_slug IN ('industria_comercial','crm_vendedor'))
  ORDER BY COALESCE((SELECT aso.ordem FROM area_secao_ordem aso WHERE aso.area_slug = p_area_id AND aso.secao = t.secao AND aso.ativo = true), t.secao_ordem), t.ordem;
END $function$;

-- Guarda da função (check-fn-guards · RD-52): CREATE OR REPLACE preserva os grants, mas a régua exige o
-- REVOKE explícito na própria migration. Mantém o estado vivo (authenticated + service_role; anon nunca teve).
REVOKE ALL ON FUNCTION public.fn_modulos_sidebar_por_area(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_modulos_sidebar_por_area(text, uuid, uuid) TO authenticated, service_role;
