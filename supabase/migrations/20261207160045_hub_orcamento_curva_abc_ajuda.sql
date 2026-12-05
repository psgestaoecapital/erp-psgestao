-- HUB · Obras · Orçamento por EAP (tela 315): ajuda "?" (RD-95) do novo painel "Curva ABC".
-- Aditiva e idempotente: só insere a chave se ainda não existir.
-- Não altera estrutura nem dado de cliente (apenas o catálogo de ajuda da interface).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical)
SELECT
  'projetos.orcamento_eap.curva_abc',
  '/dashboard/projetos/obras/[id]/orcamento',
  'Orçamento por EAP',
  'Curva ABC',
  'Nada a preencher: a Curva ABC é calculada sozinha a partir dos itens do orçamento e dos seus valores.',
  'Mostra quais itens concentram a maior parte do custo (classe A = até 80% do total somando do maior para o menor; B = 80% a 95%; C = os 5% finais). Serve para o gestor focar a negociação e o acompanhamento nos poucos itens que pesam mais no orçamento.',
  'Num orçamento de R$ 237.437,50, o item de R$ 113.970,00 (48%) fica em A, o de R$ 80.728,75 (82% acumulado) em B e o de R$ 42.738,75 em C.',
  'Tratar todos os itens com o mesmo esforço: os itens de classe C são muitos, mas juntos pesam pouco; o ganho está em controlar bem os de classe A.',
  'hub_projetos'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'projetos.orcamento_eap.curva_abc'
);
