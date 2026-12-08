-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 313
-- "Modalidades, organizacao e acessos" (cadastro da organizacao, perfis/acessos, assinatura).
-- 7 requisitos essenciais sem cobertura (dos 10 da tela). Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito,
-- sem tocar em RBAC/assinatura e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Organizacao: companies tem razao_social, nome_fantasia, cnpj e logo_url (sem coluna tipo/modo/segmento;
--    o tipo/modo do Hub vive no perfil_modo/ramos_aplicaveis, nao em companies).
--  RBAC: rbac_papel, rbac_papel_acesso (papel_slug, subgrupo, nivel), rbac_papel_modulo, role_permissions e
--    v_user_permissions_resolved dao permissao por PAPEL/MODULO/NIVEL — NAO por obra.
--  Autoria/historico: audit_log_global + colunas criado_por/excluido_em (soft-delete) nos registros.
--  Assinatura/planos: tenant_subscriptions, v_admin_planos_completo, v_plano_features_completas,
--    v_tenant_subscriptions_summary — existe o modelo de assinatura e o painel admin de planos.
--
--  LACUNA (ausente): nao ha venda online autoatendimento pelo site (compra, comeco guiado sem implantacao,
--    assessoria opcional, 4 pacotes por modo de uso) — a assinatura e interna/administrada.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS =====
  ('52b8b7e8-c969-4ab4-b099-f74119e176a8', 'parcial',
   'Existe o modo pessoa fisica (token hub_pessoa_fisica em ramos_aplicaveis). FALTA o cadastro de obra verdadeiramente SEM empresa: o modelo multi-tenant exige company_id em toda obra (projetos_obras.company_id), entao o usuario individual ainda depende de um registro de empresa.'),
  ('b496808f-4dae-4b98-871a-e521a80712af', 'parcial',
   'companies tem razao_social, nome_fantasia, cnpj e logo_url. FALTAM, no cadastro da organizacao, o TIPO (construtora/escritorio/arquitetura/gestao — hoje so em perfil_modo), profissional autonomo, responsaveis tecnicos com registro no conselho, filiais e administradores estruturados.'),
  ('11e809f4-78c7-40f2-b03c-2cf03fb48c5d', 'parcial',
   'Ha RBAC por papel/modulo/nivel (rbac_papel, rbac_papel_acesso [papel_slug, subgrupo, nivel], role_permissions, v_user_permissions_resolved). FALTA a granularidade por OBRA e os perfis/verbos do Hub (admin/gestor/resp. tecnico/financeiro/colaborador/cliente com ver/incluir/editar/excluir/aprovar/exportar) com dados financeiros/contratos/documentos restritos por papel.'),
  ('4568bfb8-1829-492c-aeb3-8126ec1e5e6f', 'parcial',
   'Ha autoria (criado_por) e historico (audit_log_global) e os registros usam soft-delete (excluido_em), preservando o dado. FALTA o fluxo comprovado de DESATIVAR usuario sem apagar o que ele registrou (tela/processo de desativacao de usuario).'),
  ('17943ddf-299c-4991-89dd-6dd1d79d2730', 'parcial',
   'Ha a tela de configuracoes do Hub (src/app/dashboard/projetos/configuracoes), o RBAC (permissoes) e aprovacoes (revisao da obra). FALTA a configuracao central da organizacao pelo administrador reunindo notificacoes, permissoes e fluxos de aprovacao.'),
  ('28a749df-dd58-4318-b194-e22d44a81d98', 'parcial',
   'Ha o modelo de assinatura (tenant_subscriptions) e o painel admin de planos (v_admin_planos_completo, v_plano_features_completas). FALTA a GESTAO self-service da assinatura pelo administrador da organizacao ou titular: contratacao, renovacao, alteracao e cancelamento.'),
  -- ===== AUSENTE =====
  ('5ebbf5fe-e10e-49f5-b02f-c08fd432c0fa', 'ausente',
   'Nao ha venda online autoatendimento pelo site (compra pelo site, comeco guiado e uso sem implantacao, assessoria opcional, quatro pacotes de venda — um por modo de uso): a assinatura e interna/administrada (tenant_subscriptions), sem loja/checkout publico.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
