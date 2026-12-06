-- P&M · Relógio automático · fatia A (tempo medido sem clique) · RD-95
-- Ajuda "?" do bloco "Tempo automático do dia (prévia pelo sistema)" na tela 135
-- (/dashboard/pm/apontamento-horas). O bloco é só leitura e consome fn_pm_cronometro_auto
-- (já na main: 20261130190245), que mede o tempo em produção pela atividade da pessoa e
-- desconta pausas acima de 30 min. Origem do dado = 'sistema' (fatia D).
-- Base legal (RD-104/LGPD): a pessoa VÊ o próprio tempo medido (fn_pm_cronometro_auto já
-- limita o não-admin a si mesmo via auth.uid()); nada de captura de tela/teclas; o dado só
-- vira hora lançada quando a pessoa confirmar (fatia C). Legítimo interesse de medir esforço
-- de trabalho combinado, com transparência ao titular.
-- Aditiva e idempotente: só insere a chave de ajuda nova; ON CONFLICT (chave) DO NOTHING
-- preserva o existente. Sem alterar dado de cliente, sem RLS/grant, sem DDL de estrutura.
-- Code: desenvolvedor_4_g.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES (
  'pm.apontamento.tempo_automatico',
  '/dashboard/pm/apontamento-horas',
  'Apontamento · Tempo automático',
  'Tempo automático do dia',
  'Tempo que o sistema mediu sozinho, sem você clicar em cronômetro: conta o período em que o job esteve em produção com a sua atividade (mudanças de etapa e comentários), descontando pausas acima de 30 min sem ação.',
  'Ver quanto tempo real foi dedicado a cada job hoje sem precisar ligar/parar cronômetro — base do apontamento que você confirma depois.',
  '“2,3 h hoje · Job ORC-102 · origem: sistema”.',
  'Confundir com o apontamento salvo: aqui é só a prévia medida pelo sistema; vira hora lançada quando você confirmar o dia.',
  'pm',
  10
)
ON CONFLICT (chave) DO NOTHING;
