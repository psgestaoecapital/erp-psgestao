-- Chamado #13250 (Tryo Gesso): percentual de entrada no orçamento único.
-- Pedido: entrada mínima de 30%, em múltiplos de dez até 50% (30/40/50); o restante
-- vira o parcelamento. Esta migration é a 1ª fatia (a % de entrada); o detalhamento das
-- parcelas de 30 em 30 dias vem em fatia seguinte.
-- Aditiva e idempotente: coluna nullable em erp_orcamentos + verba de ajuda RD-95.
-- Não toca dado de cliente. erp_orcamentos já tem RLS por company_id (coluna nova herda).

ALTER TABLE public.erp_orcamentos
  ADD COLUMN IF NOT EXISTS entrada_percentual smallint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'erp_orcamentos_entrada_percentual_chk'
      AND conrelid = 'public.erp_orcamentos'::regclass
  ) THEN
    ALTER TABLE public.erp_orcamentos
      ADD CONSTRAINT erp_orcamentos_entrada_percentual_chk
      CHECK (entrada_percentual IS NULL OR entrada_percentual IN (30, 40, 50));
  END IF;
END $$;

COMMENT ON COLUMN public.erp_orcamentos.entrada_percentual IS
  'Percentual de entrada do orçamento (30/40/50%); NULL = sem entrada. Chamado #13250.';

-- Ajuda RD-95 do campo novo (idempotente; não depende de unique em chave)
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT
  'orcamentos.campo.entrada_percentual',
  '/dashboard/orcamentos',
  'Orçamento',
  'Entrada (%)',
  'Quanto do valor do orçamento o cliente paga de entrada: 30%, 40% ou 50%. Deixe em "Sem entrada" quando não houver.',
  'Registra a parcela inicial; o restante (100% menos a entrada) é o que vai para o parcelamento.',
  '30 → o cliente paga 30% de entrada e os 70% restantes parcelados.',
  'Informar o valor em reais em vez do percentual, ou um número fora de 30/40/50.',
  'gestao_empresarial',
  0, 1, 'publicado'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'orcamentos.campo.entrada_percentual'
);
