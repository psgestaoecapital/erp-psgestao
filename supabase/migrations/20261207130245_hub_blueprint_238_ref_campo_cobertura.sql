-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 238
-- "Ref. mercado · HB4" (4 essenciais de operacao de campo/servico: presenca, agenda das equipes,
-- obrigatoriedades da OS, reembolso de km e despesas de campo).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO
-- (RD-38), sem alterar nenhum requisito, sem tocar menu/layout e sem tocar dado de cliente.
-- Resultado honesto: 0 atendido - 4 parcial - 0 ausente.
--
-- Evidencia lida ao vivo (origin/main):
--  - OS de obra: src/app/dashboard/projetos/obras/os/page.tsx — horas da equipe apontadas na propria OS
--    (fn_obra_os_apontar_horas, apontamento por tarefa, NAO monitoramento continuo) e RDO do dia com
--    fotos (fn_obra_rdo_salvar; bucket projetos-plantas por empresa).
--  - Agenda: src/app/dashboard/projetos/agenda/page.tsx (AgendaComercialView, erp_agendamento) e
--    calendario da obra src/app/dashboard/projetos/obras/[id]/calendario/page.tsx.
--  - Viagens/campo: src/app/dashboard/projetos/viagens/page.tsx — km_inicial/km_final por viagem,
--    despesas/cupons por obra com comprovante e rateio, acerto, e vinculo ao GE em erp_viagem_ge_titulo
--    (situacao/valor do titulo no financeiro da GE).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('8a99fb12-f032-41db-8d4f-843fa94ed775', 'parcial',
   'PARCIAL: o Hub aponta horas da equipe POR TAREFA na OS (fn_obra_os_apontar_horas, src/app/dashboard/projetos/obras/os/page.tsx) e no RDO do dia — ou seja, registro pontual, sem monitoramento continuo do colaborador (atende o lado "sem monitoramento"). Falta: presenca explicita amarrada a jornada e o registro de consentimento LGPD do titular para esse apontamento.'),
  ('c95af448-f079-4614-85de-d996175835c7', 'parcial',
   'PARCIAL: existe agenda no Hub (src/app/dashboard/projetos/agenda/page.tsx, AgendaComercialView sobre erp_agendamento) e calendario por obra (src/app/dashboard/projetos/obras/[id]/calendario/page.tsx), e a OS carrega equipe/etapa. Falta: visao dedicada de agenda das EQUIPES por dia (calendario + linha do tempo) e a propagacao em tempo real da mudanca para o app do tecnico.'),
  ('dba8f938-fba7-4ab4-9739-d316c14a0e39', 'parcial',
   'PARCIAL: a OS/RDO do Hub ja coleta fotos e apontamento ao concluir o dia (fn_obra_rdo_salvar, fotos no bucket projetos-plantas; src/app/dashboard/projetos/obras/os/page.tsx). Falta: obrigatoriedades CONFIGURAVEIS por tipo de servico (foto/assinatura/checklist) que o app mostre pendentes e que impecam concluir a OS enquanto faltarem, sem travar a OS.'),
  ('ed059bd8-99c8-4ddc-adb2-96dc80cec866', 'parcial',
   'PARCIAL: viagens de campo (src/app/dashboard/projetos/viagens/page.tsx) cobrem km_inicial/km_final por viagem, despesas/cupons por obra com comprovante (foto) e rateio, acerto, e o lancamento ja vai ao financeiro da GE (vinculo erp_viagem_ge_titulo, situacao/valor). Falta: calculo de reembolso de km PELA ROTA entre servicos (hoje o km e informado manualmente, nao roteirizado).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
