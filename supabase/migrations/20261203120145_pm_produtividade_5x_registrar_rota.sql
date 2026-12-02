-- Registra a rota da tela "Produtividade 5x por pessoa" (P&M, fatia 1) no inventario de telas
-- (system_screens) e no menu/catalogo (module_catalog), para o usuario chegar a tela pelo menu
-- (RD-96, checklist de tela item 3: "entrega so conta se o usuario a enxerga").
--
-- ADITIVA e IDEMPOTENTE: so INSERE quando a rota ainda nao existe; nunca altera/apaga linha
-- existente. Nao toca em dado de cliente (tabelas de catalogo global). PRIORIDADE 00 Pdois: nada
-- retroativo, nenhum valor ja gravado e alterado.

-- 1) Inventario de telas
INSERT INTO public.system_screens
  (rota, area, modulo, titulo, descricao_funcional, estado_real, prioridade_monitoramento,
   views_consumidas, rpcs_chamadas, auditavel_robo)
SELECT
  '/dashboard/pm/produtividade-5x', 'pm', NULL,
  'P&M · Produtividade 5x por pessoa',
  'Painel so-leitura da produtividade por pessoa no periodo (entregas concluidas, horas confirmadas, % faturavel, entregas/hora e, so para quem pode ver a folha, custo/hora real). Fatia 1 do Painel 5x.',
  'parcial', 'media',
  ARRAY['agency_equipe','agency_jobs','agency_timesheet']::text[],
  ARRAY['fn_pm_produtividade_pessoa','fn_pm_produtividade_pessoa_custo']::text[],
  true
WHERE NOT EXISTS (
  SELECT 1 FROM public.system_screens WHERE rota = '/dashboard/pm/produtividade-5x'
);

-- 2) Menu / catalogo de modulos (logo apos "Utilizacao da equipe", ordem 59)
INSERT INTO public.module_catalog
  (id, nome, grupo, subgrupo, icone, rota, ordem, ativo, layer, vertical_specific, is_shared)
SELECT
  'pm_produtividade_5x', 'Produtividade por pessoa', 'pm', 'pm_producao', 'Gauge',
  '/dashboard/pm/produtividade-5x', 60, true, '3_specific', ARRAY['pm']::text[], false
WHERE NOT EXISTS (
  SELECT 1 FROM public.module_catalog
   WHERE id = 'pm_produtividade_5x' OR rota = '/dashboard/pm/produtividade-5x'
);
