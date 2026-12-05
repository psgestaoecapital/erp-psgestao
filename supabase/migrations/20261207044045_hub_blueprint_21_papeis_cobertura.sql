-- Reauditoria do Blueprint do Hub de Projetos — tela 21 (Base protegida · Papeis do Hub).
-- 1 requisito essencial, 0 cobertos. Esta migration SO grava blueprint_tela_cobertura (aditiva e
-- idempotente), reavaliada pelo BANCO VIVO (RD-38), sem alterar requisito, sem tocar status_baseline e
-- sem tocar em dado de cliente (RD-100).
--
-- Leitura ao vivo (12/2026): rbac_papel tem 15 papeis da vertical hub, incluindo hub_rh (RH e
-- departamento pessoal): hub_campo, hub_cliente, hub_comercial, hub_compras, hub_compras_financeiro,
-- hub_encarregado, hub_engenheiro, hub_equipe_campo, hub_financeiro, hub_gerente_obras,
-- hub_orcamentista, hub_rh, hub_socio, hub_terceiro, hub_viewer. O catalogo padrao de papeis do Hub
-- (>= 11, incluindo RH/DP) esta PRESERVADO e ate ampliado para 15.
--
-- Resultado: 1 atendido.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('72643daf-86ee-4d94-828f-7173d8f58cec', 'atendido',
   'PRESERVAR catalogo padrao de 11 papeis do Hub (inclui RH e departamento pessoal): rbac_papel tem 15 papeis da vertical hub, incluindo hub_rh (RH/DP) — hub_campo, hub_cliente, hub_comercial, hub_compras, hub_compras_financeiro, hub_encarregado, hub_engenheiro, hub_equipe_campo, hub_financeiro, hub_gerente_obras, hub_orcamentista, hub_rh, hub_socio, hub_terceiro, hub_viewer. O catalogo esta preservado e ampliado (>= 11, com RH/DP).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
