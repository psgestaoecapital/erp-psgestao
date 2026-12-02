-- P&M · Tela 122 (Relatório de performance ao cliente / white-label) · req 06d27d3a · RD-95 "?".
-- "Metas e orçamento do cliente com acompanhamento e alerta de anomalia."
-- Esta migration só ACRESCENTA a chave de ajuda do indicador "Alerta de anomalia" do Relatório mensal
-- (contratado × entregue por cliente). A régua de meta/orçamento é o CONTRATADO do mês e o acompanhamento
-- é o cumprimento (entregue ÷ contratado), que a tela já mostra (fn_pm_portal_relatorio_mensal).
-- O indicador em si (front) chega na PR da tela; aqui vai só o "?" dele, para não entregar campo sem ajuda.
--
-- Aditiva/idempotente: upsert pela própria chave; não toca nenhuma linha existente. Sem impacto em dado de
-- cliente (a tabela de ajuda é catálogo global do produto). RLS/anon da erp_ajuda_campo já definidas.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.portal.relatorio_anomalia', '/dashboard/pm/portal-cliente', 'Relatório mensal',
   'Alerta de anomalia',
   'Não se preenche: é um sinal de leitura. Aparece no cliente do relatório mensal quando a entrega do mês foge do contratado — nada entregue ainda com escopo contratado, ou entrega bem acima do contratado.',
   'Chama a atenção para o cliente que precisa de ação antes que ele perceba: cobrança de produção parada (paga, sem entrega) ou escopo estourado (pode virar cobrança extra). É o acompanhamento de metas/orçamento do mês virando alerta.',
   'Cliente com 4 posts contratados e 0 entregues no fim do mês → "Sem entrega (anomalia)". Cliente com 6 entregues para 4 contratados → "Acima do contratado".',
   'Ignorar o alerta: o cliente percebe a falha de entrega ou recebe cobrança extra sem aviso prévio.',
   'pm', 4, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status,
  atualizado_em = now();
