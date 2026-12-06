-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — cluster HB9 IA/Relatorios
-- Telas Ref. mercado 211 (Agent Builder), 213 (Assist), 214 (Company 360 Reporting),
-- 215 (mercado AI/Agents), 216 (Project 360 Reporting), 1 requisito essencial cada, nunca auditado.
-- Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo
-- CODIGO/BANCO VIVOS (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  IA em fluxos especificos: importacao de planilha por IA (tabelas-preco/_componentes/ImportarArquivoIA),
--    takeoff, engenharia; comunicador PS com marca de IA (erp_chat_mensagem.is_ia).
--  Relatorios por obra: src/app/dashboard/projetos/obras/[id]/relatorio e /resultado (resultado ja cruza
--    orcamento x contrato x medicao x custo por item de escopo).
--  NAO ha construtor de agentes de IA configuraveis, assistente que responda sobre a obra com links para
--    os itens, nem relatorio consolidado cruzando TODAS as ferramentas/obras montado por pergunta a IA.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- 211 HB9 Agent Builder
  ('488e5a28-829a-47f7-a131-3852c2df548f', 'parcial',
   'Ha IA em fluxos especificos (importacao de planilha por IA em ImportarArquivoIA, takeoff, engenharia). FALTA o CONSTRUTOR de agentes de IA configuraveis (RFI, diario, contrato) quando estaveis.'),
  -- 213 HB9 Assist
  ('04600a16-bd26-4cc4-a787-56fdc2c545ac', 'parcial',
   'Ha IA no comunicador PS (erp_chat_mensagem.is_ia) e em fluxos pontuais. FALTA o ASSISTENTE que responde perguntas sobre a obra com LINKS para os itens (medicao, documento, tarefa).'),
  -- 214 HB9 Company 360 Reporting
  ('7667eed4-28a4-4cda-a06a-c43b54e8fe59', 'ausente',
   'Ha relatorios por obra (relatorio, resultado). FALTA o relatorio consolidado da EMPRESA cruzando ferramentas e obras, montado tambem por pergunta a IA.'),
  -- 215 HB9 mercado AI / Agents
  ('61512113-3b5c-46f9-a679-e4cf1ae4f1e5', 'parcial',
   'IA nativa da PS presente em pontos do produto (importacao por IA, takeoff, comunicador). Item de ACOMPANHAMENTO; ainda sem modulo dedicado de agentes de IA.'),
  -- 216 HB9 Project 360 Reporting
  ('c09b4c6b-6748-480e-99c0-64fabc4d1849', 'parcial',
   'obras/resultado ja cruza orcamento x contrato x medicao x custo por item de escopo (fn_obra_escopo). FALTA o relatorio 360 da obra cruzando TODAS as ferramentas (diario, RFI, documentos, inspecao).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
