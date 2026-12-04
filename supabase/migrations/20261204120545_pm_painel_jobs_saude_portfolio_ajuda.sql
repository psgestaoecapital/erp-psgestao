-- P&M · tela 116 (Painel de Jobs · /dashboard/pm/painel-jobs) · requisito e62bc8b6
-- Bloco "Portfólio — saúde das entregas" (no prazo · em risco · estourado), consolidado por cliente e por
-- projeto, com contagem e filtro. Só falta a chave de ajuda ("?") do indicador em erp_ajuda_campo (RD-95).
-- Migration ADITIVA e idempotente (ON CONFLICT DO NOTHING); nenhuma estrutura é alterada, nenhum dado de cliente.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
SELECT * FROM (VALUES
  ('pm.painel_jobs.saude_portfolio', '/dashboard/pm/painel-jobs', 'Painel de Jobs · Portfólio', 'Saúde das entregas',
   'Indicador automático: não se preenche. Classifica cada entrega ABERTA (ainda não concluída/publicada) pelo prazo — No prazo, Em risco (vence em até 3 dias) ou Estourado (prazo já passou) — e consolida por cliente e por projeto, respeitando o filtro do painel.',
   'Mostra, de relance, onde o portfólio está sob risco: quantas entregas estão no prazo, perto de estourar e já estouradas, por cliente e por projeto. Clique numa situação para ver só os jobs daquela faixa.',
   'Cliente com "Estourado 2 · Em risco 1" tem 3 entregas a resolver; o chip "Estourado" lista os 2 jobs e seus prazos.',
   'Achar que entrega concluída ou sem prazo entra na conta: a saúde é só das entregas abertas COM prazo; as sem prazo aparecem à parte, para ganharem uma data.',
   'pm', 30, 'publicado')
) AS v(chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
ON CONFLICT (chave) DO NOTHING;
