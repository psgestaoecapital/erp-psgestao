-- P&M · Tela 107 (IA de preço) · RD-95 "?" da composição direto/indireto do custo mínimo.
-- Acompanha a exibição "Composição do custo mínimo: direto + indireto (rateio R$/h)"
-- (requisito b062044a — rateio do indireto no custo/hora do preço mínimo).
-- Aditiva/idempotente: upsert por chave.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.ia_preco.composicao_custo', '/dashboard/pm/ia-preco', 'Preço sugerido',
   'Composição do custo mínimo',
   'Não se preenche: é calculado. Mostra de que o custo mínimo é feito — o custo direto do serviço (horas × custo/hora da equipe) mais o rateio das despesas indiretas da operação.',
   'Separa o que é custo direto do job do que é despesa indireta (aluguel, software, administração) absorvida por hora. Assim o preço mínimo cobre o custo REAL de rodar a operação, não só a mão de obra do job.',
   'Custo mínimo R$ 3.047,80 = direto R$ 2.027,81 + indireto R$ 1.019,99 (rateio R$ 39,42/h sobre as horas médias do job).',
   'Achar que o indireto é lucro: ele é custo. O rateio é a média das despesas indiretas dos últimos 3 meses dividida pelas horas apontadas no período.',
   'pm', 3, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status,
  atualizado_em = now();

-- Refina o texto do "Preço mínimo": agora inclui o rateio do indireto.
UPDATE public.erp_ajuda_campo
   SET para_que_serve = 'Mostra abaixo de quanto o job dá prejuízo. Inclui o custo direto do serviço e o rateio das despesas indiretas da operação. O preço sugerido é este mínimo mais a margem-alvo; cobrar menos que o mínimo é vender no prejuízo.',
       atualizado_em = now()
 WHERE chave = 'pm.ia_preco.preco_minimo';
