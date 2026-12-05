-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 330
-- "Central de relatorios e documentos automaticos" (rota /dashboard/projetos/relatorios).
-- Placar sem cobertura para 7 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Rota /dashboard/projetos/relatorios NAO existe (ls sem retorno) -> nao ha central consolidada.
--  Blocos por obra que existem:
--   - Relatorio ao cliente da obra: src/app/dashboard/projetos/obras/[id]/relatorio/page.tsx, so leitura
--     via fn_obra_relatorio_cliente (SECURITY INVOKER, guarda por empresa, REVOKE anon), com avanco, prazo,
--     valor previsto x medido, dias de diario e fotos, e botao Imprimir / Salvar PDF.
--   - Relatorios do orcamento em 3 formatos (sintetico, analitico, planilha cega):
--     src/app/dashboard/projetos/obras/[id]/orcamento/relatorios/page.tsx.
--   - Exportacao PDF/xlsx existe em telas de orcamento (src/app/dashboard/projetos/obras/[id]/orcamento/*).
--
--  LACUNAS: central de relatorios do Hub (rota propria) reaproveitando o relatorio ao cliente; consolidado
--    da ORGANIZACAO (financeiro, fisico-financeiro, curva de custos, semanais/fotograficos, diarios
--    consolidados, historico de notas/pagamentos, fornecedores/contratos/medicoes); relatorios de simulacao
--    de INSS/ISS, pendencias, qualidade, comparativos entre obras e dossies de regularizacao/entrega;
--    filtros por obra/cliente/periodo/responsavel/situacao numa central que respeite as permissoes; MODOS.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO =====
  ('5ecd86d7-6749-493d-8872-da20ad0dbf3e', 'atendido',
   'Relatorios do orcamento em tres formatos (sintetico, analitico e planilha cega sem precos para cotacao com empreiteiros) em src/app/dashboard/projetos/obras/[id]/orcamento/relatorios/page.tsx.'),
  -- ===== PARCIAIS =====
  ('d2f10373-153e-445a-a914-49987c86cd96', 'parcial',
   'Existem blocos por OBRA: Relatorio ao cliente (avanco, prazo, valor previsto x medido, dias de diario e fotos) via fn_obra_relatorio_cliente, e o fisico-financeiro/desembolso por obra. FALTAM o consolidado da ORGANIZACAO e os relatorios de curva de evolucao dos custos, semanais/fotograficos, diarios consolidados, historico de notas e pagamentos, e fornecedores/contratos/medicoes como relatorios proprios.'),
  ('98db904b-35dd-41a2-bff5-f16ce9f6adf6', 'parcial',
   'O Relatorio ao cliente tem Imprimir / Salvar PDF e as telas de orcamento exportam PDF/xlsx (src/app/dashboard/projetos/obras/[id]/orcamento/*). FALTA a exportacao transversal (PDF e Excel e dados estruturados) com logomarca e dados da organizacao/profissional a partir de uma central de relatorios.'),
  -- ===== AUSENTE =====
  ('96edc0ad-a8a3-4204-813f-22146fc0ebc6', 'ausente',
   'A central de relatorios do Hub (/dashboard/projetos/relatorios) NAO existe (rota ausente): ha apenas o relatorio POR OBRA (/dashboard/projetos/obras/[id]/relatorio), sem a central que o reaproveite sem duplicar a geracao.'),
  ('da1f4fdb-dc8c-4958-8a3c-f70e8f1c7734', 'ausente',
   'Nao ha relatorios de simulacao de INSS e ISS, de pendencias e de controle de qualidade, comparativos entre obras, nem dossies de regularizacao e de entrega como saidas de relatorio.'),
  ('0caf345e-0a45-45f4-a610-7662fa6da466', 'ausente',
   'Sem central de relatorios, nao ha os filtros por obra, cliente, periodo, responsavel e situacao numa superficie unica cuja geracao/exportacao respeite as permissoes do usuario (o relatorio por obra e por obra, sem esses filtros).'),
  ('0570f985-3881-4723-aca3-d90d8a867545', 'ausente',
   'Os MODOS (Construtora/Prestadora/Escritorio/Pessoa fisica) da central de relatorios nao existem porque a central nao existe.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
