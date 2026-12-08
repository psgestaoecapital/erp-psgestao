-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 312
-- "Menu e navegacao" (dashboard/projetos; menu lateral do Hub).
-- Placar sem cobertura para 6 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Menu por MODO: module_catalog.ramos_aplicaveis com tokens hub_construtora/hub_prestadora/
--    hub_escritorio/hub_pessoa_fisica + src/components/layout/HubRotaGuard.tsx + fn_hub_rota_permitida
--    (p_company_id, p_rota) adaptam o menu e bloqueiam rota fora do tipo com tela amigavel. O menu do Hub
--    (src/app/dashboard/projetos/*) e uma lista de modulos, NAO agrupada pelos 10 processos de trabalho.
--  Contagem VIVA de modulos por token (module_catalog): construtora 18, prestadora 16, escritorio 13,
--    pessoa fisica 1 — ABAIXO da matriz da spec (28/26/22/12), sobretudo pessoa fisica (1 de 12).
--  Abas da obra (src/app/dashboard/projetos/obras/[id]/*): orcamento, cronograma, medicoes, rdo(diario)
--    existem; NAO ha aba de financeiro, permutas nem documentos dentro da obra.
--
--  LACUNA (ausente): o menu NAO e organizado por processo de trabalho nos 10 grupos nomeados (Dashboard
--    geral; Obras; Projetos e Engenharia; Orcamentos e Propostas; Execucao e Fiscalizacao; Compras e
--    Fornecedores; Financeiro; Contratos e Comercial; Agenda e Pendencias; Administracao).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO =====
  ('ae4b0009-5f64-45b5-b5b8-7ad69c2469ff', 'atendido',
   'O menu se adapta ao preset do MODO: module_catalog.ramos_aplicaveis (tokens hub_construtora/hub_prestadora/hub_escritorio/hub_pessoa_fisica) + src/components/layout/HubRotaGuard.tsx + fn_hub_rota_permitida(p_company_id, p_rota) filtram o menu e as rotas por tipo de empresa.'),
  -- ===== PARCIAIS =====
  ('11a810b9-8c7c-4fa0-b274-7b5b5e933eb1', 'parcial',
   '"Obras" esta no menu lateral e a obra (src/app/dashboard/projetos/obras/[id]/*) da acesso a orcamento, cronograma, medicoes e diario (RDO). FALTAM, como abas da obra, o financeiro, as permutas e os documentos (financeiro e permutas vivem em telas proprias, nao dentro da obra).'),
  ('ad83da5c-8051-47bd-8952-84e0a93b131f', 'parcial',
   'A matriz do menu por tipo existe em module_catalog.ramos_aplicaveis (tokens hub_*). Mas a contagem VIVA de modulos por token (construtora 18, prestadora 16, escritorio 13, pessoa fisica 1) esta ABAIXO da matriz da spec (28/26/22/12); pessoa fisica so tem 1 de 12.'),
  ('db76cb5f-3e8e-48d3-8a54-7cc6e7e1ccfd', 'parcial',
   'O bloqueio amigavel de rota fora do tipo esta implementado (fn_hub_rota_permitida + HubRotaGuard.tsx, nao 404). FALTA o gate que garante que toda tela nova do Hub nasce com ramos_aplicaveis preenchido conforme a matriz de modos (nao ha gate em scripts/gates que reprove PR de tela nova sem a marcacao).'),
  ('29d7a5c7-083c-4f90-a398-b88797d3c8e8', 'parcial',
   'Os cadastros mestres sao unicos e referenciados por id entre as telas do Hub (obra por obra_id, cliente por cliente_id, nota por id), evitando recriar o registro. FALTA uma guarda explicita anti-duplicata (nenhuma tela cria um SEGUNDO registro da mesma obra/cliente/nota) comprovada no banco.'),
  -- ===== AUSENTE =====
  ('7a764e62-e8ab-4bd2-b860-25834d4adec0', 'ausente',
   'O menu do Hub e uma lista de modulos (src/app/dashboard/projetos/*), NAO organizada pelos 10 processos de trabalho nomeados (Dashboard geral; Obras; Projetos e Engenharia; Orcamentos e Propostas; Execucao e Fiscalizacao; Compras e Fornecedores; Financeiro; Contratos e Comercial; Agenda e Pendencias; Administracao) com redirecionamento das rotas antigas.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
