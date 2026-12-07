-- Hub de Projetos · Quantitativo (tela 336) — ENTRADA NO MENU (module_catalog + plan_modules).
-- Problema (Eng. Chefe/CEO 05/12): a tela /dashboard/projetos/quantitativo existe e está em
-- system_screens (estado 'pronto'), mas NÃO está em module_catalog — logo o sidebar
-- (fn_modulos_sidebar_por_area lê module_catalog) nunca a mostra e ninguém chega nela a não ser por URL.
--
-- Correção ADITIVA, espelhando a irmã "Calculadora de Obra"/"Simulador de Obra" (Engenharia do Hub):
--   1) module_catalog: 1 linha nova, subgrupo 'projetos_engenharia', logo depois do Simulador (ordem 124),
--      ativa, legacy=false, is_shared=true, grupo 'hub', mesmos ramos. Ícone lucide (não emoji, RD-106).
--   2) plan_modules: vincula o módulo aos mesmos planos das irmãs (Hub T1–T4 + Gestão Empresarial Pró),
--      senão o filtro de plano da RPF (mc.id IN modulos_pagos_empresa) esconde o item de empresa assinante.
-- A tela já tem página real em src/app, então o gate check:menu (rota ativa precisa de página) segue verde.
-- Idempotente: ON CONFLICT / NOT EXISTS não duplicam nem sobrescrevem.

INSERT INTO public.module_catalog
  (id, nome, grupo, subgrupo, rota, ordem, ativo, legacy, icone, layer, is_shared,
   surface_in_groups, ramos_aplicaveis, so_ps, so_demo, dependencies, descricao)
VALUES
  ('projetos_quantitativo', 'Quantitativo', 'hub', 'projetos_engenharia',
   '/dashboard/projetos/quantitativo', 124, true, false, 'ClipboardList', '2_svc', true,
   ARRAY['hub']::text[],
   ARRAY['hub_construtora','hub_escritorio','hub_pessoa_fisica']::text[],
   false, false, ARRAY[]::text[],
   'Quantitativo de insumos e mão de obra do orçamento/obra: BOM expandida, memória de cálculo e via de estoque (quanto comprar).')
ON CONFLICT (id) DO NOTHING;

-- vincula aos planos (mesmos das irmãs do Hub de Engenharia)
INSERT INTO public.plan_modules (plan_id, module_id)
SELECT p.plan_id, 'projetos_quantitativo'
FROM (VALUES ('v15_hub_t1'), ('v15_hub_t2'), ('v15_hub_t3'), ('v15_hub_t4'),
             ('v15_gestao_empresarial_pro')) AS p(plan_id)
WHERE NOT EXISTS (
  SELECT 1 FROM public.plan_modules pm
  WHERE pm.plan_id = p.plan_id AND pm.module_id = 'projetos_quantitativo'
);
