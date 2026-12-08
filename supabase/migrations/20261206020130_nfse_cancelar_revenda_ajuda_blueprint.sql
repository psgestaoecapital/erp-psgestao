-- AJUSTE · Cancelamento de NFS-e na própria Revenda (Ficha do veículo), reusando a rota do GE
-- (POST /api/fiscal/nfse/cancelar) para as notas de COMISSÃO (consignação · 10.05) e de INTERMEDIAÇÃO (10.02),
-- sem precisar abrir a Gestão Empresarial. Esta migration é aditiva e idempotente:
--   (1) RD-95: cria a chave de ajuda "?" do campo justificativa do cancelamento;
--   (2) Blueprint vivo: registra o requisito ATENDIDO desta tela, para a auditoria cruzar
--       (blueprint_tela_cobertura). Não altera dado de cliente nem estrutura existente.

-- (1) RD-95 — "?" do campo "Justificativa do cancelamento" (padrão AjudaCampo, lido por fn_ajuda_campo_listar).
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT
  'revenda.veiculo.nfse_cancelar_justificativa',
  '/dashboard/revenda/veiculo',
  'Notas fiscais',
  'Justificativa do cancelamento',
  'Escreva, com no mínimo 15 caracteres, o motivo real do cancelamento desta NFS-e (ex.: venda desfeita, '
    || 'dados do tomador incorretos, nota emitida em duplicidade).',
  'A justificativa vai junto do pedido de cancelamento à prefeitura e fica registrada na nota — é o que '
    || 'explica, para a sua empresa e para o fisco, por que a nota autorizada foi cancelada.',
  'Venda do veículo cancelada pelo comprador; NFS-e de comissão emitida indevidamente.',
  'Texto curto demais (menos de 15 caracteres) é recusado. Só é possível cancelar nota que está AUTORIZADA; '
    || 'nota em processamento, recusada ou já cancelada não aparece com o botão.',
  'revenda_veiculos', 2, 1, 'publicado'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'revenda.veiculo.nfse_cancelar_justificativa'
);

-- (2) Blueprint vivo (Ficha do veículo) — requisito ATENDIDO por esta entrega.
INSERT INTO public.blueprint_tela_requisito
  (id, vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
VALUES
  ('c4d8e2f1-0a3b-4c5d-9e6f-7595ca0ce100',
   'revenda_veiculos', 4, 'Ficha do veículo', '/dashboard/revenda/veiculo/[id]',
   'Cancelar a NFS-e emitida na própria Revenda — comissão (consignação · 10.05) e intermediação (10.02) — '
   || 'com justificativa obrigatória (mín. 15 caracteres), reusando a mesma rota do GE '
   || '(POST /api/fiscal/nfse/cancelar → Focus → fn_nfse_cancelar), guardada pela empresa dona da nota; '
   || 'só notas AUTORIZADAS; ao cancelar, o status passa a "cancelada" na ficha, sem abrir a Gestão Empresarial.',
   'regra', 'essencial', 'atendido')
ON CONFLICT (id) DO NOTHING;
