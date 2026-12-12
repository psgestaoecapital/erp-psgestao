-- GE · NÚCLEO FINANCEIRO · Comissão recorrente — corrige "numeric field overflow" na geração da comissão
-- (P0 da caixa, msg 0f28ff8e "pg_cron ~15%", item "À PARTE (só DEMO)"). Code: code-desenvolvedor-3
--
-- ACHADO (RD-38, prova no dado de produção, 10/12):
--   * A caixa atribuiu o overflow a recalcular_abc/recalcular_fluxo. CONFERIDO nos logs do Postgres
--     (24 h): 0 ocorrências de recalcular_abc/fluxo/psgc_abc/psgc_fluxo; TODAS as 63 ocorrências de
--     "numeric field overflow" são "comissao_recorrente: recebivel <uuid> — numeric field overflow"
--     (fn_trg_comissao_recorrente_receber → fn_comissao_recorrente__sincronizar).
--   * A DEMO GE (b0700000-0000-4000-a000-000000000004) tem recebíveis com valor_pago exatamente
--     1.000.000.000.000,00 (R$ 1 trilhão — dado sintético de E2E).
--   * fn_comissao_recorrente__sincronizar grava, no lançamento da comissão, valor_pago_acumulado = base
--     paga do recebível. As colunas de valor de erp_comissao_recorrente_lancamento são numeric(14,2)
--     (teto 999.999.999.999,99 ≈ 10^12 − 0,01), mas o recebível de origem (erp_receber.valor) e o
--     título gerado (erp_pagar.valor) são numeric(15,2). Prova determinística:
--       SELECT ('1000000000000.00'::numeric <= 999999999999.99)   -> false  (não cabe em 14,2)
--       SELECT ('1000000000000.00'::numeric <= 9999999999999.99)  -> true   (cabe em 15,2)
--     Ou seja: qualquer recebimento cujo valor pago chegue a 10^12 estoura o INSERT do lançamento,
--     a baixa do cliente não cai (o trigger engole o erro), mas a comissão nunca é gerada e fica um
--     evento 'erro' + WARNING a cada toque do recebível.
--
-- CORREÇÃO (mínima e corretiva): alinhar a largura das colunas de VALOR do lançamento da comissão
-- com a fonte (erp_receber.valor / erp_pagar.valor = numeric(15,2)). É um ALARGAMENTO de numeric(14,2)
-- para numeric(15,2): não há perda de dado, não há truncamento, nenhum valor existente muda.
-- A coluna percentual_aplicado permanece numeric(5,2) de propósito (um percentual > 999,99% é entrada
-- inválida, não um problema de largura — fica fora deste conserto).
--
-- NÃO ALTERA dado de cliente; não mexe em RLS, policy, grant, função ou menu. Tabela praticamente
-- vazia em produção (~0 linhas, 136 kB) → o rewrite do ALTER TYPE é instantâneo e sem risco de lock.
-- Idempotente: só altera a coluna se ela ainda estiver em precisão 14.
--
-- SENSÍVEL (financeiro/núcleo + DDL estrutural em objeto existente): etiqueta revisao-eng-chefe,
-- aguarda MERGE AUTORIZADO; publica SOZINHA (crítica estrutural).

DO $$
DECLARE
  v_col text;
BEGIN
  FOREACH v_col IN ARRAY ARRAY['valor_base','valor_pago_acumulado','valor_comissao','valor_fixo_aplicado']
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name   = 'erp_comissao_recorrente_lancamento'
         AND column_name  = v_col
         AND numeric_precision = 14
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.erp_comissao_recorrente_lancamento ALTER COLUMN %I TYPE numeric(15,2)',
        v_col
      );
    END IF;
  END LOOP;
END $$;

COMMENT ON COLUMN public.erp_comissao_recorrente_lancamento.valor_pago_acumulado IS
  'Base paga acumulada do recebível que originou a comissão. numeric(15,2) para acompanhar erp_receber.valor / erp_pagar.valor (antes era 14,2 e estourava quando o pago chegava a 10^12).';
