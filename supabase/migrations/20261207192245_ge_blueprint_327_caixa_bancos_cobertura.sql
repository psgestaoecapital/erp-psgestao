-- Reauditoria do Blueprint da Gestao Empresarial (gestao_empresarial) — tela 327
-- "GE-B2 · Financeiro - Caixa e Bancos".
-- Placar sem cobertura para 8 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito,
-- sem abrir tela e sem tocar em dado de cliente. RD-100: descricao por termos genericos, sem nome de
-- sistema de terceiro.
--
-- Evidencia lida ao vivo (05/12/2026), com correcao de baseline de 23/11 onde o codigo mudou:
--  * Conciliacao manual (inbox): src/app/dashboard/financeiro/conciliacao/inbox/page.tsx — sugestao de
--    match por lancamento, confirmar/recusar — ATENDIDO.
--  * Conciliacao digital CNAB: src/lib/banco/cnab240 (engine.ts, mapear*.ts, retorno-sicredi.ts,
--    sicoob.ts) + processamento de retorno; inbox concilia por score. Os 3 modos (por Regra / por
--    Usuario / Conferencia) ainda nao estao expostos como uma feature unica — PARCIAL.
--  * Conciliacao por OFX (cards): src/app/api/ofx-upload/route.ts + inbox (cards com match_score) —
--    ATENDIDO.
--  * Extrato conciliado: src/app/dashboard/financeiro/extrato/page.tsx — coluna Status (conciliado),
--    saldo_acumulado por linha e 4 cartoes que fecham (saldo inicial + entradas - saidas = final) —
--    ATENDIDO.
--  * Inicializacao de saldos: src/components/ge/ContasBancariasForm.tsx grava saldo_inicial +
--    data_saldo_inicial (default hoje) + soma_no_saldo — ATENDIDO.
--  * Movimentacoes de Caixa e Bancos: src/components/conciliacao/TransferenciaContaModal.tsx +
--    fn_conciliacao_transferir registram transferencia entre contas (sem vinculo CP/CR). FALTA a entrada
--    avulsa de movimento de banco/caixa nao-transferencia, criada do zero fora do OFX — PARCIAL.
--  * CORRECAO DO BASELINE (ffddd274, era "ausente"): existe fn_contador_fechar_periodo que grava
--    erp_fechamento_periodo (status 'fechado' + snapshot do mes). Mas NAO ha abertura/fechamento/
--    reabertura de caixa, e o fechamento NAO bloqueia lancamentos (sem trigger/guarda que rejeite
--    insercao em periodo fechado — fn_contador_fechar_periodo nao tem RAISE e nenhuma outra funcao le
--    erp_fechamento_periodo para barrar). Fundacao existe, enforcement nao — PARCIAL.
--  * Emissao de cheques: nao ha emitir/imprimir cheque (avulso ou de baixa); "cheque" aparece so como
--    forma/tipo em EditarLancamentoModal/ImportMigracaoFinanceiraCard — AUSENTE.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO =====
  ('8c08fc8e-b24b-4766-bb13-c3eaccc9576a', 'atendido',
   'Conciliacao manual: src/app/dashboard/financeiro/conciliacao/inbox/page.tsx concilia movimentos do extrato com lancamentos pela sugestao de match (sugestao_lancamento_tabela/_id/_data/_valor), com confirmar/recusar e disputa para revisao manual. RD-38 provado no codigo vivo (05/12).'),
  ('419460df-2964-4a9d-a90a-4dbd252349a7', 'atendido',
   'Conciliacao por OFX (cards): src/app/api/ofx-upload/route.ts importa o OFX e o inbox concilia por cards com match_score. RD-38 provado no codigo vivo (05/12).'),
  ('923350cb-0a8f-4d3b-9e4b-f6ab31622342', 'atendido',
   'Extrato conciliado: src/app/dashboard/financeiro/extrato/page.tsx tem coluna de Status (conciliado), saldo_acumulado por linha e 4 cartoes que fecham (saldo inicial do periodo + entradas - saidas = saldo final). Consulta saldos das contas. RD-38 provado no codigo vivo (05/12).'),
  ('bd0f249a-72a3-4405-addb-2f976e07c42d', 'atendido',
   'Inicializacao de saldos: src/components/ge/ContasBancariasForm.tsx grava saldo_inicial, data_saldo_inicial (default hoje) e soma_no_saldo da conta corrente, definindo data e saldo inicial. RD-38 provado no codigo vivo (05/12).'),
  -- ===== PARCIAIS =====
  ('367df5b5-1226-4a43-b462-64e33da391c0', 'parcial',
   'Conciliacao digital CNAB: o engine CNAB240 (src/lib/banco/cnab240: engine.ts, mapear.ts, mapear-sicredi.ts, retorno-sicredi.ts, sicoob.ts, segmento-a.ts) processa o retorno e o inbox concilia automaticamente por score. FALTA expor os 3 modos (por Regra / por Usuario / Conferencia) como uma feature unica e explicita. Capacidade existe, cobertura parcial. RD-38 (05/12).'),
  ('a4a47af9-642b-4639-b710-2fc324f5c4fe', 'parcial',
   'Movimentacoes de Caixa e Bancos: src/components/conciliacao/TransferenciaContaModal.tsx + fn_conciliacao_transferir registram transferencia entre contas (sem vinculo CP/CR, zero no DRE, so muda saldo). FALTA a entrada avulsa de movimento de banco/caixa nao-transferencia, criada do zero fora do OFX. RD-38 (05/12).'),
  ('ffddd274-e718-4a2d-9bd5-1a439c2ded3c', 'parcial',
   'Abertura/Fechamento/Reabertura de Caixa + bloqueio de lancamentos ate uma data: CORRECAO do baseline de 23/11 (era ausente). Existe fn_contador_fechar_periodo que grava erp_fechamento_periodo (status fechado + snapshot do mes). POREM nao ha abertura/fechamento/reabertura de caixa, e o fechamento NAO bloqueia lancamentos: fn_contador_fechar_periodo nao tem RAISE e nenhuma outra funcao le erp_fechamento_periodo para rejeitar insercao em periodo fechado (sem trigger/guarda). Fundacao existe (registro de periodo fechado), enforcement do bloqueio ausente. RD-38 (05/12).'),
  -- ===== AUSENTE =====
  ('65f863ba-59b6-47d1-92ca-78fbabf30be7', 'ausente',
   'Emissao de Cheques: nao ha emitir/imprimir cheques (avulsos ou de baixa). "cheque" aparece so como forma/tipo de pagamento em EditarLancamentoModal e ImportMigracaoFinanceiraCard, nao como feature de emissao. Gap real, baixa prioridade. RD-38 (05/12).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
