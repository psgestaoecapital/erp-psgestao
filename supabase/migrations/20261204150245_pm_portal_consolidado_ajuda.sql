-- P&M · Tela 122 (Relatório de performance / white-label · consolidado) · AJUSTES do revisor na #7424.
-- RD-95 vale para INDICADOR e AÇÃO, não só para campo: o título "Consolidado dos clientes" (indicador/seção) e
-- o botão "Modo apresentação" (ação) precisam de "?". Esta migration só ACRESCENTA as 2 chaves de ajuda deles;
-- o <AjudaCampo> na tela chega na PR da tela (#7424, mesmo ramo).
--
-- Aditiva/idempotente: ON CONFLICT (chave) DO NOTHING; não toca nenhuma linha existente. Catálogo global
-- (erp_ajuda_campo), sem impacto em dado de cliente. RLS/anon da tabela já definidas.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.portal.consolidado', '/dashboard/pm/portal-cliente', 'Consolidado dos clientes',
   'Consolidado dos clientes',
   'Não se preenche: é uma visão de leitura (roll-up). Mostra uma linha por cliente com o total de produções do período e a quebra por situação (em aprovação, em produção, entregue).',
   'Dá a visão de toda a carteira num lugar só, para comparar clientes e achar quem está parado ou sobrecarregado sem abrir cliente por cliente.',
   'Carteira com 9 clientes → 9 linhas, cada uma com o total e quanto já foi entregue no mês.',
   'Ler o consolidado achando que é de um cliente só: ele soma a carteira inteira da empresa selecionada.',
   'pm', 1, 'publicado'),
  ('pm.portal.modo_apresentacao', '/dashboard/pm/portal-cliente', 'Consolidado dos clientes',
   'Modo apresentação',
   'Não se preenche: é uma ação. Abre o consolidado dos clientes em tela cheia e limpa, para mostrar numa reunião; a tecla Esc fecha.',
   'Deixa a visão pronta para projetar ou compartilhar a tela com o cliente, sem os controles de edição distraindo.',
   'Clicar em "Modo apresentação" → o consolidado ocupa a tela inteira para a reunião.',
   'Clicar sem nenhum cliente com produção no período: o botão fica desabilitado porque não há o que apresentar.',
   'pm', 2, 'publicado')
ON CONFLICT (chave) DO NOTHING;
