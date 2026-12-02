-- Acessos da agência (P&M): função de agência de verdade, menu por função (CEO 02/12).
-- =============================================================================
-- CATÁLOGO apenas (RD-26: reaproveita o RBAC existente — rbac_papel / rbac_papel_acesso /
-- fn_acesso_efetivo / fn_modulos_sidebar_por_area / fn_pode_acessar_rota já consomem isto).
-- NÃO toca em dado de empresa real: ninguém ganha função aqui (as 11 pessoas da piloto
-- seguem com user_scope.papel_slug vazio => menu de hoje, por compatibilidade). A agência
-- escolhe a função de cada pessoa na tela (em lote).
-- Aditivo/idempotente. =========================================================

-- -----------------------------------------------------------------------------
-- 1) Dois papéis novos de agência (padrão de mercado), além dos 10 atuais.
-- -----------------------------------------------------------------------------
INSERT INTO public.rbac_papel (slug, vertical, camada, area, nome, descricao, pode_liberar_ate, exige_registro, ativo)
VALUES
  ('pm_planejamento','pm','especialista','planejamento','Planejamento / Estratégia',
     'Planejamento e estratégia da conta: define o que a produção vai executar.', NULL, false, true),
  ('pm_trafego','pm','operacao','trafego','Produção / Tráfego',
     'Monta e distribui a pauta da agência.', NULL, false, true)
ON CONFLICT (slug) DO UPDATE
  SET nome=EXCLUDED.nome, descricao=EXCLUDED.descricao, camada=EXCLUDED.camada, area=EXCLUDED.area, ativo=true;

-- -----------------------------------------------------------------------------
-- 2) Subgrupos do menu P&M: separa rotina (designer) de gestão e de custo (Pilar 2).
--    Só reclassifica módulos P&M; não renomeia rota.
-- -----------------------------------------------------------------------------
-- Novos subgrupos do menu (FK de module_catalog.subgrupo -> module_subgrupos).
INSERT INTO public.module_subgrupos (id, grupo, label, ordem, ativo) VALUES
  ('pm_rotina','pm','Meu trabalho', 40, true),
  ('pm_estudio','pm','Estúdio', 42, true),
  ('pm_midia','pm','Mídia', 43, true),
  ('pm_gestao_producao','pm','Gestão da produção', 45, true),
  ('pm_resultado','pm','Resultado (custo e margem)', 60, true),
  ('pm_portal','pm','Portal do cliente', 70, true)
ON CONFLICT (id) DO UPDATE SET ativo=true, grupo=COALESCE(public.module_subgrupos.grupo,'pm');

-- pm_rotina (novo): o dia a dia de quem executa
UPDATE public.module_catalog SET subgrupo='pm_rotina'
 WHERE id IN ('pm_meu_dia','pm_meus_trabalhos','pm_apontamento_horas','pm_pauta');
-- pm_gestao_producao (novo): painéis e produtividade da gestão
UPDATE public.module_catalog SET subgrupo='pm_gestao_producao'
 WHERE id IN ('pm_painel_jobs','pm_painel_gestor','pm_produtividade','pm_produtividade_5x','pm_contratado_realizado');
-- pm_resultado (novo · sensível): custo/margem
UPDATE public.module_catalog SET subgrupo='pm_resultado'
 WHERE id IN ('pm_margem_job','pm_rentabilidade');
-- pm_producao (fica): fluxo de criação sem rotina/gestão/custo
--   pm_briefings, pm_planejamento, pm_calendario, pm_portfolio, pm_aprovacao_cliente, pm_jobs já estão em pm_producao.

-- Telas que existiam no código mas não no menu: cadastrar em module_catalog.
INSERT INTO public.module_catalog (id, nome, grupo, icone, rota, ordem, ativo, legacy, is_shared, descricao, subgrupo)
VALUES
  ('pm_midia','Mídia','pm','Megaphone','/dashboard/pm/midia',410,true,false,false,'Gestão de mídia paga e campanhas.','pm_midia'),
  ('pm_estudio_tela','Estúdio','pm','Clapperboard','/dashboard/pm/estudio',420,true,false,false,'Estúdio de criação e edição.','pm_estudio'),
  ('pm_biblioteca','Biblioteca','pm','Library','/dashboard/pm/biblioteca',421,true,false,false,'Biblioteca de ativos e materiais.','pm_estudio'),
  ('pm_portal_cliente','Portal do cliente','pm','ExternalLink','/dashboard/pm/portal-cliente',430,true,false,false,'Portal de aprovação e acompanhamento do cliente.','pm_portal')
ON CONFLICT (id) DO UPDATE
  SET subgrupo=EXCLUDED.subgrupo, rota=EXCLUDED.rota, nome=EXCLUDED.nome, ativo=true, legacy=false;

-- -----------------------------------------------------------------------------
-- 3) Matriz função × subgrupo (rbac_papel_acesso). Legenda:
--    aprovar(A) > editar(E) > filtrar(F, só o que é dele) > ver(V). '—' = sem linha.
--    O F (só o dele) é reforçado no banco (RLS/RPC das listas) por papel; aqui define o menu.
--    Reescreve a matriz P&M (catálogo); não toca user_scope de ninguém.
-- -----------------------------------------------------------------------------
DELETE FROM public.rbac_papel_acesso
 WHERE papel_slug IN ('pm_socio','pm_dir_criacao','pm_gestor_contas','pm_planejamento','pm_trafego',
                      'pm_atendimento','pm_producao','pm_midia','pm_comercial','pm_financeiro','pm_terceiro','pm_cliente');

INSERT INTO public.rbac_papel_acesso (papel_slug, subgrupo, nivel) VALUES
-- Sócio / Diretor da agência (vê tudo)
('pm_socio','pm_bi','aprovar'),('pm_socio','pm_comercial','aprovar'),('pm_socio','pm_producao','aprovar'),
('pm_socio','pm_rotina','editar'),('pm_socio','pm_gestao_producao','aprovar'),('pm_socio','pm_resultado','aprovar'),
('pm_socio','pm_financeiro','aprovar'),('pm_socio','pm_midia','aprovar'),('pm_socio','pm_estudio','aprovar'),
('pm_socio','pm_portal','aprovar'),('pm_socio','pm_inteligencia','aprovar'),('pm_socio','pm_configuracao','aprovar'),
-- GE: as telas de nota da agência estão no subgrupo 'notas_fiscais'; DRE Consolidado em 'analises'.
('pm_socio','financeiro','aprovar'),('pm_socio','cadastros','editar'),('pm_socio','notas_fiscais','aprovar'),
('pm_socio','analises','aprovar'),('pm_socio','administracao','ver'),
-- Diretor de Criação / Coordenador de produção
('pm_dir_criacao','pm_bi','ver'),('pm_dir_criacao','pm_comercial','ver'),('pm_dir_criacao','pm_producao','aprovar'),
('pm_dir_criacao','pm_rotina','editar'),('pm_dir_criacao','pm_gestao_producao','aprovar'),('pm_dir_criacao','pm_resultado','ver'),
('pm_dir_criacao','pm_midia','ver'),('pm_dir_criacao','pm_estudio','aprovar'),('pm_dir_criacao','pm_portal','aprovar'),
('pm_dir_criacao','pm_inteligencia','ver'),('pm_dir_criacao','pm_configuracao','ver'),('pm_dir_criacao','cadastros','ver'),
-- Gestor de contas / responsável do fee
('pm_gestor_contas','pm_bi','ver'),('pm_gestor_contas','pm_comercial','editar'),('pm_gestor_contas','pm_producao','aprovar'),
('pm_gestor_contas','pm_rotina','editar'),('pm_gestor_contas','pm_gestao_producao','ver'),('pm_gestor_contas','pm_resultado','filtrar'),
('pm_gestor_contas','pm_financeiro','filtrar'),('pm_gestor_contas','pm_midia','ver'),('pm_gestor_contas','pm_estudio','ver'),
('pm_gestor_contas','pm_portal','aprovar'),('pm_gestor_contas','pm_inteligencia','ver'),('pm_gestor_contas','financeiro','filtrar'),
('pm_gestor_contas','cadastros','editar'),
-- Planejamento / Estratégia
('pm_planejamento','pm_bi','ver'),('pm_planejamento','pm_comercial','ver'),('pm_planejamento','pm_producao','editar'),
('pm_planejamento','pm_rotina','editar'),('pm_planejamento','pm_gestao_producao','ver'),('pm_planejamento','pm_midia','ver'),
('pm_planejamento','pm_estudio','editar'),('pm_planejamento','pm_portal','editar'),('pm_planejamento','pm_inteligencia','ver'),
('pm_planejamento','cadastros','ver'),
-- Produção / Tráfego
('pm_trafego','pm_producao','editar'),('pm_trafego','pm_rotina','editar'),('pm_trafego','pm_gestao_producao','editar'),
('pm_trafego','pm_estudio','editar'),('pm_trafego','cadastros','ver'),
-- Atendimento (F na produção = clientes da carteira dele)
('pm_atendimento','pm_comercial','ver'),('pm_atendimento','pm_producao','editar'),('pm_atendimento','pm_rotina','editar'),
('pm_atendimento','pm_estudio','ver'),('pm_atendimento','pm_portal','editar'),('pm_atendimento','cadastros','ver'),
-- Produção (designer/redator/social/vídeo) — F: jobs dele
('pm_producao','pm_producao','filtrar'),('pm_producao','pm_rotina','editar'),('pm_producao','pm_estudio','editar'),
-- Mídia
('pm_midia','pm_producao','ver'),('pm_midia','pm_rotina','editar'),('pm_midia','pm_midia','editar'),
('pm_midia','pm_estudio','ver'),('pm_midia','pm_inteligencia','ver'),
-- Comercial
('pm_comercial','pm_bi','ver'),('pm_comercial','pm_comercial','editar'),('pm_comercial','pm_rotina','editar'),
('pm_comercial','pm_financeiro','filtrar'),('pm_comercial','pm_inteligencia','ver'),('pm_comercial','cadastros','editar'),
-- Financeiro (GE)
('pm_financeiro','pm_bi','ver'),('pm_financeiro','pm_comercial','ver'),('pm_financeiro','pm_rotina','editar'),
('pm_financeiro','pm_gestao_producao','ver'),('pm_financeiro','pm_resultado','aprovar'),('pm_financeiro','pm_financeiro','aprovar'),
('pm_financeiro','pm_midia','ver'),('pm_financeiro','pm_inteligencia','ver'),('pm_financeiro','pm_configuracao','ver'),
('pm_financeiro','financeiro','aprovar'),('pm_financeiro','cadastros','editar'),('pm_financeiro','notas_fiscais','aprovar'),
('pm_financeiro','analises','aprovar'),
-- Terceiro / Freelancer — F: jobs dele
('pm_terceiro','pm_producao','filtrar'),('pm_terceiro','pm_rotina','editar'),('pm_terceiro','pm_estudio','editar'),
-- Cliente (portal) — F: só o dele
('pm_cliente','pm_portal','filtrar');

-- -----------------------------------------------------------------------------
-- 4) Ajuda (RD-95) dos campos novos da tela de Acessos em empresa de agência.
-- -----------------------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, status)
SELECT * FROM (VALUES
  ('acessos.agencia.funcao','/dashboard/admin/acessos','Acessos', 10, 'Função na agência',
     'A função da pessoa na agência (Sócio, Diretor de Criação, Gestor de contas, Planejamento, Tráfego, Atendimento, Produção, Mídia, Comercial, Financeiro, Terceiro ou Cliente).',
     'A função decide sozinha o que a pessoa vê no menu e o que pode fazer — não precisa escolher nível nem permissão à parte.',
     'Produção (Designer)', 'Dar a função de gestão a quem é da produção — ela passa a ver margem e custo.',
     'pm', 'publicado'),
  ('acessos.agencia.master','/dashboard/admin/acessos','Acessos', 11, 'Pode gerenciar a empresa (Master)',
     'Ligue só para o dono ou quem administra a conta da agência. O Master gerencia pessoas e acessos.',
     'Separa quem administra a empresa de quem apenas usa. A permissão de gestão das demais pessoas vem da função.',
     'Ligado para o sócio', 'Ligar para todo mundo — Master é só para quem administra a conta.',
     'pm', 'publicado')
) AS v(chave, rota, grupo, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, status)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
