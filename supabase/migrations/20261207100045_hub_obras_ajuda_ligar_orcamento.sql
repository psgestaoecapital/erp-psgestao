-- HUB (CEO 04/12 · item 2): ajuda "?" (RD-95) do novo aviso "Ligar a orçamento" no card de Obras.
-- Aditiva e idempotente: só insere a chave se ainda não existir. Não altera estrutura nem dado de cliente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical)
SELECT
  'projetos.obras.ligar_orcamento',
  '/dashboard/projetos/obras',
  'Card da obra',
  'Ligar a orçamento',
  'Toque no aviso e escolha a proposta (orçamento aprovado ou convertido em pedido) do mesmo cliente que deu origem a esta obra.',
  'A obra puxa o valor previsto e o escopo da proposta ligada. Enquanto não há proposta ligada, o valor previsto fica R$ 0 e a margem não aparece.',
  'Obra em andamento sem valor → ligar à proposta aprovada do cliente → valor previsto e itens do escopo aparecem na obra.',
  'Deixar a obra sem proposta ligada e achar que o "R$ 0" é erro de cálculo: ele fica zero porque não há de onde puxar o valor.',
  'hub_projetos'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'projetos.obras.ligar_orcamento'
);
