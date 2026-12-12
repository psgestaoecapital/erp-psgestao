-- Produção · P6 (épico do CEO 07/12): o menu de Produção mostra só PRODUTO e PASSOS; as telas antigas vão para "Modo avançado".
--   Produção (nesta ordem): Montar produto · Medir · Custo do produto · Utilidades · BI de Produtividade
--     (Painel de indicadores e Apontamento pelo celular continuam na seção, depois das cinco).
--   Produção · modo avançado (seção nova, subgrupo producao_avancado): Mapa do fluxo · Tarefas e vídeos · Ficha de tempos ·
--     Produtos (árvore) · Postos e vagas (o cadastro de postos). As rotas não mudam: nada quebra para quem tem o link.
-- ACESSO PRESERVADO, NINGUÉM GANHA NEM PERDE (o menu por papel filtra pela seção, rbac_papel_acesso, ou pelo módulo,
--   rbac_papel_modulo). Hoje: mapa/tarefas/ficha/árvore pela seção "produtividade"; postos pela seção "recursos_humanos".
--   1) quem tem "produtividade" ganha a seção nova "producao_avancado" (os 9 papéis de produção já tinham também
--      "recursos_humanos", logo já viam Postos e vagas);
--   2) quem tem "recursos_humanos" mas NÃO "produtividade" (papéis de RH/compliance/administrativo) continua vendo SÓ
--      "Postos e vagas", por liberação no módulo (rbac_papel_modulo), não pela seção inteira.
--   Prova no PR: para cada papel, o conjunto de módulos visíveis entre os 5 é o mesmo antes e depois.
-- Idempotente. Não cria tela, não muda RLS nem função.

-- 1) Seção nova (menu e catálogo de acesso)
INSERT INTO public.module_subgrupos (id, label, grupo, ordem, ativo, descricao)
VALUES ('producao_avancado', 'Produção · modo avançado', 'industrial', 21, true,
        'Telas de detalhe da produção: mapa do fluxo, tarefas, ficha de tempos, árvore de produtos e cadastro de postos')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.rbac_subgrupo_catalogo (slug, grupo, nome, descricao, ativo)
VALUES ('producao_avancado', 'industrial', 'Produção · modo avançado', 'Mapa do fluxo, tarefas, ficha de tempos, árvore de produtos e cadastro de postos', true)
ON CONFLICT (slug) DO NOTHING;

-- 2) Acesso preservado (ANTES de mover os módulos)
INSERT INTO public.rbac_papel_acesso (papel_slug, subgrupo, nivel)
SELECT a.papel_slug, 'producao_avancado', a.nivel
  FROM public.rbac_papel_acesso a
 WHERE a.subgrupo = 'produtividade'
   AND NOT EXISTS (SELECT 1 FROM public.rbac_papel_acesso b WHERE b.papel_slug = a.papel_slug AND b.subgrupo = 'producao_avancado');

INSERT INTO public.rbac_papel_modulo (papel_slug, module_id, nivel, criado_por)
SELECT a.papel_slug, 'produtividade', CASE WHEN a.nivel IN ('editar','aprovar') THEN 'editar' ELSE 'ver' END, 'producao-p6-modo-avancado'
  FROM public.rbac_papel_acesso a
 WHERE a.subgrupo = 'recursos_humanos'
   AND NOT EXISTS (SELECT 1 FROM public.rbac_papel_acesso p WHERE p.papel_slug = a.papel_slug AND p.subgrupo = 'producao_avancado')
   AND NOT EXISTS (SELECT 1 FROM public.rbac_papel_modulo m WHERE m.papel_slug = a.papel_slug AND m.module_id = 'produtividade')
   AND (SELECT subgrupo FROM public.module_catalog WHERE id = 'produtividade') = 'recursos_humanos';

-- 3) Telas antigas para o modo avançado (rota igual; ordem no fim do menu)
UPDATE public.module_catalog SET subgrupo = 'producao_avancado', ordem = v.ordem
  FROM (VALUES ('produtividade_mapa', 401), ('produtividade_tarefas', 402), ('produtividade_ficha_tempos', 403),
               ('produtividade_produtos', 404), ('produtividade', 405)) AS v(id, ordem)
 WHERE module_catalog.id = v.id AND module_catalog.subgrupo IS DISTINCT FROM 'producao_avancado';

-- 4) Ordem da seção Produção: as cinco telas do produto primeiro
UPDATE public.module_catalog SET subgrupo = 'producao', ordem = v.ordem
  FROM (VALUES ('producao_montar_produto', 0), ('producao_medir', 1), ('producao_custo_produto', 2), ('producao_utilidades', 3),
               ('producao_bi_produtividade', 4), ('ind_painel_producao', 10)) AS v(id, ordem)
 WHERE module_catalog.id = v.id AND (module_catalog.ordem IS DISTINCT FROM v.ordem OR module_catalog.subgrupo IS DISTINCT FROM 'producao');
