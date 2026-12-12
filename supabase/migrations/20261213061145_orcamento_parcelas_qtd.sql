-- Chamado #13250 (Tryo Gesso): parcelamento do restante no orçamento único.
-- Pedido: o restante (100% menos a entrada) é dividido em parcelas de 30 em 30 dias.
-- Esta migration é a 2ª fatia (a quantidade de parcelas do restante); a 1ª fatia
-- (percentual de entrada 30/40/50) é entregue pela PR #7628.
-- Aditiva e idempotente: coluna nullable em erp_orcamentos + verba de ajuda RD-95.
-- Não toca dado de cliente. erp_orcamentos já tem RLS por company_id (coluna nova herda).
--
-- AUTO-CONTIDA (revisor AJUSTES #7666 opção b): o front envia entrada_percentual em
-- todo save, mas essa coluna/ajuda só existem na #7628 (fatia 1). Para esta PR
-- (prioridade+ceo-aprovado, passa na frente da fila) não quebrar o save caso publique
-- antes da #7628, recriamos aqui, de forma defensiva e idempotente (IF NOT EXISTS /
-- NOT EXISTS), a coluna/CHECK/ajuda de entrada_percentual — inofensivo junto da #7628.

-- Fatia 1 (defensiva): percentual de entrada 30/40/50 (espelha a #7628, idempotente)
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

-- Fatia 2 (desta PR): quantidade de parcelas do restante
ALTER TABLE public.erp_orcamentos
  ADD COLUMN IF NOT EXISTS parcelas_qtd smallint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'erp_orcamentos_parcelas_qtd_chk'
      AND conrelid = 'public.erp_orcamentos'::regclass
  ) THEN
    ALTER TABLE public.erp_orcamentos
      ADD CONSTRAINT erp_orcamentos_parcelas_qtd_chk
      CHECK (parcelas_qtd IS NULL OR (parcelas_qtd >= 1 AND parcelas_qtd <= 60));
  END IF;
END $$;

COMMENT ON COLUMN public.erp_orcamentos.parcelas_qtd IS
  'Nº de parcelas do restante (100% menos a entrada), vencendo de 30 em 30 dias; NULL = à vista. Chamado #13250.';

-- Ajuda RD-95 do campo novo (idempotente; não depende de unique em chave)
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT
  'orcamentos.campo.parcelas_qtd',
  '/dashboard/orcamentos',
  'Orçamento',
  'Parcelas (restante)',
  'Em quantas parcelas o restante (o que sobra depois da entrada) será pago, de 30 em 30 dias. Deixe vazio para pagamento à vista.',
  'Mostra o valor de cada parcela e o vencimento da primeira, calculados sobre o restante (total menos a entrada).',
  '3 → o restante é dividido em 3 parcelas, a 1ª 30 dias após a emissão, depois a cada 30 dias.',
  'Informar o valor da parcela em reais em vez da quantidade, ou um número maior que 60.',
  'gestao_empresarial',
  0, 1, 'publicado'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'orcamentos.campo.parcelas_qtd'
);
