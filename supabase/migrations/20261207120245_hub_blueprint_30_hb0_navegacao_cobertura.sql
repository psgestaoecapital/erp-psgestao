-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 30
-- "HB0 - Correcoes da fotografia de 09/10" (2 essenciais de navegacao, tipo guard).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO
-- (RD-38), sem alterar nenhum requisito, sem tocar menu/layout e sem tocar dado de cliente.
-- Resultado honesto: 2 atendido - 0 parcial - 0 ausente (ambos estavam 'ausente' no baseline 09/10).
--
-- Evidencia lida ao vivo (origin/main):
--  - Sub-navegacao do Hub em src/app/dashboard/projetos/layout.tsx: TODAS as abas
--    (Painel/Clientes/Visitas/Propostas/Tabela de preco/Instalar app/Engenharia/Catalogo/
--    Insumos/Mao de obra/Calculadora/Obras/Resultado/Cockpit/Viagens/Frota/Configuracoes)
--    apontam para /dashboard/projetos/*. A aba "Painel" aponta para /dashboard/projetos.
--  - grep por href="/dashboard" (home da GE) em src/app/dashboard/projetos e src/components/hub: 0 ocorrencias.
--  - Entrada "Conectores & APIs" do menu (src/lib/menu/sidebar-config.ts) aponta para
--    /dashboard/conectores, que EXISTE (src/app/dashboard/conectores/page.tsx) — nao e a home da GE.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('808dd3e7-4114-4d06-8b7a-b02ebbd90fee', 'atendido',
   'CORRIGIDO: a entrada de Conectores do menu nao leva mais para a home da GE. src/lib/menu/sidebar-config.ts aponta "Conectores & APIs" para /dashboard/conectores, rota que existe (src/app/dashboard/conectores/page.tsx). A sub-navegacao propria do Hub (src/app/dashboard/projetos/layout.tsx) nao possui entrada de conectores quebrada; todas as abas apontam para /dashboard/projetos/*.'),
  ('7bc59309-1142-4a2a-a29e-c0e99092a937', 'atendido',
   'CORRIGIDO: nenhum link /dashboard (home da GE) dentro do Hub. grep href="/dashboard" em src/app/dashboard/projetos e src/components/hub = 0 ocorrencias; a aba "Painel" da sub-navegacao (src/app/dashboard/projetos/layout.tsx) volta para /dashboard/projetos (painel do Hub). O unico link /dashboard remanescente e o logo global do SidebarHeader, que e a home do app por design, fora do escopo do Hub.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
