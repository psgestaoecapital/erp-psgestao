-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 311
-- "Agenda, tarefas e avisos" (rota /dashboard/projetos/agenda).
-- Placar sem cobertura para 6 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Tela: src/app/dashboard/projetos/agenda/page.tsx -> reutiliza o componente compartilhado
--    AgendaComercialView (RD-26, nao recria), a MESMA agenda comercial do P&M sobre erp_agendamento
--    (origem_modulo, RLS por empresa, fn_agendamento_*). Visoes dia/semana/mes; cada login ve a PROPRIA
--    agenda (eventos/tarefas em que e responsavel ou que criou); criar/editar/status.
--  Campos de erp_agendamento: titulo, cliente_id/cliente_nome, responsavel_id/responsavel_nome, data,
--    hora_inicio, hora_fim, status, orcamento_id, os_id, local, link_reuniao, observacao, dados.
--  Sino de avisos no topo: src/components/layout/TopNav.tsx (Bell) com contagem (chamados + notificacoes do
--    proprio trabalho erp_notificacao_usuario + alertas) e dropdown.
--
--  LACUNAS: motor de lembretes automaticos configuraveis (orcamento sem resposta, vencimentos, documento
--    vencendo) com regras ajustaveis; avisos de AGENDA no sino e resumo de tarefas atrasadas/de hoje no
--    Dashboard geral; tarefa com prioridade, anexos, vinculo a contrato, recorrencia e reagendamento;
--    visao por OBRA e da EMPRESA inteira e os tipos visita/vistoria/entrega/manutencao; MODO Pessoa fisica.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO =====
  ('735d21a3-7edb-46d9-8c96-863d7ea161e6', 'atendido',
   'Agenda comercial no Hub (HubAgendaPage, eyebrow "Hub de Projetos - Agenda comercial") reaproveita a MESMA agenda da area comercial via AgendaComercialView (RD-26, nao recria) sobre erp_agendamento, com data, hora_inicio/fim, cliente (lead) por cliente_id/cliente_nome, responsavel, local, link_reuniao e observacao. Dados, RLS por empresa e a ajuda "?" sao os mesmos do P&M.'),
  -- ===== PARCIAIS =====
  ('7182d1ee-bd1c-49a0-a396-28d7787ad2d8', 'parcial',
   'A agenda e generica e serve Construtora, Prestadora e Escritorio lendo a mesma fonte (erp_agendamento, escopo por empresa). FALTA a versao adaptada do MODO Pessoa fisica.'),
  ('12b263b7-3668-40bf-a144-8678ccde6d5d', 'parcial',
   'Existe o sino de avisos no topo (TopNav/Bell) com contagem e dropdown, somando chamados (sugestao_notificacao) e avisos do proprio trabalho (erp_notificacao_usuario). FALTAM os avisos de AGENDA no sino (tarefas de hoje/atrasadas) e o resumo de tarefas atrasadas e de hoje no Dashboard geral do Hub.'),
  ('ec126064-f1b4-4657-82e3-397296c01f38', 'parcial',
   'A agenda ja tem tarefas com responsavel, prazo (data), situacao (status) e vinculo a cliente, orcamento (orcamento_id) e OS (os_id), editaveis pela propria tela. FALTAM prioridade, anexos, vinculo a contrato, recorrencia, reagendamento e registro de conclusao como campos proprios da tarefa.'),
  ('f91249be-6bc2-412b-a29c-0e3301184b05', 'parcial',
   'Visoes de dia, semana e mes (AgendaComercialView) e agenda INDIVIDUAL (cada um ve a propria: eventos/tarefas em que e responsavel ou que criou). FALTAM a agenda POR OBRA e a da EMPRESA inteira, e os compromissos de visita, vistoria, entrega e manutencao como categorias proprias (hoje compromisso generico + reuniao).'),
  -- ===== AUSENTE =====
  ('1209f5e4-0eee-4180-91ac-e8291181ac54', 'ausente',
   'Nao ha motor de lembretes automaticos configuraveis (orcamento sem resposta apos N dias, vencimento de pagamento, reuniao, vistoria, entrega, contrato e documento vencendo) nem regras ajustaveis para evitar excesso de aviso: a agenda e de compromissos/tarefas manuais, sem disparo automatico por regra.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
