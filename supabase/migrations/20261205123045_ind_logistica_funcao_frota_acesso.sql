-- feat(industria/logistica · acesso): função Logística / Frota (RBAC catálogo, aditivo)
--
-- CEO 03/12 07:29: a Frioeste precisa cadastrar o responsável de logística vendo SÓ as telas de
-- logística. O catálogo rbac_papel da indústria não tinha essa função.
--
-- 100% ADITIVO (só catálogo): rbac_papel + rbac_papel_modulo. NÃO grava nada em dado de cliente.
-- A atribuição do papel ao usuário é feita pela tela /dashboard/admin/acessos (user_scope.papel_slug),
-- nunca por migration. Frioeste (975365cc) SÓ LEITURA.
--
-- Escopo do papel (gate fn_modulos_sidebar_por_area): sem rbac_papel_acesso (nenhum subgrupo liberado),
-- só os 3 módulos de logística explícitos em rbac_papel_modulo -> o menu mostra apenas Início
-- (universal) + Painel de logística + Frota + Viagens. Não vê financeiro geral, RH, salários nem custo
-- por pessoa.

INSERT INTO public.rbac_papel (slug, vertical, camada, area, nome, descricao, pode_liberar_ate, exige_registro, ativo)
VALUES (
  'ind_logistica',
  'industria',
  'gerencia',
  'logistica',
  'Logística / Frota',
  'Responsável de logística: vê frota, viagens e o painel de logística. Não vê financeiro geral, RH, salários nem custo por pessoa.',
  NULL,
  false,
  true
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.rbac_papel_modulo (papel_slug, module_id, nivel)
VALUES
  ('ind_logistica', 'ind_painel_logistica',        'ver'),
  ('ind_logistica', 'industrial_logistica_frota',  'ver'),
  ('ind_logistica', 'industrial_logistica_viagens', 'ver')
ON CONFLICT DO NOTHING;
