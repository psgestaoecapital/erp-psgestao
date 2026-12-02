-- P&M · Tela 16 · Cobrança por etapa (req 9eaa98cd) — ajuda "?" (RD-95) dos seletores Job e Etapa da fatia de UI.
-- 100% ADITIVO: só INSERT de 2 chaves novas em erp_ajuda_campo (ON CONFLICT DO NOTHING). Nada de UPDATE/DELETE.
-- As demais chaves (pm.cobranca.etapa_valor/vencimento/descricao/acao_gerar/lista/acao_estornar) são semeadas pela
-- migration do backend (20261203194545_pm_cobranca_etapa_ge.sql). Esta só acrescenta os dois seletores da tela.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.cobranca.etapa_job', '/dashboard/pm/cobranca', 'Cobrança por etapa', 'Job',
  'O job (trabalho) do qual você quer cobrar uma etapa/entrega.',
  'Define de qual job sairão as etapas disponíveis para cobrar. Só aparecem jobs que têm etapas cadastradas.',
  'Campanha de fim de ano — Cliente X.',
  'Não encontrou o job? Verifique se ele tem etapas cadastradas em P&M · Painel de Jobs.', 'pm', 18, 1, 'publicado'),
 ('pm.cobranca.etapa_etapa', '/dashboard/pm/cobranca', 'Cobrança por etapa', 'Etapa / entrega',
  'A etapa/entrega específica do job que será cobrada do cliente.',
  'Liga a cobrança a uma entrega concreta do job; cada etapa só pode ter uma cobrança viva por vez.',
  'Entrega 1 — identidade visual.',
  'Escolha o job primeiro: a lista de etapas é carregada a partir do job selecionado.', 'pm', 19, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
