-- #bug NFS-e · vínculo de origem 'veic_intermediacao' na ficha do veículo (erp_nfse_emitidas.origem_tipo/origem_id).
--
-- Causa-raiz (RD-38, provada no banco): o CHECK `erp_nfse_emitidas_origem_tipo_chk` aceitava apenas
-- ('os','obra','pedido','venda','devolucao_compra','avulsa') ou NULL. A rota /api/fiscal/nfse/emitir, ao
-- registrar a NFS-e de intermediação, faz um UPDATE para gravar origem_tipo='veic_intermediacao' + origem_id
-- (o veículo). Esse UPDATE estourava a constraint (SQLSTATE 23514) e o erro era engolido (console.error),
-- então a origem ficava NULL e a nota sumia do bloco da ficha (que lista por origem_tipo/origem_id). Em TODA a
-- base, origem_tipo nunca assumia 'veic_intermediacao' por causa desta constraint — não por falta de wiring.
--
-- Fix ADITIVO e IDEMPOTENTE: amplia o conjunto de valores aceitos para incluir 'veic_intermediacao'. Não é
-- mudança fiscal (não toca conteúdo/cálculo/XML da nota) e não altera dado de cliente — só amplia a validação.
-- Linhas existentes continuam válidas (todos os valores antigos seguem aceitos). DROP IF EXISTS + ADD = reentrante.

ALTER TABLE public.erp_nfse_emitidas DROP CONSTRAINT IF EXISTS erp_nfse_emitidas_origem_tipo_chk;

ALTER TABLE public.erp_nfse_emitidas ADD CONSTRAINT erp_nfse_emitidas_origem_tipo_chk
  CHECK (
    origem_tipo IS NULL
    OR origem_tipo = ANY (ARRAY['os', 'obra', 'pedido', 'venda', 'devolucao_compra', 'avulsa', 'veic_intermediacao']::text[])
  );
