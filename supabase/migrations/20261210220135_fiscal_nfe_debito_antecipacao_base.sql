-- RD-107 · NT 2025.002 v1.60 (finNFe 6 / tpNFDebito 06 · grupo VD) + NT 2026.008 (grupo NB) · BASE da nota de
-- adiantamento (decisão do CEO 08/12: "os dois, campo primeiro" + "preparar a base agora"). Agente code-desenvolvedor-3
-- (faixa :35). Norma: docs/fiscal/nt/NT_2025.002_v1.60_RTC_NF-e_IBS_CBS_IS.pdf.
--
-- O que muda:
--   1. erp_nfe_emitidas.finalidade passa a aceitar 'debito' (finNFe 6). Nenhuma linha existente muda: o CHECK novo
--      contém todos os valores antigos.
--   2. erp_nfe_emitidas.tipo_nota_debito (tpNFDebito, '01'..'09'), nula, sem default. Só preenchida em nota de débito.
--      É o que a nota de entrega do pedido usa para puxar sozinha as chaves das notas de adiantamento ('06').
--   3. Ajuda (RD-95) do bloco "Nota de adiantamento" no card da NF-e do pedido.
-- A emissão da nota de adiantamento continua DESLIGADA (src/lib/fiscal/rtcNotaDebitoAntecipacao.ts lista o motivo).
-- Sem UPDATE/DELETE em dado de cliente. Idempotente.

ALTER TABLE public.erp_nfe_emitidas DROP CONSTRAINT IF EXISTS erp_nfe_emitidas_finalidade_check;
ALTER TABLE public.erp_nfe_emitidas
  ADD CONSTRAINT erp_nfe_emitidas_finalidade_check
  CHECK (finalidade = ANY (ARRAY['normal'::text, 'complementar'::text, 'ajuste'::text, 'devolucao'::text, 'debito'::text]));

ALTER TABLE public.erp_nfe_emitidas ADD COLUMN IF NOT EXISTS tipo_nota_debito text;
COMMENT ON COLUMN public.erp_nfe_emitidas.tipo_nota_debito IS
  'tpNFDebito (NT 2025.002 v1.60 B25.1): 01..09; 06 = pagamento antecipado. Só em nota de débito (finalidade=debito).';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_nfe_emitidas_tipo_nota_debito_chk'
                 AND conrelid = 'public.erp_nfe_emitidas'::regclass) THEN
    ALTER TABLE public.erp_nfe_emitidas
      ADD CONSTRAINT erp_nfe_emitidas_tipo_nota_debito_chk
      CHECK (tipo_nota_debito IS NULL OR (tipo_nota_debito ~ '^0[1-9]$' AND finalidade = 'debito')) NOT VALID;
    ALTER TABLE public.erp_nfe_emitidas VALIDATE CONSTRAINT erp_nfe_emitidas_tipo_nota_debito_chk;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS erp_nfe_emitidas_pedido_debito_idx
  ON public.erp_nfe_emitidas (pedido_id)
  WHERE finalidade = 'debito' AND tipo_nota_debito = '06' AND status = 'autorizada';

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES (
  'otc.nfe.nota_adiantamento', 'NF-e do pedido', 'Nota de adiantamento',
  'Nada a preencher por enquanto. Quando o cliente paga parte do pedido antes da entrega, a nota de adiantamento (nota de débito tipo 06) registra esse pagamento. O sistema mostra aqui o que ainda falta para emiti-la pelo ERP.',
  'A partir de 14/12/2026 o pagamento antecipado tem nota própria (NT 2025.002 v1.60). Depois de autorizada, a nota de entrega deste pedido passa a citar a chave dela sozinha, sem você digitar.',
  'Pedido de R$ 10.000 com R$ 3.000 pagos antes da entrega: nota de adiantamento de R$ 3.000 e, na entrega, a nota de venda citando a chave dela.',
  'Emitir a nota de adiantamento como venda comum (com ICMS): a SEFAZ recusa (rejeição 1001). Enquanto o botão estiver desligado, emita pelo seu emissor atual e cole a chave no campo de notas de adiantamento.',
  6, '/dashboard/commerce/otc', 'comercio', 'publicado'
)
ON CONFLICT (chave) DO NOTHING;
