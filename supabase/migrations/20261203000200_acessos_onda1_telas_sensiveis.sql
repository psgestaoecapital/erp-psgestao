-- Acessos · Onda 1 — trava de emergência das telas sensíveis (P0 · LGPD · CEO 01/12 08:09).
-- Tira as telas sensíveis (Financeiro, Pessoas, Custo/Margem) de quem não deve ver, no MENU e no LINK direto,
-- sem mudar nenhum dado de cliente. A proteção no banco (RLS por categoria) é a Onda 2.
-- ADITIVA: coluna nova + tabela nova + funções novas + CREATE OR REPLACE de 4 funções existentes (menu, rota, os
-- dois RPCs de cadastro). Nenhum DML em tabela de domínio.

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1) Catálogo: marca as telas sensíveis por categoria (lista explícita de module_catalog.id; revista uma a uma).
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.module_catalog ADD COLUMN IF NOT EXISTS categoria_sensivel text NULL;
ALTER TABLE public.module_catalog DROP CONSTRAINT IF EXISTS module_catalog_categoria_sensivel_chk;
ALTER TABLE public.module_catalog ADD CONSTRAINT module_catalog_categoria_sensivel_chk
  CHECK (categoria_sensivel IS NULL OR categoria_sensivel IN ('financeiro','pessoas','custo_margem'));

-- idempotente: zera a marca das listas abaixo e remarca (assim a migration pode rodar mais de uma vez sem sobra).
UPDATE public.module_catalog SET categoria_sensivel = 'financeiro' WHERE id = ANY (ARRAY[
  '49af8f38-9262-41a9-844c-132d8fee4e36',  -- Conexões Bancárias
  'conciliacao_geral',                     -- Conciliação Bancária
  'previsao_caixa',                        -- Previsão de Caixa
  'dre_analise','dre_consolidado','resultado_dre',  -- DRE (análise, consolidado, divisional)
  'analises_financeiras',                  -- Análises Financeiras
  'ge_analises_dre_configurar',            -- Configurar DRE
  'ge_prev_visao_caixa_dre',               -- Visão de caixa (DRE caixa)
  'financeiro_cartoes','financeiro_extrato_ge','financeiro_fluxo_caixa_ge','financeiro_inadimplentes_ge',
  'financeiro_listagem_pagar','financeiro_listagem_receber','financeiro_meus_relatorios','financeiro_razao_ge',
  'financeiro_remessa_pagamento','financeiro_renegociacao','financeiro_saude_ge','financiamento','ge_financeiro_contas',
  'caixa_grupo',                           -- Caixa do dia do grupo (dinheiro; está em 'inicio')
  'ge_recorrencias_ps',                    -- Lançamentos recorrentes (receita e despesa)
  'hub_permutas',                          -- Permutas (liquidação financeira GE)
  'ind_painel_financeiro',                 -- BI Financeiro da Diretoria (Inteligência Financeira)
  'services_dashboard_saas','services_mensalidade_gestao','services_cobranca_recorrente',  -- MRR/mensalidades/cobrança
  'pm_cobranca_etapa','pm_comissao',       -- Cobrança por etapa / Comissão (R$)
  'odonto_convenios'                       -- Convênios / TISS (faturamento)
]);

UPDATE public.module_catalog SET categoria_sensivel = 'pessoas' WHERE id = ANY (ARRAY[
  'compliance_ponto',                      -- Ponto Eletrônico (/dashboard/ehs/ponto)
  'industrial_folha_pagamento',            -- Folha
  'industrial_ponto_eletronico',           -- Ponto
  'industrial_rh_bi',                      -- Painel de RH (BI de RH)
  'industrial_rh_pessoas',                 -- Pessoas (RH)
  'produtividade',                         -- Postos e vagas (headcount; subgrupo recursos_humanos)
  'projetos_mao_obra'                      -- Mão de Obra
]);

UPDATE public.module_catalog SET categoria_sensivel = 'custo_margem' WHERE id = ANY (ARRAY[
  'agro_pec_financeiro',                   -- Custo de Produção
  'commerce_custo_config',                 -- Config de custo
  'commerce_margem_negativa',              -- Vendendo abaixo do custo
  'custeio_a_dashboard_custos','custeio_a_fechamento_mensal','custeio_a_anomaly_detection',
  'custeio_a_classificacao_ia','custeio_a_ldn_config','custeio_a_regras_rateio',  -- Custeio (operação): custo/rateio
  'ge_centros_custo',                      -- Centros de Custo (configuração de custo)
  'projetos_exec_custos',                  -- Custos (obras)
  'odonto_rentabilidade','odonto_custeio', -- Rentabilidade / Custeio de procedimentos
  'pm_margem_job','pm_rentabilidade','pm_ia_preco_otimo'  -- Margem por job / Rentabilidade / preço sobre custo
]);

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2) Regra de NÍVEL sem papel: categorias sensíveis liberadas por user_companies.role.
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.rbac_nivel_categoria (
  nivel     text NOT NULL,
  categoria text NOT NULL CHECK (categoria IN ('financeiro','pessoas','custo_margem')),
  PRIMARY KEY (nivel, categoria)
);
ALTER TABLE public.rbac_nivel_categoria ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rbac_nivel_categoria_sel ON public.rbac_nivel_categoria;
CREATE POLICY rbac_nivel_categoria_sel ON public.rbac_nivel_categoria FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.rbac_nivel_categoria FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.rbac_nivel_categoria FROM authenticated;
GRANT SELECT ON public.rbac_nivel_categoria TO authenticated;
GRANT ALL ON public.rbac_nivel_categoria TO service_role;

INSERT INTO public.rbac_nivel_categoria (nivel, categoria) VALUES
  ('socio','financeiro'),('socio','pessoas'),('socio','custo_margem'),
  ('diretor','financeiro'),('diretor','pessoas'),('diretor','custo_margem'),
  ('adm','financeiro'),('adm','pessoas'),('adm','custo_margem'),
  ('admin','financeiro'),('admin','pessoas'),('admin','custo_margem'),
  ('owner','financeiro'),('owner','pessoas'),('owner','custo_margem'),
  ('acesso_total','financeiro'),('acesso_total','pessoas'),('acesso_total','custo_margem'),
  ('financeiro','financeiro'),('financeiro','custo_margem'),
  ('contador','financeiro'),('contador','custo_margem'),
  ('diretor_area','financeiro'),('diretor_area','custo_margem'),
  ('gerente','custo_margem'),
  ('gerente_planta','custo_margem'),
  ('gerente_processo','custo_margem'),
  ('rh_industrial','pessoas')
ON CONFLICT (nivel, categoria) DO NOTHING;

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3) Função única de decisão. true = pode ver a categoria; false = não pode.
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_acesso_categoria_ok(p_company_id uuid, p_user_id uuid, p_categoria text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_papel text; v_camada text;
BEGIN
  -- 1) tela não sensível
  IF p_categoria IS NULL THEN RETURN true; END IF;
  -- sem usuário resolvido: sensível é fail-closed (nunca vaza por falta de contexto).
  IF p_user_id IS NULL THEN RETURN false; END IF;
  -- 2) equipe PS (system_role começa com PS_)
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id AND left(u.system_role, 3) = 'PS_') THEN
    RETURN true;
  END IF;
  -- 3) usuário COM papel ativo na empresa
  IF p_company_id IS NOT NULL THEN
    SELECT us.papel_slug INTO v_papel
    FROM public.user_scope us
    WHERE us.user_id = p_user_id AND us.company_id = p_company_id
      AND us.ativo = true AND us.papel_slug IS NOT NULL AND us.papel_slug <> ''
    LIMIT 1;
    IF v_papel IS NOT NULL THEN
      SELECT rp.camada INTO v_camada FROM public.rbac_papel rp WHERE rp.slug = v_papel;
      IF v_camada = 'propriedade' THEN RETURN true; END IF;  -- dono/sócio: vê tudo
      RETURN true;  -- papel não-propriedade: deixa a decisão para o gate de papel que já existe (menu/rota)
    END IF;
  END IF;
  -- 4) SEM papel: true se algum user_companies.role do usuário (naquela empresa) tem a categoria.
  --    CLIENT_OWNER (master) NÃO entra nessa conta — master sem papel depende só do nível.
  RETURN EXISTS (
    SELECT 1
    FROM public.user_companies uc
    JOIN public.rbac_nivel_categoria rnc ON rnc.nivel = uc.role AND rnc.categoria = p_categoria
    WHERE uc.user_id = p_user_id
      AND (p_company_id IS NULL OR uc.company_id = p_company_id)
  );
END $fn$;
REVOKE ALL ON FUNCTION public.fn_acesso_categoria_ok(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acesso_categoria_ok(uuid, uuid, text) TO authenticated, service_role;

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4) MENU por papel + categoria sensível (CREATE OR REPLACE do corpo vivo + 3 mudanças cirúrgicas, marcadas LGPD 01/12).
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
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
BEGIN
  p_user_id := COALESCE(p_user_id, auth.uid());
  v_aplicar_filtro_empresa := (p_company_id IS NOT NULL);
  v_aplicar_filtro_nivel := (p_user_id IS NOT NULL);
  v_ramos := public.ramos_da_empresa(p_company_id);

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
        WHEN mc.subgrupo IS NULL THEN UPPER(a.nome_menu) ELSE REPLACE(UPPER(mc.subgrupo), '_', ' ')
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
        WHEN mc.subgrupo IS NULL THEN 'COMPARTILHADO' ELSE REPLACE(UPPER(mc.subgrupo), '_', ' ')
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
  SELECT t.secao, t.secao_label, t.modulo_id, t.nome, t.rota, t.icone, t.ordem, t.status, t.badge_label, t.badge_color, t.diferencial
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
-- ACL preservada (check_fn_guards): SECURITY DEFINER só para authenticated/service_role, nunca anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_modulos_sidebar_por_area(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_modulos_sidebar_por_area(text, uuid, uuid) TO authenticated, service_role;

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 5) LINK DIRETO: fn_pode_acessar_rota. Gate de categoria sensível ANTES dos fail-open (bloqueia o link); master não
--    anula a Função; modo consolidado exige o OK em TODAS as empresas. O resto delega ao menu (fonte única).
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_pode_acessar_rota(p_rota text, p_area_id text DEFAULT NULL::text, p_company_id uuid DEFAULT NULL::uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_papel_slug text;
  v_rota_base  text;
  v_area       text;
  v_rota_raiz  text;
  v_mod        text;
  v_sub        text;
  v_categoria  text;
BEGIN
  p_user_id := COALESCE(p_user_id, auth.uid());
  IF p_user_id IS NULL THEN RETURN true; END IF;

  IF EXISTS (SELECT 1 FROM public.users u
             WHERE u.id = p_user_id AND u.system_role IN ('PS_ADMIN','PS_ADMIN_CVM')) THEN
    RETURN true;
  END IF;

  v_rota_base := split_part(split_part(COALESCE(p_rota,''), '?', 1), '#', 1);
  v_rota_base := regexp_replace(v_rota_base, '/+$', '');
  IF v_rota_base = '' THEN v_rota_base := '/dashboard'; END IF;
  IF v_rota_base = '/dashboard' THEN RETURN true; END IF;

  -- Papel ativo do usuário nesta empresa (idêntico à F1, uma fonte de verdade).
  IF p_company_id IS NOT NULL THEN
    SELECT us.papel_slug INTO v_papel_slug
    FROM public.user_scope us
    WHERE us.user_id = p_user_id AND us.company_id = p_company_id
      AND us.ativo = true AND us.papel_slug IS NOT NULL AND us.papel_slug <> ''
    LIMIT 1;
  END IF;

  -- GATE CATEGORIA SENSÍVEL (emergência LGPD, CEO 01/12): acha o módulo dono da rota (a maior rota que casa, entre
  -- TODOS os módulos sensíveis) e, se a tela é sensível, exige fn_acesso_categoria_ok ANTES de qualquer fail-open —
  -- é o que bloqueia o link direto para quem não pode. Modo consolidado (sem empresa única): exige o OK em TODAS as
  -- empresas do usuário (rota não sensível segue liberada).
  SELECT mc.categoria_sensivel INTO v_categoria
  FROM public.module_catalog mc
  WHERE mc.ativo = true AND mc.legacy = false AND mc.categoria_sensivel IS NOT NULL AND mc.rota IS NOT NULL
    AND regexp_replace(split_part(split_part(mc.rota,'?',1),'#',1), '/+$', '') <> ''
    AND ( v_rota_base = regexp_replace(split_part(split_part(mc.rota,'?',1),'#',1), '/+$', '')
       OR v_rota_base LIKE regexp_replace(split_part(split_part(mc.rota,'?',1),'#',1), '/+$', '') || '/%' )
  ORDER BY length(regexp_replace(split_part(split_part(mc.rota,'?',1),'#',1), '/+$', '')) DESC
  LIMIT 1;
  IF v_categoria IS NOT NULL THEN
    IF p_company_id IS NOT NULL THEN
      IF NOT public.fn_acesso_categoria_ok(p_company_id, p_user_id, v_categoria) THEN RETURN false; END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.user_id = p_user_id)
         OR EXISTS (SELECT 1 FROM public.user_companies uc
                    WHERE uc.user_id = p_user_id
                      AND NOT public.fn_acesso_categoria_ok(uc.company_id, p_user_id, v_categoria)) THEN
        RETURN false;
      END IF;
    END IF;
  END IF;

  -- Master (CLIENT_OWNER): "vê tudo" SÓ quando não tem papel OU o papel é de propriedade (LGPD: master não anula a
  -- Função). Papel não-propriedade cai no gate de papel abaixo (via menu).
  IF p_company_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.tenant_user_roles t WHERE t.user_id = p_user_id AND t.company_id = p_company_id AND t.role = 'CLIENT_OWNER' AND t.is_active)
     AND (v_papel_slug IS NULL OR EXISTS (SELECT 1 FROM public.rbac_papel rp WHERE rp.slug = v_papel_slug AND rp.camada = 'propriedade')) THEN
    RETURN true;
  END IF;

  -- Sem papel definido => RD-97: libera (o gate sensível acima já tratou as telas sensíveis).
  IF v_papel_slug IS NULL THEN RETURN true; END IF;

  v_area := NULLIF(replace(COALESCE(p_area_id,''), '-', '_'), '');
  IF v_area IS NULL THEN RETURN true; END IF;

  SELECT a.rota_raiz INTO v_rota_raiz FROM public.area_menu_config a WHERE a.id = v_area;
  IF v_rota_raiz IS NOT NULL AND v_rota_base = regexp_replace(split_part(v_rota_raiz,'?',1), '/+$', '') THEN
    RETURN true;
  END IF;

  WITH area_mods AS (
    SELECT mc.id,
           mc.subgrupo,
           regexp_replace(split_part(split_part(COALESCE(mc.rota,''), '?', 1), '#', 1), '/+$', '') AS rbase
    FROM public.module_catalog mc
    WHERE mc.ativo = true AND mc.legacy = false
      AND ( mc.grupo = v_area
         OR (mc.is_shared = true AND mc.surface_in_groups @> ARRAY[v_area]::text[]) )
  )
  SELECT am.id, am.subgrupo INTO v_mod, v_sub
  FROM area_mods am
  WHERE am.rbase <> ''
    AND ( v_rota_base = am.rbase
       OR (am.id <> v_area AND v_rota_base LIKE am.rbase || '/%') )
  ORDER BY length(am.rbase) DESC
  LIMIT 1;

  IF v_mod IS NULL THEN RETURN true; END IF;
  IF v_sub = 'inicio' THEN RETURN true; END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.fn_modulos_sidebar_por_area(v_area, p_company_id, p_user_id) m
    WHERE m.modulo_id = v_mod
  );
END
$function$;
-- ACL preservada (check_fn_guards): SECURITY DEFINER só para authenticated/service_role, nunca anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_pode_acessar_rota(text, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pode_acessar_rota(text, text, uuid, uuid) TO authenticated, service_role;

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 6) Selo na lista de pessoas: categorias sensíveis que cada pessoa VÊ, pela mesma decisão (fn_acesso_categoria_ok).
--    Mesma guarda da fn_acessos_empresa_contexto (fn_acessos_pode_gerir).
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_acessos_categorias_empresa(p_company_id uuid)
RETURNS TABLE (user_id uuid, categorias text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
BEGIN
  IF NOT public.fn_acessos_pode_gerir(p_company_id) THEN
    RAISE EXCEPTION 'Sem permissão para gerir acessos desta empresa';
  END IF;
  RETURN QUERY
  SELECT uc.user_id,
         ARRAY(SELECT c FROM unnest(ARRAY['financeiro','pessoas','custo_margem']) c
               WHERE public.fn_acesso_categoria_ok(p_company_id, uc.user_id, c))
  FROM public.user_companies uc
  WHERE uc.company_id = p_company_id;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_acessos_categorias_empresa(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acessos_categorias_empresa(uuid) TO authenticated, service_role;

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 7) Cadastro nasce fechado (servidor): recusa área vazia. (adm/acesso_total já são recusados — provado no gate.)
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Patch ADITIVO por wrapper de validação: em vez de reescrever as duas RPCs grandes, uma função valida a entrada e
-- as RPCs chamam logo no início. Mantém o corpo vivo intacto (menos risco), e a regra fica num só lugar (testável).
-- p_permite_nulo=true (edição): NULL = "não mexe nas áreas"; array vazio explícito ainda é recusado.
-- p_permite_nulo=false (convite/novo): NULL ou vazio = recusado (o cadastro não nasce com tudo liberado).
CREATE OR REPLACE FUNCTION public.fn_acessos_areas_obrigatorias(p_areas text[], p_permite_nulo boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public','pg_temp'
AS $fn$
BEGIN
  IF (p_areas IS NULL AND NOT p_permite_nulo) OR (p_areas IS NOT NULL AND cardinality(p_areas) = 0) THEN
    RAISE EXCEPTION 'Escolha ao menos uma área: o cadastro não nasce com tudo liberado (LGPD).' USING ERRCODE = 'P0001';
  END IF;
END $fn$;

-- fn_acessos_convidar_pessoa: corpo vivo + recusa de área vazia (novo cadastro). Mantém as travas existentes
-- (adm/acesso_total recusados, áreas contratadas, plantas, master só por master).
CREATE OR REPLACE FUNCTION public.fn_acessos_convidar_pessoa(p_company_id uuid, p_email text, p_nome text DEFAULT NULL::text, p_areas text[] DEFAULT NULL::text[], p_role text DEFAULT 'viewer'::text, p_plantas uuid[] DEFAULT NULL::uuid[], p_horario jsonb DEFAULT NULL::jsonb, p_papel_gestao text DEFAULT 'CLIENT_VIEWER'::text, p_base_url text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_email text := lower(btrim(coalesce(p_email,''))); v_role text := lower(btrim(coalesce(p_role,'viewer')));
  v_papel text := upper(btrim(coalesce(p_papel_gestao,'CLIENT_VIEWER'))); v_caller uuid := auth.uid();
  v_caller_owner boolean; v_uid uuid; v_invite_id uuid; v_code text; v_contratadas text[]; v_bad text[];
  v_link text; v_mail jsonb; v_empresa text;
BEGIN
  IF NOT public.fn_acessos_pode_gerir(p_company_id) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Sem permissão para gerir acessos desta empresa.'); END IF;
  -- LGPD (CEO 01/12): o cadastro nasce fechado — área é obrigatória.
  PERFORM public.fn_acessos_areas_obrigatorias(p_areas, false);
  IF v_email = '' OR position('@' in v_email) = 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe um e-mail válido.'); END IF;
  IF v_papel NOT IN ('CLIENT_OWNER','CLIENT_MANAGER','CLIENT_OPERATOR','CLIENT_VIEWER') THEN v_papel := 'CLIENT_VIEWER'; END IF;
  v_caller_owner := EXISTS (SELECT 1 FROM tenant_user_roles WHERE user_id=v_caller AND company_id=p_company_id AND role='CLIENT_OWNER' AND is_active=true)
                 OR EXISTS (SELECT 1 FROM users WHERE id=v_caller AND system_role IN ('PS_ADMIN','PS_ADMIN_CVM'));
  IF v_papel='CLIENT_OWNER' AND NOT v_caller_owner THEN RETURN jsonb_build_object('ok', false, 'erro', 'Só um master pode conceder o papel de master.'); END IF;
  IF v_role IN ('adm','admin','acesso_total','ps_admin','adm_investimentos') OR public.fn_role_to_nivel(v_role)='administrador' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Nível não permitido (sem escalação para admin).'); END IF;

  SELECT array_agg(area_slug) INTO v_contratadas FROM fn_empresa_areas_status(p_company_id) WHERE habilitada;
  IF p_areas IS NOT NULL THEN
    SELECT array_agg(a) INTO v_bad FROM unnest(p_areas) a WHERE a <> ALL(COALESCE(v_contratadas,'{}'));
    IF v_bad IS NOT NULL AND cardinality(v_bad) > 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Área(s) não contratada(s): '||array_to_string(v_bad,', ')); END IF;
  END IF;
  IF p_plantas IS NOT NULL AND cardinality(p_plantas) > 0 THEN
    IF EXISTS (SELECT 1 FROM unnest(p_plantas) pid WHERE NOT EXISTS (SELECT 1 FROM industrial_plants ip WHERE ip.id=pid AND ip.company_id=p_company_id)) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Planta(s) não pertencem a esta empresa.'); END IF;
  END IF;

  SELECT id INTO v_uid FROM users WHERE lower(email)=v_email LIMIT 1;

  IF v_uid IS NOT NULL THEN
    INSERT INTO user_companies (user_id, company_id, role, created_at) VALUES (v_uid, p_company_id, v_role, now())
      ON CONFLICT (user_id, company_id) DO UPDATE SET role=EXCLUDED.role;
    INSERT INTO tenant_user_roles (user_id, company_id, role, is_active, assigned_by, assigned_at, observacao)
      VALUES (v_uid, p_company_id, v_papel, true, v_caller, now(), 'Vinculado via Acessos')
      ON CONFLICT (user_id, company_id) DO UPDATE SET role=EXCLUDED.role, is_active=true, assigned_by=v_caller, assigned_at=now();
    IF p_areas IS NOT NULL AND cardinality(p_areas) > 0 THEN
      INSERT INTO user_areas_allowed (user_id, areas_allowed, restricted, motivo, granted_by, granted_at, updated_at)
        VALUES (v_uid, p_areas, true, 'Concedido via Acessos', v_caller, now(), now())
        ON CONFLICT (user_id) DO UPDATE SET areas_allowed=EXCLUDED.areas_allowed, restricted=true, granted_by=v_caller, updated_at=now();
    END IF;
    IF p_plantas IS NOT NULL AND cardinality(p_plantas) > 0 THEN
      DELETE FROM user_plantas WHERE user_id=v_uid AND company_id=p_company_id;
      INSERT INTO user_plantas (user_id, plant_id, company_id) SELECT v_uid, pid, p_company_id FROM unnest(p_plantas) pid ON CONFLICT (user_id, plant_id) DO NOTHING;
    END IF;
    IF p_horario IS NOT NULL AND p_horario <> 'null'::jsonb THEN
      INSERT INTO user_horario_acesso (user_id, company_id, dias_semana, hora_inicio, hora_fim, timezone, ativo, updated_at)
      VALUES (v_uid, p_company_id,
        COALESCE((SELECT array_agg((x)::int) FROM jsonb_array_elements_text(COALESCE(p_horario->'dias_semana','[]'::jsonb)) x),'{}'),
        NULLIF(p_horario->>'hora_inicio','')::time, NULLIF(p_horario->>'hora_fim','')::time,
        COALESCE(NULLIF(p_horario->>'timezone',''),'America/Sao_Paulo'), COALESCE((p_horario->>'ativo')::boolean,true), now())
      ON CONFLICT (user_id, company_id) DO UPDATE SET dias_semana=EXCLUDED.dias_semana, hora_inicio=EXCLUDED.hora_inicio,
        hora_fim=EXCLUDED.hora_fim, timezone=EXCLUDED.timezone, ativo=EXCLUDED.ativo, updated_at=now();
    END IF;

    PERFORM public.fn_provisionar_user_scope(v_uid, p_company_id, v_role, p_areas);

    INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
    VALUES ('tenant_user_roles','ACESSO_VINCULO_DIRETO', v_uid::text, jsonb_build_object('company_id',p_company_id,'role',v_role,'papel',v_papel,'areas',p_areas), v_caller, now());
    RETURN jsonb_build_object('ok', true, 'acao','vinculado', 'user_id', v_uid);
  ELSE
    v_code := replace(gen_random_uuid()::text, '-', '');
    INSERT INTO invites (company_id, email, role, invite_code, created_by, areas_liberadas, plantas, horario, client_role, expires_at, is_used, created_at)
    VALUES (p_company_id, v_email, v_role, v_code, v_caller, p_areas, p_plantas, p_horario, v_papel, now()+interval '14 days', false, now()) RETURNING id INTO v_invite_id;
    INSERT INTO audit_log_global (tabela, acao, registro_id, valor_novo, user_id, created_at)
    VALUES ('invites','ACESSO_CONVITE_CRIADO', v_invite_id::text, jsonb_build_object('company_id',p_company_id,'email',v_email,'role',v_role,'papel',v_papel), v_caller, now());

    v_link := COALESCE(NULLIF(rtrim(p_base_url,'/'),''),'') || '/convite?code=' || v_code;
    SELECT nome_fantasia INTO v_empresa FROM companies WHERE id = p_company_id;
    v_mail := public.fn_enviar_email(v_email, 'convite',
      jsonb_build_object('nome', p_nome, 'empresa', v_empresa, 'link', v_link, 'idempotency_key', v_code, 'company_id', p_company_id));

    RETURN jsonb_build_object('ok', true, 'acao','convidado', 'invite_id', v_invite_id, 'invite_code', v_code,
      'link', '/convite?code='||v_code, 'email_enviado', COALESCE((v_mail->>'ok')::boolean, false), 'email_erro', v_mail->>'erro');
  END IF;
END; $function$;
-- ACL preservada (check_fn_guards): SECURITY DEFINER só para authenticated/service_role, nunca anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_acessos_convidar_pessoa(uuid, text, text, text[], text, uuid[], jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acessos_convidar_pessoa(uuid, text, text, text[], text, uuid[], jsonb, text, text) TO authenticated, service_role;

-- fn_acessos_salvar_pessoa: corpo vivo + recusa de área vazia EXPLÍCITA (edição; NULL = não mexe nas áreas).
CREATE OR REPLACE FUNCTION public.fn_acessos_salvar_pessoa(p_company_id uuid, p_user_id uuid, p_areas text[], p_role text, p_plantas uuid[], p_horario jsonb, p_nome text DEFAULT NULL::text, p_cargo text DEFAULT NULL::text, p_telefone text DEFAULT NULL::text, p_cpf text DEFAULT NULL::text, p_observacao text DEFAULT NULL::text, p_ativo boolean DEFAULT NULL::boolean, p_papel_slug text DEFAULT '<manter>'::text, p_vendedor_codigo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_role_norm text; v_role_final text; v_contratadas text[]; v_bad text[]; v_bad_plant int; v_persist text[];
        v_mexe_papel boolean := p_papel_slug IS DISTINCT FROM '<manter>';
        v_slug text := NULLIF(btrim(COALESCE(NULLIF(p_papel_slug, '<manter>'), '')), '');
        v_cod  text := NULLIF(btrim(COALESCE(p_vendedor_codigo, '')), '');
        v_r jsonb; v_papel_final text; v_cod_final text;
BEGIN
  IF NOT public.fn_acessos_pode_gerir(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem permissão para gerir acessos desta empresa.');
  END IF;
  -- LGPD (CEO 01/12): não deixa zerar as áreas (array vazio explícito); NULL continua "não mexe".
  PERFORM public.fn_acessos_areas_obrigatorias(p_areas, true);
  IF NOT EXISTS (SELECT 1 FROM user_companies WHERE user_id = p_user_id AND company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Usuário não pertence a esta empresa.');
  END IF;

  IF v_mexe_papel AND v_slug = 'industria_comercial' AND v_cod IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.com_vendedor_acesso a
                     WHERE a.company_id = p_company_id AND a.user_id = p_user_id AND a.ativo) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe o código do vendedor: sem ele o painel não sabe qual carteira mostrar.');
  END IF;

  SELECT array_agg(DISTINCT s.area_slug) INTO v_contratadas
  FROM user_companies uc
  JOIN fn_empresa_areas_status(uc.company_id) s ON s.habilitada
  WHERE uc.user_id = p_user_id;

  IF p_areas IS NOT NULL THEN
    SELECT array_agg(a) INTO v_bad FROM unnest(p_areas) a WHERE a <> ALL(COALESCE(v_contratadas, '{}'));
    IF v_bad IS NOT NULL AND cardinality(v_bad) > 0 THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Área(s) não contratada(s) em nenhuma empresa do usuário: ' || array_to_string(v_bad, ', '));
    END IF;
  END IF;

  v_role_norm := lower(btrim(coalesce(p_role, '')));
  IF v_role_norm IN ('adm','admin','acesso_total','ps_admin') OR public.fn_role_to_nivel(p_role) = 'administrador' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Papel não permitido (sem escalação para admin).');
  END IF;
  v_role_final := CASE WHEN v_role_norm IN ('socio','sócio','diretor','gerente','comercial','financeiro','consultor',
      'contador','coordenador','operacional','supervisor','cliente_bpo','cliente_wealth','diretor_area','gerente_planta',
      'gerente_processo','supervisor_turno','operador','rh_industrial','sst','viewer') THEN v_role_norm ELSE 'viewer' END;

  IF p_plantas IS NOT NULL AND cardinality(p_plantas) > 0 THEN
    SELECT count(*) INTO v_bad_plant FROM unnest(p_plantas) pid
      WHERE NOT EXISTS (SELECT 1 FROM industrial_plants ip WHERE ip.id = pid AND ip.company_id = p_company_id);
    IF v_bad_plant > 0 THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Planta(s) não pertencem a esta empresa.');
    END IF;
  END IF;

  UPDATE users SET role = v_role_final WHERE id = p_user_id;
  UPDATE user_companies SET role = v_role_final WHERE user_id = p_user_id AND company_id = p_company_id;

  IF p_areas IS NOT NULL THEN
    INSERT INTO user_areas_allowed (user_id, areas_allowed, restricted, granted_by, granted_at, updated_at)
    VALUES (p_user_id, p_areas, true, auth.uid(), now(), now())
    ON CONFLICT (user_id) DO UPDATE SET areas_allowed = EXCLUDED.areas_allowed, restricted = true,
      granted_by = EXCLUDED.granted_by, granted_at = now(), updated_at = now();
  END IF;

  DELETE FROM user_plantas WHERE user_id = p_user_id AND company_id = p_company_id;
  IF p_plantas IS NOT NULL AND cardinality(p_plantas) > 0 THEN
    INSERT INTO user_plantas (user_id, plant_id, company_id)
    SELECT p_user_id, pid, p_company_id FROM unnest(p_plantas) pid
    ON CONFLICT (user_id, plant_id) DO NOTHING;
  END IF;

  IF p_horario IS NOT NULL AND p_horario <> 'null'::jsonb THEN
    INSERT INTO user_horario_acesso (user_id, company_id, dias_semana, hora_inicio, hora_fim, timezone, ativo, updated_at)
    VALUES (p_user_id, p_company_id,
      COALESCE((SELECT array_agg((x)::int) FROM jsonb_array_elements_text(coalesce(p_horario->'dias_semana', '[]'::jsonb)) x), '{}'),
      NULLIF(p_horario->>'hora_inicio', '')::time, NULLIF(p_horario->>'hora_fim', '')::time,
      COALESCE(NULLIF(p_horario->>'timezone', ''), 'America/Sao_Paulo'),
      COALESCE((p_horario->>'ativo')::boolean, true), now())
    ON CONFLICT (user_id, company_id) DO UPDATE SET dias_semana = EXCLUDED.dias_semana, hora_inicio = EXCLUDED.hora_inicio,
      hora_fim = EXCLUDED.hora_fim, timezone = EXCLUDED.timezone, ativo = EXCLUDED.ativo, updated_at = now();
  END IF;

  UPDATE public.users SET
    full_name  = COALESCE(NULLIF(btrim(COALESCE(p_nome,'')),''), full_name),
    cargo      = COALESCE(NULLIF(btrim(COALESCE(p_cargo,'')),''), cargo),
    telefone   = COALESCE(NULLIF(btrim(COALESCE(p_telefone,'')),''), telefone),
    cpf        = COALESCE(NULLIF(regexp_replace(COALESCE(p_cpf,''), '\D', '', 'g'),''), cpf),
    observacao = COALESCE(p_observacao, observacao),
    is_active  = COALESCE(p_ativo, is_active),
    updated_at = now()
  WHERE id = p_user_id;

  PERFORM public.fn_provisionar_user_scope(p_user_id, p_company_id, v_role_final, p_areas);

  IF v_mexe_papel THEN
    v_r := public.fn_acessos_definir_papel_rbac(p_company_id, p_user_id, v_slug, NULL);
    IF NOT COALESCE((v_r->>'ok')::boolean, false) THEN
      RAISE EXCEPTION '%', COALESCE(v_r->>'erro', 'Não foi possível aplicar a função (papel).') USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF v_cod IS NOT NULL THEN
    v_r := public.fn_com_vendedor_acesso_salvar(p_company_id, v_cod, p_user_id);
    IF NOT COALESCE((v_r->>'ok')::boolean, false) THEN
      RAISE EXCEPTION '%', CASE v_r->>'erro'
        WHEN 'codigo_inexistente' THEN 'Esse código de vendedor não está na equipe que vem do ERP de origem.'
        WHEN 'usuario_fora_da_empresa' THEN 'Usuário não pertence a esta empresa.'
        ELSE 'Não foi possível gravar o código do vendedor.' END USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT areas_allowed INTO v_persist FROM user_areas_allowed WHERE user_id = p_user_id;
  SELECT s.papel_slug INTO v_papel_final FROM public.user_scope s WHERE s.user_id = p_user_id AND s.company_id = p_company_id;
  SELECT a.codigo INTO v_cod_final FROM public.com_vendedor_acesso a
   WHERE a.company_id = p_company_id AND a.user_id = p_user_id AND a.ativo;
  RETURN jsonb_build_object('ok', true, 'role', v_role_final, 'areas', to_jsonb(COALESCE(v_persist, p_areas)),
    'papel_slug', v_papel_final, 'vendedor_codigo', v_cod_final);
END $function$;
-- ACL preservada (check_fn_guards): SECURITY DEFINER só para authenticated/service_role, nunca anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_acessos_salvar_pessoa(uuid, uuid, text[], text, uuid[], jsonb, text, text, text, text, text, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acessos_salvar_pessoa(uuid, uuid, text[], text, uuid[], jsonb, text, text, text, text, text, boolean, text, text) TO authenticated, service_role;

