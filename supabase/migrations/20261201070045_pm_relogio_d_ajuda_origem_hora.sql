-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11, prioridade nº 1 da P&M) — Fatia D (tela).
-- "Origem e confiança de cada hora: sistema, conector, confirmada, manual — e os painéis usam isso."
--
-- A fundação da fatia D (colunas agency_timesheet.origem/confianca) já está na main (#6532). Esta PR
-- SURFACEIA a origem na tabela de lançamentos do Apontamento de horas (tela 135): cada hora lançada
-- mostra DE ONDE veio (pelo sistema / por conector / confirmada no dia / manual) e a confiança do
-- dado, para a pessoa e o gestor distinguirem hora medida de hora digitada numa olhada.
--
-- O QUE ENTREGA: 1 chave de ajuda RD-95 para a coluna nova "Origem" da tabela de lançamentos.
--
-- SEGURANÇA / RD-94.1: ADITIVA — só INSERT de 1 linha de catálogo de ajuda (ON CONFLICT DO NOTHING).
-- Não altera coluna, RLS, grant, gatilho nem função; não toca dado de cliente.
-- Faixa dev4g (segundos :45-:54); acima da main.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.apontamento.col_origem', '/dashboard/pm/apontamento-horas', 'Apontamento',
   'Origem',
   'Coluna só de leitura: de onde veio aquela hora — "pelo sistema" (medida sozinha pelo cronômetro automático), "por conector" (importada de uma ferramenta externa), "confirmada" (você confirmou no fechamento do dia) ou "manual" (digitada ou com o cronômetro clicado por você).',
   'Mostra a procedência e a confiança de cada hora, para separar o que o sistema mediu do que foi digitado à mão — os painéis de produtividade e de custo usam essa origem.',
   '"manual" numa hora digitada; "confirmada" numa hora que você aprovou no fechamento do dia.',
   'Achar que "manual" vale menos: hora digitada ou cronometrada pela própria pessoa tem confiança alta — a etiqueta só diz a procedência, não a qualidade.',
   'pm', 57, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
-- Code: desenvolvedor_4_g
