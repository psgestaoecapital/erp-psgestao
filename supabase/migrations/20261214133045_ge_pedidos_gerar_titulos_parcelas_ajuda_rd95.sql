-- GE · Pedidos · P1 GE nova_venda (req 0c24c576: parcelas editáveis uma a uma) · RD-95
-- "?" do bloco "Parcelas (valor e vencimento)" do modal "Gerar Contas a Receber" em /dashboard/pedidos.
-- Aditiva e idempotente: só acrescenta a chave de ajuda se ela ainda não existir.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pedidos.gerar_titulos_parcelas', '/dashboard/pedidos', 'Pedidos', 'Parcelas (valor e vencimento)',
   'Ajuste o valor e o vencimento de cada parcela. Elas já vêm divididas igualmente pela condição do pedido; mude o que precisar — a soma das parcelas tem de ser igual ao total do pedido. Use "Redividir igualmente" para voltar ao rateio igual.',
   'Define como o valor do pedido vira títulos em Contas a Receber: quantas parcelas, de quanto cada uma e quando vence. Assim a cobrança acompanha a negociação feita com o cliente (entrada maior, parcelas desiguais, datas específicas).',
   '3 parcelas de um pedido de R$ 1.000: R$ 400 em 10/01, R$ 300 em 10/02 e R$ 300 em 10/03.',
   'Deixar a soma das parcelas diferente do total do pedido, ou uma parcela sem vencimento: os títulos não são gerados até acertar.',
   'gestao_empresarial', 1, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
