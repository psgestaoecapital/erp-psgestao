-- =====================================================================
-- Hub · Catálogo de serviço — ajuda RD-95 ("?") do "Custo mão de obra" da CPU (fatia F1,
-- tarefa "Catálogo: mão de obra e produtividade que batem", Eng. Chefe 03/12).
--
-- PROBLEMA (RD-38): a migration 20261206170145 passou a calcular o custo da mão de obra na CPU
-- com o custo/hora da ficha JÁ COM ENCARGOS — custo/hora × (1 + encargos_pct/100) — mas o texto
-- do "?" (projetos.catalogo.cpu.custo_mao_obra, versao 1) ainda dizia "o custo/hora vem do
-- cadastro" sem citar os encargos, e o exemplo (0,5 h × R$ 25,00 = R$ 12,50) não mostrava a conta
-- real. O "?" precisa mostrar a MESMA conta que a tela calcula, senão induz o usuário a erro.
--
-- CORREÇÃO: atualiza SÓ o texto do "?" desse campo (o_que_preencher/para_que_serve/exemplo/
-- erro_comum), com a fórmula derivada e o exemplo real da DEMO Construtora
-- (b0700000-0000-4000-a000-000000000006), e bump de versao 1 → 2. Nada estrutural, nada de dado
-- de cliente: catálogo de ajuda global. Idempotente (ON CONFLICT (chave) DO UPDATE).
--
-- Prova RD-38 (projetos_mao_obra DEMO Construtora, encargos 72%):
--   Gesseiro R$ 32,00/h × 1,72 = R$ 55,04/h   | Servente R$ 18,00/h × 1,72 = R$ 30,96/h
--   Forro de gesso DEMO-S01: 0,6 h gesseiro + 0,3 h servente por m²
--     = 0,6 × 55,04 + 0,3 × 30,96 = 33,02 + 9,29 = R$ 42,31/m²  (igual ao que a CPU exibe)
-- =====================================================================
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('projetos.catalogo.cpu.custo_mao_obra', '/dashboard/projetos/catalogo/[id]', 'Composição (CPU)',
   'Custo mão de obra',
   'Não é um campo de digitar: é a soma das linhas de mão de obra da composição (BOM). Em cada linha com ficha de mão de obra, usamos o custo/hora da função JÁ COM ENCARGOS — custo/hora × (1 + encargos %) — multiplicado pelas horas por unidade (coeficiente). Linha de mão de obra digitada à mão (sem ficha) entra pelo valor informado, marcada como "valor manual".',
   'Compõe o custo direto da CPU. As horas por unidade vêm da produtividade (jornada × equipe ÷ produtividade por dia); o custo/hora com encargos vem da ficha de mão de obra. O custo/hora da ficha é salário "limpo"; os encargos são aplicados aqui, no custo do serviço.',
   'Forro de gesso (DEMO): gesseiro 0,6 h × R$ 32,00/h × (1 + 72%) = R$ 33,02 + servente 0,3 h × R$ 18,00/h × 1,72 = R$ 9,29 → custo mão de obra ≈ R$ 42,31 por m².',
   'Esquecer os encargos da função: o custo/hora da ficha é salário limpo e o CPU aplica os encargos — não digite o custo já com encargos na ficha. Custo zerado costuma ser coeficiente de mão de obra não informado no BOM, ou ficha sem custo/hora.',
   'hub_projetos', 42, 2, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  ordem           = EXCLUDED.ordem,
  versao          = EXCLUDED.versao,
  status          = EXCLUDED.status,
  atualizado_em   = now();
