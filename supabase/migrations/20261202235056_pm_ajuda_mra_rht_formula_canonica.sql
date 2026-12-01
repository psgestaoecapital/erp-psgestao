-- Z2 · 05b (RD-95) — alinhar o "?" de MRA/RHT à fórmula corrigida (receita canônica).
-- Acompanha 20261201210045 (fn_pm_bi_indicadores: receita = MRR canônico, custo = horas medidas).
-- Conteúdo/ajuda apenas (não é dado de cliente); idempotente por chave.

UPDATE erp_ajuda_campo
   SET para_que_serve = 'Receita recorrente do mês (MRR canônico: contratos recorrentes ativos) ÷ horas medidas no mês (apontamentos confirmados, não excluídos). Mostra quanto cada hora de equipe rende.',
       atualizado_em = now()
 WHERE chave = 'pm.painel.ind_rht';

UPDATE erp_ajuda_campo
   SET para_que_serve = 'Lucratividade ao vivo: (receita recorrente do mês − custo real) ÷ receita. Receita = MRR canônico (contratos recorrentes ativos); custo real = Σ custo das horas confirmadas (medidas e não excluídas).',
       erro_comum = 'Aparece "em cálculo" quando não há receita recorrente lançada ou não há horas apontadas no mês.',
       atualizado_em = now()
 WHERE chave = 'pm.painel.ind_mra';
