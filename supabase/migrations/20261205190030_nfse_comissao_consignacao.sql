-- Revenda · NFS-e de COMISSÃO DE INTERMEDIAÇÃO (consignação · LC116 10.05). Caminho próprio keyed pelo veículo
-- (rota /api/fiscal/nfse/emitir · comissaoConsignacaoVeiculoId): tomador = consignante, serviço 10.05 cadastrado
-- da empresa (codigo/ISS/RT/IBS-CBS). A nota é ligada ao veículo por origem_tipo='veic_comissao_consignacao'.
-- Aditivo/idempotente (RD-52). NÃO toca conteúdo/cálculo/XML da nota, NÃO altera dado de cliente, NÃO referencia
-- empresa específica — só amplia a validação de origem_tipo e semeia a ajuda "?" (RD-95).

-- 1) origem_tipo: incluir 'veic_comissao_consignacao'. Sem isto o UPDATE pós-registro (best-effort, só loga) estoura
-- o CHECK e a nota fica com origem NULL — some do bloco da ficha. ARRAY é SUPERCONJUNTO do da migration
-- 20261203120130 (os,obra,pedido,venda,devolucao_compra,avulsa,veic_intermediacao) + só 'veic_comissao_consignacao'.
-- RD-38 (conferido no dado vivo em 03/12): a constraint ainda NÃO está em produção (os únicos origem_tipo em uso
-- são NULL/venda/avulsa/pedido — todos aceitos aqui, nenhuma linha viola o ADD). Quando a 20261203120130 rodar
-- primeiro (filename < este), ela cria a constraint com 7 valores e este re-ADD a reescreve com os mesmos 7 + o novo.
-- DROP IF EXISTS + ADD = reentrante.
ALTER TABLE public.erp_nfse_emitidas DROP CONSTRAINT IF EXISTS erp_nfse_emitidas_origem_tipo_chk;
ALTER TABLE public.erp_nfse_emitidas ADD CONSTRAINT erp_nfse_emitidas_origem_tipo_chk
  CHECK (
    origem_tipo IS NULL
    OR origem_tipo = ANY (ARRAY['os', 'obra', 'pedido', 'venda', 'devolucao_compra', 'avulsa', 'veic_intermediacao', 'veic_comissao_consignacao']::text[])
  );

-- 2) Ajuda "?" (RD-95) do botão novo e do campo "valor da comissão" na ficha do veículo. Aditiva e idempotente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, status)
VALUES
('revenda.veiculo.nfse_comissao_consignacao', '/dashboard/revenda/veiculo', 'Nota de serviço (NFS-e)', 'Emitir NFS-e de comissão (consignação)',
  'Nada a preencher aqui: clique para abrir o emissor da NFS-e de comissão. Antes, confira o nome, o documento e o endereço do consignante na seção Consignação.',
  'Emite a NFS-e da COMISSÃO de intermediação da venda do veículo consignado (serviço LC 116 · 10.05). O tomador é o consignante; o código do serviço, a alíquota de ISS e a tributação da Reforma (IBS/CBS) vêm do serviço cadastrado da empresa — nada é digitado à mão. Consignante pessoa física não tem retenção federal.',
  'Veículo consignado vendido por R$ 60.000 com R$ 55.000 combinados com o consignante: a comissão sugerida é R$ 5.000, e a NFS-e sai com o serviço 10.05 e o consignante como tomador.',
  'Tentar emitir sem o endereço do consignante (com cidade/UF reconhecida): a prefeitura exige o município e o número do tomador. Complete a seção Consignação e emita de novo.',
  'revenda_veiculos', 'publicado'),
('revenda.veiculo.comissao_valor', '/dashboard/revenda/veiculo', 'Nota de serviço (NFS-e)', 'Valor da comissão',
  'O valor da comissão de intermediação que a revenda cobra pela venda do veículo consignado. Vem sugerido como preço de venda menos o valor combinado com o consignante; ajuste se precisar.',
  'É a base da NFS-e de comissão (10.05): o ISS e a tributação da Reforma incidem sobre este valor. Não é o preço do veículo nem o valor repassado ao consignante.',
  'Preço de venda R$ 60.000 e combinado com o consignante R$ 55.000: valor da comissão R$ 5.000.',
  'Informar o preço do veículo em vez da comissão: a nota de serviço sairia com valor muito maior que o devido. Confira o número antes de emitir.',
  'revenda_veiculos', 'publicado')
ON CONFLICT DO NOTHING;
