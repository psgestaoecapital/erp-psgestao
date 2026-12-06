-- Reauditoria do Blueprint da Gestao Empresarial (gestao_empresarial) — tela 340
-- "GE-B7 · Suprimentos - Compras".
-- Placar sem cobertura para 14 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito,
-- sem abrir tela e sem tocar em dado de cliente. RD-100: descricao por termos genericos, sem nome de
-- sistema de terceiro.
--
-- O baseline dos 14 requisitos vinha de um comparativo de mercado (planilha), NAO de auditoria de codigo,
-- marcando tudo como "ausente". A verificacao ao vivo (05/12/2026) mostra um modulo de compras/suprimentos
-- consolidado em COTACAO (src/app/dashboard/cotacoes), SOLICITACAO com alcada
-- (src/app/dashboard/compras/solicitacoes + compras/alcada) e RECEPCAO de documentos
-- (src/app/dashboard/compras/documentos-recebidos). Mais fraco em pedido de compra como tela propria,
-- CT-e, distribuicao a comprador e nota de remessa->fatura. Resultado: 4 atendido, 7 parcial, 3 ausente.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO =====
  ('7301f033-f380-4720-84aa-4882f0661566', 'atendido',
   'Mapa de Comparacao: src/app/dashboard/cotacoes/page.tsx monta a tabela comparativa por fornecedor (preco, frete, desconto, total), marca o vencedor e o melhor preco, e aprovarVencedor chama rpc(converter_cotacao_compra) gerando a Pedido de Compra (compra_gerada_id). RD-38 provado no codigo vivo (05/12).'),
  ('724e053b-ece7-41ba-98f0-89ff0a7a2013', 'atendido',
   'Autorizacao de Solicitacoes de Compra: src/app/dashboard/compras/solicitacoes/page.tsx usa fn_compras_solicitacao_* (guarda de empresa, quem pede nao aprova); a solicitacao fica em aguardando_aprovacao ate o aprovador da empresa aprovar ou recusar conforme a alcada configurada (compras.alcada). RD-38 (05/12).'),
  ('ff5c625e-7c1b-4dc7-913d-13bf2f3f7865', 'atendido',
   'Cadastro de Nota Fiscal de Compra: src/app/dashboard/compras/documentos-recebidos/page.tsx recebe a NF-e de entrada por chave/XML (distribuicao DF-e e upload) e "Lancar em Contas a Pagar" (fn_nfe_recebida_lancar) gera a(s) conta(s) a pagar, da entrada no estoque e popula itens + duplicatas. RD-38 (05/12).'),
  ('67f0a960-9103-49be-a6f9-1e5a04dedb8a', 'atendido',
   'Consulta de Cotacoes: src/app/dashboard/cotacoes/page.tsx tem busca por numero/descricao e filtro por status (todos/por situacao), listando as cotacoes com acesso a edicao, comparativo e aprovacao do vencedor. RD-38 (05/12).'),
  -- ===== PARCIAIS =====
  ('fe17d46e-5a56-4feb-a013-2cde9709c070', 'parcial',
   'Cadastro de Cotacao de Precos: src/app/dashboard/cotacoes/page.tsx cadastra cotacao com fornecedores e itens (rpc next_cotacao_numero) de forma completa. FALTA a geracao da cotacao a partir das solicitacoes da obra/Hub (vinculo solicitacao->cotacao nao comprovado no codigo). RD-38 (05/12).'),
  ('5886080a-7a0c-4ec4-b1f1-157cd694fca2', 'parcial',
   'Negociacoes da Cotacao: a cotacao permite editar frete/desconto/total por fornecedor e aprovar o vencedor (cotacoes/page.tsx). FALTA a rodada de negociacao formal por fornecedor com alcada (historico de propostas/contrapropostas e aprovacao por alcada de negociacao). RD-38 (05/12).'),
  ('d194611f-f27f-4ccc-8445-c70b6191c9f7', 'parcial',
   'Painel de Compras: ha o painel em src/app/dashboard/commerce/compras (compras/page.tsx redireciona 308) e as telas de apoio a-chegar, pendencias, solicitacoes e documentos-recebidos. FALTA a jornada de compra consolidada POR INSUMO com visao por obra integrada ao Hub. RD-38 (05/12).'),
  ('95dffbcc-7b22-4eb1-ac32-0690894f11f4', 'parcial',
   'Autorizacao de Pedidos (tela responsiva): a solicitacao de compra ja e aprovada em tela responsiva (classes w-full/text-base; aprovar/recusar). FALTA a tela dedicada de aprovacao de PEDIDOS otimizada para celular/tablet/desktop. RD-38 (05/12).'),
  ('dabdbeb5-a97c-42b3-a85d-a0a40b95590e', 'parcial',
   'Autorizacao de Pedidos de Compra: src/app/dashboard/compras/alcada/page.tsx configura aprovador principal/substituto, minimo de orcamentos por solicitacao e categorias/produtos liberados para compra urgente (fn_compras_alcada_*). FALTA a trava especifica de pedido por LIMITE de valor, quantidade acima do orcado e preco acima do autorizado. RD-38 (05/12).'),
  ('7d77dd03-d3bd-40e0-8a7e-853b6527fe14', 'parcial',
   'Cadastro de Pedido de Compra: a Pedido de Compra e formalizada a partir da cotacao vencedora (converter_cotacao_compra -> compra_gerada_id). FALTA a tela propria de cadastro/edicao do pedido de compra com itens, condicoes de pagamento, frete e entrega (a tela de pedidos/page.tsx atual e de Pedidos de VENDA). RD-38 (05/12).'),
  ('86f183be-aa05-4f16-9201-c231ea6f7874', 'parcial',
   'Devolucao de Nota Fiscal de Compra: em documentos-recebidos/page.tsx a acao "Devolver ao fornecedor" abre a NF-e de devolucao pre-preenchida pela nota recebida (chave/fornecedor/itens) em /dashboard/fiscal/nfe/devolucao. FALTA o reflexo completo e automatico em estoque, pedido e financeiro da devolucao de compra. RD-38 (05/12).'),
  -- ===== AUSENTE =====
  ('2acfb670-6048-4b94-986b-ff027e5f6a3d', 'ausente',
   'Conhecimento de Frete (CT-e): nao ha recepcao/registro de CT-e para gerar o titulo a pagar do transporte e vincula-lo a nota dos materiais. O fluxo de documentos recebidos trata NF-e; CT-e nao tem tela de recepcao nem geracao de titulo de frete. RD-38 (05/12).'),
  ('71f146ec-c2a5-461a-8220-1eb6f5216fd2', 'ausente',
   'Distribuicao de Solicitacoes: nao ha atribuicao de insumos de solicitacoes a compradores responsaveis pela cotacao. A "distribuicao" existente em documentos-recebidos e a distribuicao DF-e de NF-e (coisa distinta). RD-38 (05/12).'),
  ('43e49ef2-452a-46a4-bc80-ad4f1ff456e5', 'ausente',
   'Nota de Simples Remessa e Fatura: no fluxo de compra nao ha registro de entregas parciais por nota de remessa com posterior agrupamento em fatura. A remessa existe no modulo fiscal como EMISSAO, nao como recepcao/controle de entregas parciais da compra. RD-38 (05/12).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
