-- P&M · Relógio automático · tela 135 · slice A/C (tempo por etapa) · RD-95
-- Ajuda "?" do bloco "Tempo por etapa (medido pelo sistema)" na tela 135
-- (/dashboard/pm/apontamento-horas). O bloco é só leitura e consome fn_pm_tempo_etapa_pessoa
-- (já na main), que mede o tempo de calendário que cada job passou em cada situação
-- (entrada→saída de cada etapa) a partir das transições reais de agency_job_status_hist —
-- sem a pessoa clicar em cronômetro.
-- Base legal (RD-104/LGPD): a pessoa VÊ o próprio tempo por etapa; a RPC já limita o não-admin
-- a si mesmo via auth.uid(); nada de captura de tela/teclas. Legítimo interesse de medir o
-- esforço de trabalho combinado, com transparência ao titular.
-- Aditiva e idempotente: só insere a chave de ajuda nova; ON CONFLICT (chave) DO NOTHING
-- preserva o existente. Sem alterar dado de cliente, sem RLS/grant, sem DDL de estrutura.
-- Code: desenvolvedor_4_g.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES (
  'pm.apontamento.tempo_etapa',
  '/dashboard/pm/apontamento-horas',
  'Apontamento · Tempo automático',
  'Tempo por etapa',
  'Tempo de calendário que os jobs passaram em cada situação (etapa), medido sozinho pelo sistema: conta a entrada e a saída de cada etapa (em produção, em aprovação, concluído) pelas mudanças de situação registradas — você não precisa clicar em nada.',
  'Ver onde a hora é gasta ao longo do fluxo: quanto tempo os trabalhos ficam em produção, parados em aprovação ou já concluídos, para achar o gargalo da operação.',
  '“Em aprovação · 3 trecho(s) · 4,20 h” — os jobs ficaram 4,2 h em aprovação.',
  'Confundir com as horas trabalhadas: aqui é o tempo de relógio em cada etapa (inclui espera), não o esforço da pessoa — esse aparece em “Tempo automático do dia” e nos lançamentos.',
  'pm',
  11
)
ON CONFLICT (chave) DO NOTHING;
