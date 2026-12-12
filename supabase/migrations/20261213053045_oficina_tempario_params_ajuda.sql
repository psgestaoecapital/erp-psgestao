-- RD-95: "?" nos parâmetros de preço do Tempário da Oficina (margem de mão de obra, margem de peça, horas produtivas/mês).
-- Aditiva e idempotente: só acrescenta chaves de ajuda; não altera dado de cliente nem regra de cálculo.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('oficina.param.margem_mo','/dashboard/oficina/tempario','Oficina','Margem mão de obra (%)',
  'O percentual de margem que entra sobre o custo da mão de obra ao formar o preço do serviço.',
  'Soma a margem ao custo homem-hora para chegar ao preço de venda do serviço no orçamento.',
  '40 significa 40% acima do custo da hora.',
  'Confundir margem (sobre o custo) com markup ou deixar 0 — o serviço sai no preço de custo.',
  'oficina',61,1,'publicado'),
 ('oficina.param.margem_peca','/dashboard/oficina/tempario','Oficina','Margem peça (%)',
  'O percentual de margem que entra sobre o custo da peça ao formar o preço de venda da peça.',
  'Soma a margem ao custo da peça para chegar ao preço cobrado do cliente no orçamento.',
  '35 significa 35% acima do custo da peça.',
  'Deixar 0 ou usar a mesma margem do serviço quando a política de peça é diferente.',
  'oficina',62,1,'publicado'),
 ('oficina.param.horas_produtivas','/dashboard/oficina/tempario','Oficina','Horas produtivas / mês',
  'Quantas horas por mês a oficina efetivamente fatura em serviço (descontando ociosidade e paradas).',
  'É o divisor do custo fixo mensal para achar o custo por hora produtiva, base do preço do serviço.',
  'Um mecânico em tempo integral costuma render de 150 a 170 h produtivas/mês.',
  'Usar as horas contratadas (220) em vez das produtivas — o custo por hora fica subestimado.',
  'oficina',63,1,'publicado')
ON CONFLICT (chave) DO NOTHING;
