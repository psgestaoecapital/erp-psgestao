-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11, prioridade nº 1 da P&M) — Fatia D (painéis usam a confiança).
-- "Origem e confiança de cada hora: sistema, conector, confirmada, manual — e os painéis usam isso."
--
-- A tabela de lançamentos já mostra a ORIGEM por linha (#6557). Esta PR leva a confiança ao PAINEL:
-- um resumo "Confiança das horas" no Apontamento de horas (tela 135) que agrupa as horas à vista por
-- origem e diz, numa olhada, quanto do total foi MEDIDO/CONFIRMADO pelo sistema × digitado à mão —
-- para a pessoa e o gestor saberem o quanto confiar no custo/produtividade antes de ler a margem.
--
-- O QUE ENTREGA: 1 chave de ajuda RD-95 para o painel novo "Confiança das horas".
--
-- SEGURANÇA / RD-94.1: ADITIVA — só INSERT de 1 linha de catálogo de ajuda (ON CONFLICT DO NOTHING).
-- Não altera coluna, RLS, grant, gatilho nem função; não toca dado de cliente.
-- Faixa dev4g (segundos :45-:54); acima da main.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.apontamento.confianca_horas', '/dashboard/pm/apontamento-horas', 'Apontamento',
   'Confiança das horas',
   'Painel só de leitura: soma as horas dos lançamentos à vista e mostra quanto de cada origem — "pelo sistema" (cronômetro automático), "por conector" (importada), "confirmada" (você confirmou no fechamento do dia) e "manual" (digitada ou cronômetro clicado). A barra de confiança é a parte MEDIDA ou CONFIRMADA pelo sistema sobre o total.',
   'Saber o quanto confiar nos números de custo e produtividade: quanto mais horas medidas/confirmadas pelo sistema, mais firme a margem; muita hora manual pede conferência.',
   'De 40 h no período, 30 h pelo sistema + 4 h confirmadas = 85% de confiança; as 6 h manuais aparecem à parte.',
   'Ler a margem como certa quando quase tudo é manual: o painel avisa a procedência para você decidir se confere antes.',
   'pm', 58, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
-- Code: desenvolvedor_4_g
