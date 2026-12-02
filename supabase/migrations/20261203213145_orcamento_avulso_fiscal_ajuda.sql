-- Orçamento · item avulso — FISCAL + "Salvar no catálogo" (P0 · CEO 01/12). ADITIVA: só a ajuda "?" (RD-95) dos avisos
-- novos. Na emissão de NFS-e/NF-e de pedido com item avulso, a tela PEDE o código LC116 (serviço) ou NCM/CFOP (produto)
-- daquele item; o atalho "Salvar no catálogo" no orçamento é o caminho para cadastrá-lo. Nenhuma mudança de estrutura.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('fiscal.nfse.emitir.servico_avulso','/dashboard/fiscal/nfse/emitir','Serviço','Serviço avulso sem código',
  'Este serviço veio de um item AVULSO do orçamento (digitado à mão, sem cadastro). A NFS-e precisa do código de tributação municipal / LC 116 — informe-o no campo do código, ou cadastre o serviço pelo botão "Salvar no catálogo" no orçamento.',
  'A prefeitura exige o código do serviço (LC 116) para autorizar a NFS-e. Sem ele a nota não é emitida; o orçamento e o pedido continuam normais.',
  'LC 116: 7.02 · código municipal: 070200.',
  'Tentar emitir sem o código: a NFS-e fica travada até informar o código do serviço.','gestao_empresarial',10,'publicado'),
 ('otc.nfe.produto_avulso','/dashboard/commerce/otc','NF-e','Produto avulso sem NCM',
  'Há um item AVULSO (digitado à mão, sem cadastro) neste pedido. A NF-e de produto precisa do NCM (e do CFOP) do item — cadastre-o pelo botão "Salvar no catálogo" no orçamento, informando o NCM e o CFOP, e emita depois.',
  'O NCM é obrigatório na NF-e: a SEFAZ rejeita a nota sem ele. O orçamento e o pedido não são bloqueados — só a emissão da nota espera o NCM.',
  'NCM 2523.29.10 (cimento) · CFOP 5102.',
  'Emitir com item avulso sem NCM: a SEFAZ rejeita. Cadastre o produto antes.','gestao_empresarial',11,'publicado'),
 ('orcamentos.item.salvar_catalogo','/dashboard/orcamentos','Itens','Salvar no catálogo',
  'Transforma este item avulso em um cadastro de produto ou serviço: abre a ficha já preenchida (descrição, unidade, preço) para você completar (NCM/CFOP no produto; LC 116/alíquota no serviço) e salvar. Nunca cadastra sozinho.',
  'Depois de salvo, a linha deixa de ser avulsa e passa a apontar para o cadastro — aí a nota fiscal já encontra o código/NCM e as próximas vezes é só buscar.',
  'Avulso "Remoção de entulho" → salvar como serviço com LC 116 7.02.',
  'Esquecer de completar o NCM/código na ficha: o item fica cadastrado mas a nota ainda vai pedir o código.','projetos',35,'publicado')
ON CONFLICT (chave) DO NOTHING;
