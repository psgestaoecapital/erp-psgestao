-- P0 FRIOESTE (CEO + gerente de produção, 10/12 10:49/10:59, caixa da06c93e/8b73ea60) — item A.
-- Menu de Produtividade × Produção da Indústria, na ordem APROVADA pelo CEO. Genérico (ramos industriais,
-- não só bovinos): remove o filtro ramos_aplicaveis=[bovinos] das telas da Produtividade — grupo='industrial'
-- já restringe à vertical; ramos NULL = vale para todos os ramos industriais (igual a Montar/Custo).
--
-- Problema (auditoria do Eng. Chefe):
--   * "Montar produto" (a tela principal do preenchimento) e "Custo do produto" estavam no grupo Produção;
--   * "Custos do posto" (/produtividade/custos-posto) e "Rateio administrativo" (/produtividade/rateio)
--     não tinham item de menu; o Rateio não tinha estado em system_screens.
--
-- Depois (ordem do CEO):
--   PRODUTIVIDADE (montar e medir): 1 Montar produto · 2 Custo do produto · 3 Ficha de tempos · 4 Mapa do fluxo
--     · 5 Produtos (árvore) · 6 Rendimentos · 7 Tarefas e vídeos · 8 Apontamento de horas por posto
--     · 9 Custos do posto · 10 Rateio administrativo
--   PRODUÇÃO (acompanhar = BI): 1 Painel de indicadores · 2 Lançar produção do dia
--
-- Migration de catálogo (dados de referência global, sem dono/empresa; não toca dado de cliente, RLS ou dinheiro).
-- Idempotente: UPDATE por id; INSERT ... ON CONFLICT (id) DO UPDATE. Todas as rotas já têm page.tsx no repo.

BEGIN;

-- PRODUTIVIDADE: traz Montar/Custo da Produção e põe na ordem aprovada.
UPDATE public.module_catalog SET subgrupo='produtividade', ordem=1 WHERE id='producao_montar_produto';
UPDATE public.module_catalog SET subgrupo='produtividade', ordem=2 WHERE id='producao_custo_produto';
UPDATE public.module_catalog SET ordem=3, ramos_aplicaveis=NULL WHERE id='produtividade_ficha_tempos';
UPDATE public.module_catalog SET ordem=4, ramos_aplicaveis=NULL WHERE id='produtividade_mapa';
UPDATE public.module_catalog SET ordem=5, ramos_aplicaveis=NULL WHERE id='produtividade_produtos';
UPDATE public.module_catalog SET ordem=6, ramos_aplicaveis=NULL WHERE id='produtividade_rendimento';
UPDATE public.module_catalog SET ordem=7, ramos_aplicaveis=NULL WHERE id='produtividade_tarefas';
UPDATE public.module_catalog SET nome='Apontamento de horas por posto', ordem=8, ramos_aplicaveis=NULL
  WHERE id='produtividade_apontamento';

-- Novos itens de menu (rotas já existentes, system_screens já registradas).
INSERT INTO public.module_catalog (id, nome, grupo, subgrupo, icone, rota, ordem, ativo, is_shared)
VALUES
  ('produtividade_custos_posto','Custos do posto','industrial','produtividade','Coins','/dashboard/produtividade/custos-posto',9,true,true),
  ('produtividade_rateio_admin','Rateio administrativo','industrial','produtividade','Split','/dashboard/produtividade/rateio',10,true,true)
ON CONFLICT (id) DO UPDATE SET
  nome=EXCLUDED.nome, grupo=EXCLUDED.grupo, subgrupo=EXCLUDED.subgrupo, icone=EXCLUDED.icone,
  rota=EXCLUDED.rota, ordem=EXCLUDED.ordem, ativo=EXCLUDED.ativo, is_shared=EXCLUDED.is_shared;

-- PRODUÇÃO (acompanhar = BI).
UPDATE public.module_catalog SET ordem=1 WHERE id='ind_painel_producao';
UPDATE public.module_catalog SET nome='Lançar produção do dia', ordem=2 WHERE id='industrial_apontamento_mobile';

-- Estado real do Rateio em system_screens (estava NULL).
UPDATE public.system_screens SET estado_real='parcial', atualizado_em=now()
  WHERE id='prod_rateio_admin' AND estado_real IS NULL;

COMMIT;
