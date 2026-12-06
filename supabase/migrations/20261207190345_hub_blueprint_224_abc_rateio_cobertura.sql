-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 224 (HB6)
-- Curva ABC da obra e rateio entre blocos/fases. 2 requisitos essenciais sem cobertura. Esta migration SO
-- grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Relatorios do orcamento (src/app/dashboard/projetos/obras/[id]/orcamento/relatorios, tela 330): tres
--    formatos sobre o mesmo orcamento por EAP (Sintetico, Analitico, Planilha cega) — NAO ha Curva ABC por
--    servico/insumo/grupo. "abc" em engenharia/page.tsx e so comentario de entrada invalida, nao a curva.
--  Custos da obra (obras/[id]/custos): rateio aparece como CATEGORIA de custo (custo_rateio), nao como
--    distribuicao entre blocos/fases com validacao de 100%.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('a140487f-db97-4531-9e67-b52970c9e293', 'ausente',
   'Os relatorios do orcamento por EAP (tela 330) tem Sintetico, Analitico e Planilha cega, mas NAO a Curva ABC da obra por servico, por insumo e por grupo. Nao ha funcao/visao de classificacao ABC do orcamento da obra.'),
  ('142f2dcf-4d90-43d7-894f-3feee587b267', 'ausente',
   'Em custos da obra, rateio e apenas uma CATEGORIA de custo (custo_rateio). FALTA o rateio entre BLOCOS/FASES com a regra de que soma diferente de 100% vira AVISO com correcao guiada (nunca bloqueio da medicao).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
