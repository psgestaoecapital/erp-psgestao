-- P&M · Pauta (tela 10/103) — "?" (RD-95) do alerta amarelo "contratado ultrapassado" AO MOVER o job.
-- Eng. Chefe 14:40 (auditor_pdca_2 · Z1): o aviso de estouro do contratado tem de aparecer ao CRIAR e ao MOVER
-- o job em Briefings, Pauta e Workspace — não só na tela Contratado × realizado. Briefings (criar) e Produção
-- (criar + mover) já avisam; esta PR leva o mesmo aviso ao MOVER o job na Pauta (JobFluxo · onSituacao),
-- reutilizando a RPC de leitura fn_pm_job_previa_contratado (RD-26 reúso, RD-38 provado no dado).
--
-- O QUE ENTREGA: 1 chave de ajuda RD-95 para o alerta novo na Pauta (rota /dashboard/pm/pauta).
--
-- SEGURANÇA / RD-94.1: ADITIVA — só INSERT de 1 linha de catálogo de ajuda (ON CONFLICT DO NOTHING).
-- Não altera coluna, RLS, grant, gatilho nem função; não toca dado de cliente.
-- Faixa dev4g (segundos :45-:54); acima da main.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.pauta.alerta_contratado', '/dashboard/pm/pauta', 'Pauta · Job',
   'Alerta de contratado',
   'Aviso automático que aparece ao MOVER a situação do job: este cliente/tipo de peça ultrapassa a quantidade contratada do item no período. É só um aviso — o job já mudou de situação e segue permitido.',
   'Enxergar o estouro do contratado na hora de mexer no job na Pauta, sem travar o trabalho — o mesmo aviso que você vê ao criar o job em Briefings e no Workspace.',
   '"Atenção: 5 de 4 peças no período. O job seguiu mesmo assim."',
   'Achar que bloqueia a mudança: nunca bloqueia; o job já foi movido e cabe a você decidir seguir assim.',
   'pm', 59, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
-- Code: desenvolvedor_4_g
