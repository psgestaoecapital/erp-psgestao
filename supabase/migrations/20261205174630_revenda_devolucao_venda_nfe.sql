-- Revenda · DEVOLUÇÃO DE VENDA · emitir a NF-e de devolução (entrada) quando o cliente devolve o veículo. Reutiliza
-- o montador de ENTRADA e o fluxo da prévia (sem caminho novo). A nota de entrada referencia a NF-e da venda
-- (NFref/refNFe) e tem o cliente da venda como contraparte. Aditivo/idempotente (RD-52). NÃO altera RLS de tabela
-- existente, NÃO muda payload/retorno da SEFAZ. O perfil devolucao_venda (CFOP 1202/2202, CST 041, cBenef SC999999,
-- IBS/CBS 000/000001) já está aprovado em veic_perfil_fiscal_operacao.

-- 1) Vínculo da nota de devolução à própria venda — trava a reemissão (o botão some quando preenchido) e dá rastro.
ALTER TABLE public.veic_venda
  ADD COLUMN IF NOT EXISTS devolucao_nfe_id uuid REFERENCES public.erp_nfe_emitidas(id);
COMMENT ON COLUMN public.veic_venda.devolucao_nfe_id IS 'NF-e de devolução de venda (entrada) emitida quando o cliente devolve o veículo; referencia a NF-e da venda. NULL = ainda não emitida.';

-- 2) origem_tipo da nota: incluir 'veic_devolucao' (a rota grava esse vínculo para a ficha do veículo listar a nota
-- de devolução). Sem isto o CHECK erp_nfe_emitidas_origem_tipo_chk recusa o UPDATE (best-effort, só loga) e a nota
-- autoriza mas não aparece na ficha. Preserva TODOS os valores atuais (def viva conferida, RD-38).
ALTER TABLE public.erp_nfe_emitidas DROP CONSTRAINT IF EXISTS erp_nfe_emitidas_origem_tipo_chk;
ALTER TABLE public.erp_nfe_emitidas ADD CONSTRAINT erp_nfe_emitidas_origem_tipo_chk
  CHECK (origem_tipo IS NULL OR origem_tipo = ANY (ARRAY[
    'os','obra','pedido','venda','devolucao_compra','avulsa',
    'veic_entrada','veic_consignacao_retorno','veic_consignacao_entrada','veic_devolucao'
  ]));

-- 3) Ajuda "?" do botão novo "Emitir NF-e de devolução" (RD-95). Aditiva e idempotente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, status)
VALUES ('revenda.vendas.emitir_devolucao', '/dashboard/revenda/vendas', 'Venda e entrega', 'Emitir NF-e de devolução',
  'Nada a preencher: clique para emitir a nota de devolução desta venda. O botão aparece só quando o veículo volta (situação "devolvida") e a NF-e da venda já foi autorizada.',
  'Emite a NF-e de ENTRADA de devolução pelo mesmo emissor das demais notas do veículo: a revenda recebe o veículo de volta. Usa CFOP, CST, benefício fiscal e IBS/CBS do perfil fiscal aprovado (operação de devolução de venda), referencia a NF-e da venda e tem o cliente da venda como contraparte. Não cria título nem mexe no estoque.',
  'Cliente devolve o veículo de uma venda de R$ 100.000: a nota de entrada sai com CFOP 1202, referenciando a NF-e da venda, e o veículo volta ao estoque da revenda.',
  'Tentar emitir antes de registrar a devolução, ou quando a NF-e da venda ainda não está autorizada: a emissão é bloqueada. Registre a devolução e confira a nota da venda antes de clicar. Já emitida uma vez, o botão não reaparece.',
  'revenda_veiculos', 'publicado')
ON CONFLICT DO NOTHING;
