-- Reauditoria do Blueprint do Hub de Projetos — tela 24 (Base protegida · Telas da GE no menu do Hub).
-- 1 requisito essencial, 0 cobertos. Esta migration SO grava blueprint_tela_cobertura (aditiva e
-- idempotente), reavaliada pelo BANCO VIVO (RD-38), sem alterar requisito, sem tocar status_baseline e
-- sem tocar em dado de cliente (RD-100).
--
-- Leitura ao vivo (12/2026): as telas protegidas da GE aparecem em system_screens e seguem no menu:
--  /dashboard/pedidos, /dashboard/contador, /dashboard/cofre, /dashboard/admin,
--  /dashboard/cadastros/contas-bancarias, /dashboard/configuracoes/fiscal (+ iss-municipios),
--  /dashboard/dev/ibpt. Preservadas e protegidas pela GE-B0.
--
-- Resultado: 1 atendido.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('30f417c9-2909-4e76-bef8-086e1f6a077c', 'atendido',
   'PRESERVAR as telas da GE no menu do Hub, protegidas pela GE-B0 (Pedidos, Contador, Ordens de Servico, Admin, Cofre, Dados da Empresa, Configuracao Fiscal, IBPT e Contas Bancarias): presentes em system_screens — /dashboard/pedidos, /dashboard/contador, /dashboard/cofre, /dashboard/admin, /dashboard/cadastros/contas-bancarias, /dashboard/configuracoes/fiscal (+ /iss-municipios) e /dashboard/dev/ibpt. As telas da GE seguem no menu e protegidas.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
