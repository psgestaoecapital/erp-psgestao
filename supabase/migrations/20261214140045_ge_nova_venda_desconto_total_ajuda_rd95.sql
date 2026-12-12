-- GE · Nova venda (tela 207) · Desconto (R$/%) + Total líquido calculado · RD-95
-- "?" dos novos campos do NovaVendaModal (req 28178ed4 desconto, req b965b6cd total líquido).
-- Aditiva e idempotente: só acrescenta a chave de ajuda se ela ainda não existir.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('orcamento.nova_venda.desconto', '/dashboard/orcamento', 'Nova venda', 'Desconto',
   'Informe o desconto da venda. Use o botão R$ para um valor fixo (ex.: R$ 50,00) ou % para um percentual sobre o valor bruto (ex.: 10).',
   'Reduz o valor bruto para chegar ao total líquido, que é o que vira a conta a receber do cliente.',
   '10% sobre R$ 1.000,00 = R$ 100,00 de desconto',
   'Lançar um desconto igual ou maior que o valor bruto — o total líquido ficaria zero ou negativo e a venda não salva.',
   'gestao_empresarial', 17, 1, 'publicado'),
  ('orcamento.nova_venda.total_liquido', '/dashboard/orcamento', 'Nova venda', 'Total líquido',
   'Campo calculado automaticamente: valor bruto menos o desconto. Não é digitado.',
   'Mostra o valor que será cobrado do cliente (a conta a receber é gerada por este total).',
   'R$ 1.000,00 − R$ 100,00 = R$ 900,00',
   'Esperar que o total mude sem preencher o valor bruto — o desconto só é aplicado sobre o valor bruto informado.',
   'gestao_empresarial', 18, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
