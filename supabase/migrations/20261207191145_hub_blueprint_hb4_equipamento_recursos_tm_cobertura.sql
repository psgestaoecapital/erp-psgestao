-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — cluster HB4 Equipamento/Recursos/T&M
-- Telas Ref. mercado 172 (Project Equipment), 175 (Resource Planning), 176 (T&M Tickets), 1 requisito
-- essencial cada, nunca auditado. Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente,
-- NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito e sem tocar em dado de
-- cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  erp_frota / erp_hub_frota_veiculo / erp_hub_frota_custo (veiculo_id, categoria, valor, pagar_id) /
--    erp_hub_frota_manutencao_plano/_registro: gestao de frota com custo e manutencao, mas o custo liga a
--    VEICULO (veiculo_id), NAO a obra; nao ha QR por equipamento alocado a obra.
--  rh_alocacao (posto_id, funcionario_id, funcao_real, turno, ativo): alocacao por POSTO/TURNO, nao uma
--    alocacao de pessoas/equipamentos as obras no TEMPO (quadro/Gantt). O Gantt existe no cronograma
--    (src/app/dashboard/projetos/obras/[id]/cronograma) mas para TAREFAS, nao recursos.
--  erp_os_apontamento (os_id, servico_id, tempo_estimado_h, tempo_real_h, status): apontamento de OS,
--    nao um ticket de servico extra (T&M) assinado no campo, offline, que vire mudanca/aditivo.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- 172 HB4 Project Equipment
  ('9ab90782-44df-45b5-a155-a95cbb83ed0b', 'ausente',
   'Ha gestao de frota/veiculos com custo e manutencao (erp_frota, erp_hub_frota_veiculo, erp_hub_frota_custo, erp_hub_frota_manutencao_*). FALTA o equipamento com QR ALOCADO A OBRA ligando apontamento, inspecao e custo: erp_hub_frota_custo liga a veiculo (veiculo_id), nao a obra, e nao ha QR nem alocacao por obra.'),
  -- 175 HB4 Resource Planning
  ('1e4177a4-aa0b-44fc-b61b-81a32e5fdf85', 'ausente',
   'rh_alocacao aloca por POSTO/TURNO (posto_id, funcionario_id, turno), nao as obras no TEMPO; o Gantt do cronograma e de TAREFAS, nao de recursos. FALTA o quadro/Gantt de alocacao de pessoas e equipamentos as obras no tempo, com aviso ao alocado.'),
  -- 176 HB4 T&M Tickets
  ('fb702fd8-8a35-4103-9118-146e56c4b254', 'ausente',
   'Existe o apontamento de OS (erp_os_apontamento: tempo_estimado_h, tempo_real_h, status). FALTA o ticket de servico extra (T&M) registrado e ASSINADO no campo, OFFLINE, que vire mudanca/aditivo no contrato.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
