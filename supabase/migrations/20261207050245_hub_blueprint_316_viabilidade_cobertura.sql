-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 316
-- "Viabilidade do empreendimento (incorporacao)" (sem rota dedicada na main).
-- Placar sem cobertura para 4 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Permutas (subsistema vivo): tabelas hub_permuta, hub_permuta_unidade, hub_permuta_movimento,
--    hub_permuta_documento, hub_permuta_parcela, hub_permuta_vinculo_fin (elo com o Financeiro) e telas
--    src/app/dashboard/hub/permutas/page.tsx + src/app/dashboard/gestao-empresarial/permutas/* (leitor de
--    contrato, fichario, aplicar) controlam credito, documentos/nota e historico da permuta com vinculo ao
--    Financeiro (sem duplicar, via hub_permuta_vinculo_fin). FALTA a ORIGEM na viabilidade: nao existe tela
--    de viabilidade onde a UNIDADE e "marcada como permuta" para alimentar esse controle.
--
--  LACUNAS (ausente): nao ha tela/estudo de viabilidade do empreendimento; portanto nao ha o guard do
--    custo direto vindo do orcamento (315) por vinculo (nunca digitado) com sinal de "desatualizada" quando
--    o orcamento muda; nao ha bloco por MODO (off fora da Construtora); nao ha patrimonio de afetacao
--    (Lei 10.931) com caixa/contas/resultado separados, relatorio para a comissao de representantes e RET.
--    Confirmado por grep em src/app/dashboard/projetos (so comentario no importador do orcamento citando a
--    viabilidade) e por nenhuma tabela de viabilidade/incorporacao/afetacao no banco.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAL =====
  ('11e27397-717f-45fe-bd80-b7f8e611880e', 'parcial',
   'O subsistema de PERMUTAS existe e controla credito, documentos/nota e historico com vinculo ao Financeiro sem duplicar (hub_permuta, hub_permuta_unidade, hub_permuta_movimento, hub_permuta_documento, hub_permuta_vinculo_fin; src/app/dashboard/hub/permutas/page.tsx e src/app/dashboard/gestao-empresarial/permutas/*). FALTA a ORIGEM na viabilidade: nao ha tela de viabilidade onde a unidade e marcada como permuta para alimentar esse controle.'),
  -- ===== AUSENTE =====
  ('28726976-20a4-4c16-bb14-a6d40ab0abaf', 'ausente',
   'Nao ha estudo de viabilidade, logo nao existe o guard do custo direto vindo do orcamento (315) por vinculo (nunca digitado) nem o sinal de "desatualizada" quando o orcamento muda. O importador do orcamento so cita a viabilidade em comentario (src/app/dashboard/projetos/obras/[id]/orcamento/importar/page.tsx).'),
  ('42e79b8d-1f2e-4c23-ba71-37bce703147f', 'ausente',
   'Nao ha bloco opcional de viabilidade por MODO (off por padrao fora da Construtora): sem tela de viabilidade no Hub.'),
  ('39e5337c-9f69-42c8-9087-2dcf1cd24b30', 'ausente',
   'Nao ha patrimonio de afetacao (Lei 10.931) com caixa, contas e resultado separados da incorporadora, relatorio para a comissao de representantes e RET: sem tabela de afetacao/incorporacao no banco e sem tela.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
