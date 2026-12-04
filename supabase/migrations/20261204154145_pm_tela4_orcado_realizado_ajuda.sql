-- P&M · Tela 4 (propostas) · req ff96f033 (quote-to-cash) · RD-95 "?" do painel "Orçado × Realizado".
-- Acompanha o painel só-leitura que compara o valor/horas ORÇADOS da proposta com o CUSTO/HORAS REAIS
-- dos jobs ligados a ela (agency_jobs.proposta_id → fn_pm_job_custos).
-- Aditiva/idempotente: upsert por chave. Não toca dado de cliente.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.propostas.orcado_realizado', '/dashboard/pm/propostas', 'Orçamento',
   'Orçado × Realizado',
   'Não se preenche: é calculado. Mostra o que foi ORÇADO na proposta (valor e horas estimadas dos itens) ao lado do REALIZADO dos jobs já ligados a esta proposta — horas apontadas e custo real.',
   'Serve para ver, depois da entrega, se o trabalho coube no que foi vendido. A margem realizada = valor orçado − custo realizado mostra quanto sobrou de verdade; horas estimadas × realizadas mostram se a estimativa de esforço acertou.',
   'Orçado R$ 6.000 / 40 h estimadas; Realizado 46 h / custo R$ 4.140 → margem realizada R$ 1.860 (31%). Sem job ligado ainda, o realizado aparece vazio.',
   'Comparar valor orçado (receita) com custo realizado e achar que a diferença é "prejuízo": a diferença é a MARGEM. Jobs sem custo lançado não entram no custo realizado; o painel avisa.',
   'pm', 9, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status,
  atualizado_em = now();
