-- Tela 437 · Documentos Recebidos (NF-e) · "Parcelas do financeiro" premium (à vista automática + conta/forma)
-- ------------------------------------------------------------------------------------------------------------
-- Núcleo/compras. SÓ blueprint: registra o requisito vivo da seção de parcelas repaginada.
--   • À VISTA AUTOMÁTICA: nota sem duplicatas (XML sem cobrança) e ainda não lançada abre com 1 parcela sugerida
--     (venc = emissão, ou hoje) no valor total — a soma já bate; NÃO persiste até o operador clicar "Salvar".
--   • Conta e forma de pagamento selecionáveis por parcela (fn_nfe_duplicatas_editar já aceita os dois) — o
--     contas a pagar gerado nasce com a conta/forma escolhida.
--   • Layout premium (RD-96/98): hierarquia e espaçamento claros, soma destacada (verde quando bate), estado
--     vazio acolhedor (não parece erro), ícones lucide (RD-95/100), responsivo no celular.
-- Sem função nova, sem coluna nova: as RPCs (fn_nfe_duplicatas_refazer/editar) e as chaves de ajuda RD-95 das
-- colunas da parcela (parcela_conta/parcela_forma/parcela_valor/parcela_vencimento/parcela_codigo_barras/
-- parcela_primeiro_venc/parcela_refazer_qtd) já existem. Aditiva e idempotente (NOT EXISTS).

INSERT INTO blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline)
SELECT 'gestao_empresarial', 437, 'Documentos Recebidos (NF-e) — Conferência de entrada',
       '/dashboard/compras/documentos-recebidos',
       'Parcelas do financeiro premium: nota à vista (sem duplicatas no XML) abre com 1 parcela sugerida no valor total (venc = emissão/hoje) sem salvar sozinha; conta bancária e forma de pagamento são selecionáveis por parcela e seguem para o contas a pagar; soma destacada que confere com a nota antes de gerar; incluir/editar/excluir parcela com layout limpo, fluido e responsivo.',
       'funcao', 'essencial', 'atendido',
       'ItensNfeRecebida.tsx · ParcelasBlock + pré-preenchimento à vista no carregar(); fn_nfe_duplicatas_editar (conta_bancaria_id/forma_pagamento)'
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_requisito
  WHERE tela_num = 437 AND requisito LIKE 'Parcelas do financeiro premium:%'
);
