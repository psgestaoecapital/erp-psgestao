-- #nfe-entrada-veiculo · liga as notas de ENTRADA/DEVOLUÇÃO do veículo à ficha por origem_tipo/origem_id.
--
-- A venda do veículo liga por veic_venda.nfe_id; a entrada (compra PF/PJ/troca) e a devolução ao consignante
-- passam a ligar pelo vínculo genérico erp_nfe_emitidas.origem_tipo/origem_id (origem_id = veículo), igual à NFS-e
-- de intermediação. O CHECK atual só aceitava ('os','obra','pedido','venda','devolucao_compra','avulsa'); sem os
-- valores do veículo, o UPDATE da rota estouraria a constraint (23514) e a nota não apareceria na ficha.
--
-- Fix ADITIVO e IDEMPOTENTE: amplia o conjunto aceito com 'veic_entrada' e 'veic_consignacao_retorno'. Não é
-- mudança fiscal (não toca conteúdo/cálculo/XML) e não altera dado de cliente; linhas e valores antigos seguem
-- válidos. DROP IF EXISTS + ADD = reentrante.

ALTER TABLE public.erp_nfe_emitidas DROP CONSTRAINT IF EXISTS erp_nfe_emitidas_origem_tipo_chk;

ALTER TABLE public.erp_nfe_emitidas ADD CONSTRAINT erp_nfe_emitidas_origem_tipo_chk
  CHECK (
    origem_tipo IS NULL
    OR origem_tipo = ANY (ARRAY['os', 'obra', 'pedido', 'venda', 'devolucao_compra', 'avulsa', 'veic_entrada', 'veic_consignacao_retorno']::text[])
  );
