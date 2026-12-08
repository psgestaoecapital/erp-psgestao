-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 239
-- "Ref. mercado · HB7" (2 essenciais de assistencia pos-entrega: fila de chamados com SLA e
-- chamado do cliente que vira ordem de servico).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO
-- (RD-38), sem alterar nenhum requisito, sem tocar menu/layout e sem tocar dado de cliente.
-- Resultado honesto: 0 atendido - 1 parcial - 1 ausente.
--
-- Evidencia lida ao vivo (origin/main):
--  - Portal do cliente da obra: src/app/dashboard/projetos/obras/[id]/portal-cliente/page.tsx — o cliente
--    convidado acompanha avanco, fotos, medicoes e faturas em SO LEITURA (decisao CEO 30/10); nao abre chamado.
--  - QR/link de campo: src/app/dashboard/projetos/instalar-app/page.tsx (abre o funil, nao um chamado->OS).
--  - Nao ha, no Hub, fila de chamados por criticidade/prazo (SLA) por contrato: grep "SLA|criticidade|prazo em risco"
--    em src/app/dashboard/projetos e src/components/hub = 0 ocorrencias; a assistencia pos-obra (tela 126) nao tem SLA.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('774eaa19-6be4-46ce-aaea-bf975e3d381e', 'parcial',
   'PARCIAL: existe Portal do cliente da obra (src/app/dashboard/projetos/obras/[id]/portal-cliente/page.tsx; cliente convidado ve avanco/fotos/medicoes/faturas) e QR/link de campo (src/app/dashboard/projetos/instalar-app/page.tsx). Falta: o portal e SO LEITURA (CEO 30/10), entao o cliente ainda nao ABRE chamado que vira ordem de servico, nem ha e-mail de entrada e de saida desse chamado.'),
  ('516eda51-3fec-48e3-9884-cda408575e69', 'ausente',
   'AUSENTE: nao ha no Hub fila de chamados por criticidade e prazo (SLA) por contrato com alerta de prazo em risco. grep "SLA|criticidade|prazo em risco" em src/app/dashboard/projetos e src/components/hub = 0 ocorrencias; a tela de pos-obra/assistencia tecnica (tela 126) nao modela SLA nem criticidade por contrato.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
