-- Quantitativo (Hub de Projetos · tela 336) ACHÁVEL pelo menu (RD-98).
-- CEO 05/12: a tela /dashboard/projetos/quantitativo existe (system_screens 'dashboard.projetos_quantitativo',
-- estado_real 'pronto') e já tem botão "Gerar quantitativo" na ficha da obra (#7747) e no orçamento, mas NÃO estava
-- em module_catalog — o usuário só chegava nela digitando a URL. Esta migration dá a ela a entrada de menu, no mesmo
-- subgrupo (hub › projetos_engenharia) e logo depois do "Simulador de Obra"/"Mão de Obra" (ordem 124), espelhando as
-- colunas da irmã "Simulador de Obra" (mesmos ramos, is_shared, layer, planos/papéis padrão).
-- 100% ADITIVA e IDEMPOTENTE: nenhuma rota/tabela/RPC renomeada; nada de dado de cliente tocado. system_screens já tem
-- a tela, então não é alterado aqui.
INSERT INTO module_catalog (
  id, nome, rota, grupo, subgrupo, icone, layer, ordem, ativo, is_shared, legacy, so_ps, so_demo,
  diferencial, rbac_isento, vertical_specific, dependencies, surface_in_groups, ramos_aplicaveis, descricao
) VALUES (
  'hub_quantitativo',
  'Quantitativo',
  '/dashboard/projetos/quantitativo',
  'hub',
  'projetos_engenharia',
  '📐',
  '2_svc',
  124,
  true,
  true,
  false,
  false,
  false,
  false,
  false,
  null,
  ARRAY[]::text[],
  ARRAY['hub']::text[],
  ARRAY['hub_construtora','hub_escritorio','hub_pessoa_fisica']::text[],
  'Quantitativo de materiais e mão de obra a partir de um orçamento do fluxo único: expande a composição (BOM) de cada serviço e consolida por insumo e por função, com a conta aberta de cada linha. Base das três vias (cliente, estoque e obra).'
)
ON CONFLICT (id) DO UPDATE SET
  nome = EXCLUDED.nome,
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  subgrupo = EXCLUDED.subgrupo,
  icone = EXCLUDED.icone,
  layer = EXCLUDED.layer,
  ordem = EXCLUDED.ordem,
  ativo = EXCLUDED.ativo,
  is_shared = EXCLUDED.is_shared,
  surface_in_groups = EXCLUDED.surface_in_groups,
  ramos_aplicaveis = EXCLUDED.ramos_aplicaveis,
  descricao = EXCLUDED.descricao;
