-- RD-95: texto de ajuda ("?") do seletor de período do gráfico "Faturamento por período"
-- da tela /dashboard/comercial/meu-painel (Pedido do CEO 03/12). Aditivo e idempotente
-- (catálogo global de ajuda; sem dado de cliente, sem DDL de estrutura).
INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('com.painel.faturamento.periodo', '/dashboard/comercial/meu-painel', 'Meu painel de vendas', 'Faturamento por período',
  'Botão (Dia · Semana · Mês · Trimestre · Semestre · Ano).',
  'Agrupa o mesmo faturamento do período escolhido pela granularidade do botão, sem puxar dado novo. Ao abrir, o painel já escolhe sozinho conforme o intervalo (até 45 dias mostra por dia; até 6 meses por semana; acima disso por mês) — você troca quando quiser e a escolha fica guardada. No gráfico, a dica mostra o intervalo de cada barra, o faturamento e a variação contra o período anterior; a barra marcada "parcial" ainda não fechou (o mês corrente, por exemplo).',
  'Num intervalo de um ano, troque para "Mês" e veja 12 barras; passe o mouse em nov/26 para a variação contra out/26.',
  'Ler a barra "parcial" como período fechado — ela ainda está em andamento e vai crescer.',
  'comercial', 31, 'publicado')
ON CONFLICT (chave) DO NOTHING;
