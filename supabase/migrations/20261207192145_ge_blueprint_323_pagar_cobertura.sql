-- Placar da GE (só dos essenciais) — reavaliação do Blueprint da tela 323 · GE-B1 · Financeiro - Contas a Pagar.
--
-- Os 11 requisitos ESSENCIAIS desta tela estavam SEM NENHUMA cobertura em blueprint_tela_cobertura
-- (o placar da GE refletia só o status_baseline). Esta migration SÓ grava blueprint_tela_cobertura
-- (aditiva e idempotente): reavaliação pelo CÓDIGO VIVO + banco do módulo financeiro (RD-38), sem alterar
-- requisito, sem tocar em status_baseline e sem tocar em dado de cliente. Referencia os requisitos apenas
-- pelo id (RD-100: nenhum nome de sistema de terceiros reintroduzido no arquivo).
--
-- Leitura ao vivo (12/2026), por rota/componente/RPC/tabela:
--   src/app/dashboard/financeiro/pagar/page.tsx -> src/components/financeiro/ListagemPagarReceberView.tsx
--   (grid, filtros por coluna, ordenação, recorte, exportação PDF/Excel), NovaDespesaForm + RateioDespesa,
--   MarcarPagoLoteModal, EditarLancamentoModal, src/app/dashboard/financeiro/remessa-pagamento/page.tsx;
--   banco: fn_pagar_editar_massa, fn_pagar_baixar_pagamento, fn_baixar_pagamento_em_massa,
--   fn_trg_pagar_bloqueado_baixa, erp_pagar_rateio, erp_remessa_pagamento(_item), fn_remessa_datas_pagamento,
--   fn_compras_alcada_obter/_salvar/_usuario_master, erp_compras_alcada_config.
-- Resultado: 4 atendido, 4 parcial, 3 ausente.
--
-- Placar: atendido = capacidade claramente implementada; parcial = existe mas incompleta; ausente = não há.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO (4) =====
  ('bdcef393-6036-4648-9589-b06655b7bcb5', 'atendido',
   'Alteração de títulos/parcelas em massa: fn_pagar_editar_massa altera vários títulos de uma vez; a lista expõe a edição em massa com a whitelist CAMPOS_MASSA incluindo "Vencimento" (data_vencimento) em ListagemPagarReceberView.tsx (l.33-40, ações em massa l.321-328). Vencimento de vários títulos alterado numa só ação.'),
  ('5e6d13fd-9f9c-4889-9f1d-392a2dd70b43', 'atendido',
   'Consulta de títulos a pagar em data grid: ListagemPagarReceberView.tsx tem grid com filtros por coluna (pessoa, valor mín/máx, forma de pagamento — l.363-388, 898-906), ordenação de colunas (pagSort l.418) e recorte por deep-link; exportação em PDF e Excel pelo ExportarListaButton.tsx (lib/export/relatorioLista) com os KPIs e totais do topo. Visão personalizável por filtros + exportação.'),
  ('74171dce-90a9-4b15-8420-e5f4e2945033', 'atendido',
   'Inclusão de baixas (CP) manual: baixa individual por fn_pagar_baixar_pagamento, com juros/multa/desconto no EditarLancamentoModal.tsx (saldo = (valor + juros + multa − desconto) − pago, l.249-254); baixa em lote pelo MarcarPagoLoteModal.tsx -> fn_baixar_pagamento_em_massa, escolhendo a conta bancária (erp_banco_contas). Baixa manual por ajuste (juros/multa/desconto), sozinha ou em lote.'),
  ('7122432d-42a1-4877-bf59-cb0fdc94c688', 'atendido',
   'Programação de pagamento em lote (eletrônico): src/app/dashboard/financeiro/remessa-pagamento/page.tsx monta a remessa CNAB 240 dos bancos parceiros a partir dos títulos a pagar selecionados (erp_remessa_pagamento / erp_remessa_pagamento_item, fn_remessa_datas_pagamento) e processa o retorno dando baixa em lotes. Lote de pagamento eletrônico ponta a ponta.'),
  -- ===== PARCIAL (4) =====
  ('fa848021-82e9-461d-828c-c13c4833456a', 'parcial',
   'Alçadas de autorização de pagamento: existe alçada por FAIXA DE VALOR no fluxo de aprovação de Compras/Suprimentos (erp_compras_alcada_config, fn_compras_alcada_obter/_salvar, usuário Master por fn_compras_alcada_usuario_master) e a tela de Contas a Pagar trava a baixa de título bloqueado (bloqueio de pagamento #1672, trigger fn_trg_pagar_bloqueado_baixa) liberado pelo Master. FALTA: níveis/faixas de valor configuráveis próprios do pagamento (alçadas de CP, não só de compras).'),
  ('fa6e0b0d-87b0-46fc-a271-273817b8a7ee', 'parcial',
   'Autorização de pagamento para liberar a baixa: o bloqueio de pagamento por título (#1672) com o trigger fn_trg_pagar_bloqueado_baixa impede a baixa enquanto o título está bloqueado; a liberação é feita pelo usuário Master (mapa id->motivo + is_master em ListagemPagarReceberView.tsx l.314, 949). FALTA: fluxo explícito de aprovar/reprovar parcela com fila e trilha de aprovação — hoje é bloquear/desbloquear, não aprovar/reprovar.'),
  ('fbcc0431-30e4-4050-be44-032626af6261', 'parcial',
   'Cadastro de título a pagar avulso: NovaDespesaForm.tsx grava despesa avulsa com N parcelas editáveis (valor/vencimento por parcela, modo total ou por parcela, l.137-312) e apropriação/rateio por centro de custo via RateioDespesa.tsx -> erp_pagar_rateio (l.160-163). FALTA: bloco de impostos/retenções no cadastro do título avulso (não há entrada de impostos/retenção no avulso).'),
  ('ff454bb2-413c-4058-a768-4d772b14c410', 'parcial',
   'Formas de pagamento: lista canônica fonte única FORMAS_PAGAMENTO em src/lib/financeiro/formasPagamento.ts (Pix com tipo de chave + máscara, Boleto, TED/DOC, Cartão de crédito/débito, Dinheiro, Cheque, Permuta, Débito automático), usada em Pagar e Receber (filtro por coluna e cadastro). FALTA: cadastro gerenciável pelo usuário e DDA / Pix QR Code como formas próprias.'),
  -- ===== AUSENTE (3) =====
  ('0997e215-dd77-4624-a8fe-02e46034727a', 'ausente',
   'Calendário de vencimentos (intervalo mínimo por dia da semana): não há. O cadastro de parcelas usa intervalo em dias e dia fixo do mês (intervaloDias/diaFixo em NovaDespesaForm.tsx), sem regra de intervalo mínimo por dia da semana nem ajuste por dia útil. Nenhuma função/tabela de calendário de vencimento no banco.'),
  ('c416091b-a1ee-4a23-8274-453a4d85d9b7', 'ausente',
   'Rateio padrão (pré-cadastro reutilizável): o rateio do título é digitado por lançamento (RateioDespesa.tsx -> erp_pagar_rateio), sem modelo de distribuição pré-cadastrado e reaplicável aos títulos. As tabelas rateio_regras/rateio_config_empresa servem ao rateio do DRE por linha de negócio (NBC TG 16), não a um modelo reutilizável no cadastro do título a pagar.'),
  ('de83b395-6b6b-44c8-8673-215a66683675', 'ausente',
   'Substituição de previsão financeira (PRV -> título efetivo): não há mecanismo de previsão financeira substituível por título efetivo no Contas a Pagar — nenhuma função/tabela de previsão/substituição de PRV. O "Previsto" existente é o fluxo de caixa por vencimento no DRE (DREHorizontal.tsx), que é projeção de caixa, não previsão de título substituível por baixa de substituição.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
