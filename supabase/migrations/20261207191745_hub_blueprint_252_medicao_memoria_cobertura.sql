-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 252 (HB5, Ref. mercado)
-- "Memoria de calculo da medicao por formula e variaveis, servico nao orcado na medicao (virando
--  mudanca) e aprovacao com reprovacao e motivo". 1 requisito essencial sem cobertura. Esta migration
-- SO grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO
-- VIVOS (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Aprovacao com REPROVACAO e MOTIVO ja existe: projetos_obra_medicao_etapa tem decisao, motivo,
--    decidido_por, decidido_em (fluxo de etapas de medicao). ATENDIDO nessa parte.
--  FALTA: (a) memoria de calculo da medicao por FORMULA e variaveis (projetos_obra_medicao_item so tem
--    percentual/quantidade/valor, sem formula/variaveis); (b) servico NAO orcado na medicao virando
--    mudanca (item exige obra_item_id ja orcado; sem caminho para item fora do orcamento). Por isso:
--    PARCIAL.
INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('ea31cd05-1621-4d5d-94da-3b04945d357b', 'parcial',
   'Aprovacao com REPROVACAO e MOTIVO ja existe (projetos_obra_medicao_etapa: decisao, motivo, decidido_por, decidido_em). FALTA memoria de calculo por FORMULA e variaveis (projetos_obra_medicao_item so tem percentual/quantidade/valor) e servico NAO orcado na medicao virando mudanca (item exige obra_item_id ja orcado, sem item fora do orcamento).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
