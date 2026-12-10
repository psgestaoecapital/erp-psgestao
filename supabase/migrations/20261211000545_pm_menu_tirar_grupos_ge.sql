-- P0 CEO 03/12 (complemento, print 20:17 Pdois): com o módulo P&M selecionado, NÃO mostrar
-- os grupos da Gestão Empresarial (Financeiro, Relatórios/Análises, Cadastros, Notas fiscais)
-- dentro do menu do P&M. Eles ficam só no módulo Gestão Empresarial.
--
-- Origem do vazamento: fn_modulos_sidebar_por_area monta o menu de uma área com DOIS blocos:
--   (1) itens cujo module_catalog.grupo = área;
--   (2) itens COMPARTILHADOS (is_shared=true) com surface_in_groups contendo a área e grupo <> área.
-- Os módulos de Financeiro/Fiscal/Cadastros/DRE da GE estão com 'pm' em surface_in_groups e por
-- isso aparecem no menu P&M pelo bloco (2). A correção é tirar 'pm' do surface desses módulos.
--
-- SEGURANÇA / RD-38: a mudança NÃO altera acesso a rota nenhuma. Cada módulo removido mantém o
-- grupo de origem (gestao_empresarial / erp_core), então continua aparecendo no próprio menu
-- (bloco (1) da função) e o acesso à rota segue governado por fn_pode_acessar_rota + RBAC.
-- Removemos SÓ a superfície 'pm' (posição de menu), nunca o grant.
--
-- MANTIDOS no P&M de propósito:
--   - Administração (admin_painel, admin_conectores_erp, Conexões Bancárias, Cofre) — o CEO pediu
--     "Administração continua no fim".
--   - pm_contratos_fee (subgrupo pm_comercial) — é item do P&M, não um "grupo da GE".
--
-- Aditiva e idempotente: faz backup do surface anterior (uma vez) e só mexe em quem ainda tem 'pm'.
-- Code: desenvolvedor_5_g

-- 1) Backup auditável do surface anterior (catálogo GLOBAL de menu; sem dado de cliente).
CREATE TABLE IF NOT EXISTS public.module_catalog_surface_bkp_menupm_20261203 (
  module_id            text PRIMARY KEY,
  surface_in_groups    text[] NOT NULL,
  salvo_em             timestamptz NOT NULL DEFAULT now()
);

-- Tabela interna de auditoria da PS: sem acesso para anon/PUBLIC/authenticated.
ALTER TABLE public.module_catalog_surface_bkp_menupm_20261203 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.module_catalog_surface_bkp_menupm_20261203 FROM anon, PUBLIC;
REVOKE ALL ON public.module_catalog_surface_bkp_menupm_20261203 FROM authenticated;

INSERT INTO public.module_catalog_surface_bkp_menupm_20261203 (module_id, surface_in_groups)
SELECT mc.id, mc.surface_in_groups
FROM public.module_catalog mc
WHERE mc.id IN (
  -- Relatórios / Análises
  'dre_consolidado',
  -- Cadastros
  'ge_cadastros_clientes','ge_cadastros_contas_bancarias','ge_cadastros_fornecedores',
  -- Financeiro
  'conciliacao_geral','financeiro_listagem_pagar','financeiro_fluxo_caixa_ge',
  'financeiro_inadimplentes_ge','financeiro_listagem_receber','financeiro_renegociacao',
  -- Notas fiscais
  'fiscal_iss_municipios','fiscal_nfe_recebidas','fiscal_nfse_emitidas','fiscal_gov_nfse'
)
ON CONFLICT (module_id) DO NOTHING;

-- 2) Tira a superfície 'pm' dos módulos de grupo da GE (idempotente: só quem ainda tem 'pm').
UPDATE public.module_catalog mc
SET surface_in_groups = array_remove(mc.surface_in_groups, 'pm')
WHERE mc.id IN (
  'dre_consolidado',
  'ge_cadastros_clientes','ge_cadastros_contas_bancarias','ge_cadastros_fornecedores',
  'conciliacao_geral','financeiro_listagem_pagar','financeiro_fluxo_caixa_ge',
  'financeiro_inadimplentes_ge','financeiro_listagem_receber','financeiro_renegociacao',
  'fiscal_iss_municipios','fiscal_nfe_recebidas','fiscal_nfse_emitidas','fiscal_gov_nfse'
)
AND 'pm' = ANY(mc.surface_in_groups);
