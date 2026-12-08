-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 116 "HB4 Gestao de ativos" (equipamentos).
-- O placar estava SEM NENHUMA cobertura (11 requisitos essenciais com status NULL). Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar
-- requisito e sem tocar em dado de cliente. Apenas os 11 requisitos ESSENCIAIS (2 parcial + 9 ausente).
--
-- Evidencia lida ao vivo (12/2026):
--  Existe um modulo de FROTA (VEICULOS): src/app/dashboard/projetos/frota/page.tsx + erp_hub_frota_veiculo,
--    erp_hub_frota_manutencao_plano (fn_hub_frota_manutencao_plano_salvar_v) e _registro
--    (fn_hub_frota_manutencao_registrar), erp_hub_frota_custo/_documento, rastreio/km. E para VEICULOS.
--  NAO existe modulo de GESTAO DE ATIVOS/EQUIPAMENTOS de obra: nenhuma tabela de equipamento/ativo/
--    patrimonio/bens moveis; nenhuma tabela de abastecimento/tanque/combustivel/cupom; nenhuma de
--    movimentacao/alocacao/transferencia/plaqueta de equipamento (rh_alocacao e alocacao de PESSOAL).
--  Por isso 2 requisitos de manutencao ficam PARCIAL (o modulo de frota mostra o padrao, so para veiculos)
--  e os demais ficam AUSENTE. Requisitos "ref. mercado" (prioridade mantida pelo Eng. Chefe).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS (analogo existe so no modulo de FROTA/veiculos) =====
  ('dde4d019-8d9e-4a2e-8ada-1a935efe7784', 'parcial',
   'Plano de manutencao preventiva existe no modulo de FROTA (por km): erp_hub_frota_manutencao_plano + fn_hub_frota_manutencao_plano_salvar_v, na tela /dashboard/projetos/frota. So para VEICULOS; nao ha plano preventivo para equipamentos de obra em geral.'),
  ('df8b8349-325b-47a5-a41d-1ac74cc823bf', 'parcial',
   'Registro de manutencao existe no modulo de FROTA: erp_hub_frota_manutencao_registro + fn_hub_frota_manutencao_registrar (manutencao por item/checklist). So para VEICULOS; ordem de manutencao de equipamento com status que muda sozinho nao existe.'),
  -- ===== AUSENTES (nao ha modulo de gestao de ativos/equipamentos) =====
  ('016270de-4603-4b4d-bcfc-6ea6d7fefc26', 'ausente',
   'Motivos de movimentacao de equipamentos nao existem: nenhuma tabela de movimentacao de equipamento/ativo.'),
  ('10ee2723-4b94-4f11-b3ef-70c112aaa4a6', 'ausente',
   'Situacao e alocacao dos equipamentos por obra nao existe: nenhum cadastro de equipamento/ativo nem vinculo equipamento<->obra (rh_alocacao e alocacao de PESSOAL).'),
  ('19e60ec0-2446-4d58-a5c0-773fdf529a54', 'ausente',
   'Transferencia de equipamentos entre obras nao existe: sem cadastro de equipamento nem movimento entre obras.'),
  ('491ef500-f478-4369-ae4e-839c28ea1830', 'ausente',
   'Plaqueta/QR dos equipamentos nao existe: sem cadastro de equipamento/ativo com codigo/plaqueta.'),
  ('62c597dc-c0aa-4eb2-b1aa-98b964d1d6f5', 'ausente',
   'Combustiveis dos equipamentos da obra nao existem como cadastro proprio (erp_hub_frota_veiculo tem o campo combustivel do veiculo, mas nao ha gestao de combustiveis de equipamentos).'),
  ('8bd6c5b7-5bf9-4d57-9cbe-326f2107a554', 'ausente',
   'Cupons de abastecimento com tolerancia nao existem: nenhuma tabela de cupom/abastecimento.'),
  ('a454e4c0-db28-4201-b44c-b91aaac5829f', 'ausente',
   'Tanques de combustivel nao existem: nenhuma tabela de tanque.'),
  ('cda19941-908a-4dc2-8297-cb0427d9b603', 'ausente',
   'Utilizacao do equipamento na obra (horas, servicos, ocorrencias) gerando custo nao existe. O modulo de frota controla km/custo de veiculos, nao horas de equipamento gerando custo na obra.'),
  ('ef4dd195-eda0-476e-a637-e271a789d066', 'ausente',
   'Contratos de abastecimento externo nao existem: nenhuma tabela de contrato de abastecimento.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
