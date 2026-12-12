-- Crons críticos falhando em silêncio (achado da checagem K9 da auditoria diária, Eng. Chefe 12/12/2026, CEO 10:15).
-- Prova (cron.job_run_details, últimas 24 h, só leitura):
--   job 100 fn_infra_alerta_verificar()  — 144 falhas / 0 sucesso: "violates check constraint erp_truth_alerts_severity_check"
--   job  73 fn_dev_main_teste_alerta()   —  17 falhas:               mesma causa
--   (fn_github_token_vigia também grava severity 'high' → mesma causa quando dispara)
--   job  96 fn_hub_rotear_gaps()         —  72 falhas / 0 sucesso: "Code desenvolvedor_6_g está desligado"
-- Causa 1: as três funções gravam severity = 'high', mas a CHECK da tabela só aceita info/warn/critical — e o próprio
--   fn_briefing_sessao lê severity IN ('critical','high'). Resultado: alerta de infraestrutura (revisor/fila parados),
--   de @pos vermelho e de token do GitHub NUNCA chegava ao briefing. Conserto: a CHECK passa a aceitar 'high' (aditivo,
--   nenhuma linha existente muda; NOT VALID + VALIDATE para travar o mínimo).
-- Causa 2: hub_tela_dono (dono de tela do Hub para o roteador de lacunas) aponta para Codes desligados/pausados
--   (desenvolvedor_6_g desligado; desenvolvedor_4_g = Dev 1, PAUSADO). Conserto: as telas passam ao dono atual do Hub,
--   auditor_pdca_1 (Dev 2), pela divisão do CEO de 12/12. Só configuração interna do roteador; nenhum dado de cliente.

ALTER TABLE public.erp_truth_alerts DROP CONSTRAINT IF EXISTS erp_truth_alerts_severity_check;
ALTER TABLE public.erp_truth_alerts
  ADD CONSTRAINT erp_truth_alerts_severity_check
  CHECK (severity = ANY (ARRAY['info'::text, 'warn'::text, 'high'::text, 'critical'::text])) NOT VALID;
ALTER TABLE public.erp_truth_alerts VALIDATE CONSTRAINT erp_truth_alerts_severity_check;

UPDATE public.hub_tela_dono
   SET code = 'auditor_pdca_1', atualizado_em = now()
 WHERE code IN ('desenvolvedor_6_g', 'desenvolvedor_4_g');
