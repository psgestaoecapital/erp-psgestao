-- P&M · tela 105 (Rentabilidade) · req 94c1ffa1 — AJUDA RD-95 da coluna INDIRETAS na "Margem por serviço".
-- A seção "Margem por serviço" passou a descontar, além do custo direto das horas medidas (fn_pm_custo_por_servico),
-- as despesas INDIRETAS da GE rateadas (fn_pm_indiretas_rateio): margem = receita − custo direto − indiretas, por
-- serviço. O rateio por serviço usa a MESMA base declarada (receita ou horas) e soma o mesmo total rateado aos
-- clientes (reconcilia). Esta migration só cadastra o "?" (RD-95) da coluna/KPI nova e atualiza o texto dos "?"
-- de margem para refletir o desconto das indiretas — o front lê as chaves por fn_ajuda_campo_listar.
--
-- ADITIVA e IDEMPOTENTE: INSERT ... ON CONFLICT DO NOTHING + UPDATE só de texto de ajuda. NÃO altera dado de cliente,
-- financeiro, permissão, RLS nem função. Não toca fn_demo_reset. Code: desenvolvedor_5_g.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('pm.margem_servico.indiretas','Margem por serviço','Indiretas rateadas',
 'Valor automático. Despesas indiretas da empresa (Gestão Empresarial) do período, rateadas a este serviço pela base declarada (receita ou horas).',
 'Entra na margem real por serviço: além do custo direto das horas, o serviço carrega sua parte das despesas indiretas da empresa.',
 'R$ 420,00 em Carrossel, quando o serviço responde por parte da receita (ou das horas) do mês.',
 'Somar as indiretas por serviço esperando bater com outra base: o total aqui é o mesmo rateado aos clientes, só visto por serviço.',
 8,'/dashboard/pm/rentabilidade','pm','publicado')
ON CONFLICT (chave) DO NOTHING;

-- Texto dos "?" de margem atualizado para refletir o desconto das indiretas (RD-38: a ajuda descreve o cálculo real).
UPDATE public.erp_ajuda_campo SET
  o_que_preencher = 'Valor automático. Receita do mês menos o custo direto medido e menos as despesas indiretas rateadas do mês.',
  para_que_serve  = 'Mostra o resultado real do mês por trabalho (já com as indiretas da empresa): verde quando a receita cobre custo direto e indiretas, vermelho quando não cobre.',
  exemplo         = 'R$ 13.038,20 (receita R$ 15.300,50 − custo direto R$ 1.842,30 − indiretas R$ 420,00).'
WHERE chave = 'pm.margem_servico.margem_total';

UPDATE public.erp_ajuda_campo SET
  o_que_preencher = 'Valor automático. Receita do serviço menos o custo direto medido e menos as indiretas rateadas do serviço. Só aparece quando o custo direto foi medido.',
  para_que_serve  = 'Mostra o resultado real por tipo de trabalho, já com a parte das despesas indiretas: positivo quando a receita cobre custo e indiretas, negativo quando não cobre.'
WHERE chave = 'pm.margem_servico.margem';
