-- P&M · tela 135 (Apontamento de horas) · RELÓGIO AUTOMÁTICO fatia D — requisito dfccf434.
-- "Tempo de calendário por etapa registrado sozinho pela mudança de situação (quando entrou e saiu de cada etapa)."
--
-- A fundação já existia (fn_pm_tempo_etapa_pessoa, lê agency_job_status_hist, LGPD por auth.uid()), mas NÃO estava
-- em nenhuma tela — por isso o requisito estava PARCIAL. Esta PR leva o número ao usuário: um painel só-leitura
-- "Tempo por etapa (automático · 30 dias)" no Apontamento de horas, agrupando as horas de calendário por etapa.
--
-- O QUE ENTREGA:
--   1. 1 chave de ajuda RD-95 para o painel novo.
--   2. Reconciliação RD-38 do requisito dfccf434: parcial -> atendido (surfacing comprovado).
--
-- SEGURANÇA / RD-94.1: ADITIVA — só INSERT de catálogo de ajuda (ON CONFLICT DO NOTHING) e UPDATE do registro de
-- verdade do blueprint (reference global). Não altera coluna, RLS, grant, gatilho nem função; não toca dado de cliente.
-- Faixa dev4g (segundos :45-:54); acima da main.

-- 1) Ajuda RD-95 do painel "Tempo por etapa".
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.apontamento.tempo_etapa', '/dashboard/pm/apontamento-horas', 'Apontamento',
   'Tempo por etapa (automático)',
   'Painel só de leitura: o sistema mede sozinho quanto tempo de calendário cada etapa durou, pela mudança de situação do job (quando entrou e saiu de cada etapa) nos últimos 30 dias. Ninguém digita — a fonte é o histórico de situação do job.',
   'Ver onde o calendário está indo sem apontar nada: quanto tempo os jobs passam em produção, em aprovação ou aguardando, para achar gargalo de etapa. Você vê o seu; o gestor vê a equipe (LGPD).',
   'Nos últimos 30 dias: 180 h em Em produção, 40 h Em aprovação, 25 h Aguardando — a fila de aprovação está segurando.',
   'Confundir com as horas lançadas: aqui é o tempo de CALENDÁRIO da etapa (relógio de parede), não a hora trabalhada apontada no job.',
   'pm', 59, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 2) Reconciliação RD-38: o surfacing do requisito dfccf434 está entregue (painel no Apontamento de horas).
UPDATE public.blueprint_tela_requisito
   SET status_baseline = 'atendido',
       evidencia_baseline = 'dev4g · /dashboard/pm/apontamento-horas · painel "Tempo por etapa (automático · 30 dias)" (data-testid=apont-tempo-etapa) chama fn_pm_tempo_etapa_pessoa (mede entrou/saiu de cada etapa pela mudança de situação do job, LGPD por auth.uid()). Fundação #6532 + surfacing nesta PR.',
       validado_em = now(),
       validado_por = 'desenvolvedor_4_g'
 WHERE id = 'dfccf434-87cf-4e6b-8ecf-040262ddf1fd'
   AND status_baseline = 'parcial';
-- Code: desenvolvedor_4_g
