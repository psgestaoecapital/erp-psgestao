-- P&M · tela 114 · Z2 (rentabilidade REAL) — ajuda RD-95 da seção "Margem por entrega"
-- (receita por entrega − custo COMPLETO do job: folha medida + terceiros + indiretas rateadas),
-- wiring de fn_pm_margem_por_entrega em /dashboard/pm/rentabilidade.
-- Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE); só catálogo de ajuda, sem DDL de estrutura.
-- Code: code-desenvolvedor-3

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.margem_entrega.kpi_receita', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Receita do mês',
   'Valor automático. A receita por entrega do mês (o fee recorrente repartido pelos serviços/entregas dos contratos).',
   'É o lado receita da margem completa do mês — a mesma receita distribuída da seção acima.',
   'R$ 17.498,50 no mês de referência.',
   'Esperar o faturamento bruto: aqui é a receita já repartida por serviço/entrega, não o total faturado.',
   'pm', 10, 'publicado'),

  ('pm.margem_entrega.kpi_custo', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Custo completo',
   'Valor automático. O custo COMPLETO dos jobs com contrato no mês: horas medidas × custo/hora real + terceiros vinculados + indiretas rateadas.',
   'É o custo real que a margem desconta da receita — sem digitar, vindo das horas medidas e dos lançamentos ligados ao job.',
   'R$ 15.327,35 de custo completo no mês.',
   'Comparar com o custo da "Margem por serviço": lá é só a hora medida; aqui o custo é completo (terceiros e indiretas inclusos).',
   'pm', 20, 'publicado'),

  ('pm.margem_entrega.kpi_margem', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Margem do mês',
   'Valor automático. Receita do mês menos o custo completo dos jobs com contrato (margem de fee do mês).',
   'Mostra, em reais, se o fee recorrente paga o custo real do trabalho entregue no mês.',
   'R$ 2.171,15 de margem (receita R$ 17.498,50 − custo R$ 15.327,35).',
   'Ler como lucro final: ainda não entram aqui os jobs avulsos (sem contrato), mostrados à parte.',
   'pm', 30, 'publicado'),

  ('pm.margem_entrega.kpi_margem_pct', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Margem %',
   'Valor automático. A margem do mês dividida pela receita do mês, em percentual.',
   'É o sinal rápido da saúde do fee: quanto sobra de cada real de receita recorrente depois do custo completo.',
   '12,4% quando a margem é R$ 2.171,15 sobre R$ 17.498,50.',
   'Comparar com metas de outro período sem olhar o valor: % alta com receita baixa ainda pode ser pouco dinheiro.',
   'pm', 40, 'publicado'),

  ('pm.margem_entrega.custo_item', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Custo alocado',
   'Valor automático. A parcela do custo completo do contrato alocada a este serviço, pela mesma participação da receita.',
   'Reparte o custo real do contrato entre os serviços para comparar receita × custo linha a linha.',
   'R$ 10.196,40 alocados ao serviço que representa 100% do contrato.',
   'Esperar custo por serviço medido direto: aqui o custo do contrato é rateado pela participação da receita.',
   'pm', 50, 'publicado'),

  ('pm.margem_entrega.margem_item', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Margem do serviço',
   'Valor automático. Receita do serviço menos o custo alocado a ele no mês.',
   'Mostra onde o fee rende e onde o trabalho sai mais caro que a receita — serviço a serviço.',
   'R$ 2.185,55 positivos num serviço; negativo quando o custo passa a receita.',
   'Ignorar a margem negativa: ela aponta serviço que, no mês, custou mais que a receita repartida.',
   'pm', 60, 'publicado'),

  ('pm.margem_entrega.margem_pct', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Margem % do serviço',
   'Valor automático. A margem do serviço dividida pela receita do serviço, em percentual.',
   'Compara a rentabilidade entre serviços independentemente do tamanho de cada um.',
   '12,5% num serviço com receita R$ 17.498 e custo R$ 15.312.',
   'Confundir com a margem geral do mês: esta é por serviço (uma linha).',
   'pm', 70, 'publicado'),

  ('pm.margem_entrega.custo_por_entrega', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Custo por entrega',
   'Valor automático. O custo alocado ao serviço dividido pelas entregas do mês.',
   'Fecha o custo por peça produzida — o par do "Receita por entrega" para medir a margem por peça.',
   'R$ 200,00 por peça quando R$ 600 de custo viraram 3 entregas.',
   'Esperar número sem entrega medida: sem job medido no mês aparece "—" (dados insuficientes).',
   'pm', 80, 'publicado'),

  ('pm.margem_entrega.margem_por_entrega', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Margem por entrega',
   'Valor automático. A receita por entrega menos o custo por entrega do serviço no mês.',
   'É a rentabilidade de cada peça/entrega — quanto sobra por trabalho realmente entregue.',
   'R$ 300,00 por entrega quando a receita por entrega é R$ 500 e o custo por entrega R$ 200.',
   'Esperar valor sem entrega medida no mês: aparece "—" (dados insuficientes), nunca zero falso.',
   'pm', 90, 'publicado'),

  ('pm.margem_entrega.custo_avulso', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Custo de jobs sem contrato',
   'Valor automático. O custo completo dos jobs do mês que NÃO têm contrato recorrente (trabalhos avulsos).',
   'Mostrado à parte, nunca escondido: a margem do fee acima não o inclui, mas ele existe e consome horas.',
   'R$ 7.170,60 em jobs avulsos fora da margem do fee.',
   'Somar à margem do fee: o avulso é faturado à parte (NFS-e/título da GE), não pelo fee.',
   'pm', 100, 'publicado'),

  ('pm.margem_entrega.nao_vinculado', '/dashboard/pm/rentabilidade', 'Margem por entrega',
   'Terceiros não vinculados',
   'Valor automático. O custo de terceiros lançado na GE no mês que ainda não foi ligado a nenhum job.',
   'Alerta de custo real que falta vincular — enquanto não ligado, não entra na margem de nenhum serviço.',
   'R$ 1.200,00 de terceiros sem job vinculado no mês.',
   'Tratar como custo já distribuído: até vincular ao job, ele fica fora da margem por entrega.',
   'pm', 110, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo,
  erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem,
  status = EXCLUDED.status,
  atualizado_em = now();
