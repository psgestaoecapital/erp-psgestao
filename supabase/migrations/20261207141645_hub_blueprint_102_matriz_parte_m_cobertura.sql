-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 102
-- "Ref. mercado > Matriz Parte M (2/2)" — 17 essenciais do tipo "bloco" (areas inteiras de capacidade).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO + BANCO
-- (RD-38, metodo "pelo codigo/banco" autorizado pelo Eng. Chefe), sem alterar nenhum requisito,
-- sem tocar menu/layout, sem tocar financeiro/fiscal (RD-35: fica na GE) e sem tocar dado de cliente.
--
-- Evidencia lida no banco: system_screens (rotas vivas do Hub sob /dashboard/projetos/*).
-- 2 blocos ja tinham cobertura (Cronograma f187b528 e Custos/resultado 58669538 = parcial) e NAO sao
-- reinseridos aqui. Faltavam 14; resultado honesto: 0 atendido - 9 parcial - 5 ausente.
-- "parcial" = o Hub TEM a tela que cobre a area, mas nem toda sub-capacidade do benchmark esta pronta;
-- "ausente" = capacidade fora do escopo do Hub de obras (vai para a GE/EHS, ou e incorporacao imobiliaria)
-- e sem rota propria no Hub.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('77c0b870-d2ba-4d1f-b2f9-90eb1a684c2c', 'ausente',
   'AUSENTE no Hub: retencoes, CNO, EFD-Reinf e RET sao fiscal/contabil, que por RD-35 ficam na Gestao Empresarial (marcado [->GE] no proprio requisito). Nao ha rota fiscal sob /dashboard/projetos/* em system_screens. Coberto pela GE, nao pelo Hub.'),
  ('e7c98713-66f0-4ada-8da7-621538460e26', 'parcial',
   'PARCIAL (Mao de obra): o Hub lanca horas e custo por obra em /dashboard/projetos/obras/[id]/horas e /obras/[id]/custos, com cadastro em /dashboard/projetos/mao-obra (system_screens). Falta: apontamento de producao no celular por QR e RUP medida.'),
  ('e8b4d70b-19c2-439f-ab8d-2bfdffe61531', 'parcial',
   'PARCIAL (Cadastro de obra): assistente unico em /dashboard/projetos/obras/nova ("Nova obra (assistente)" em system_screens). Falta confirmar centro de custo e etapas sugeridos automaticamente ao salvar.'),
  ('003528dd-f05d-43f8-8b16-ccab2fc16a89', 'parcial',
   'PARCIAL (Pos-obra): ha encerramento (/dashboard/projetos/obras/[id]/encerramento) e portal do cliente (/obras/[id]/portal-cliente) com relatorio (/obras/[id]/relatorio). Falta: chamados do cliente com foto, prazos de garantia e vistoria pos-entrega.'),
  ('e74af332-06f7-4578-9eed-8750f57ea54b', 'parcial',
   'PARCIAL (Configuracao e permissoes): /dashboard/projetos/configuracoes existe (system_screens). Papeis por funcao/permissao sao nucleo (fora do Hub). Falta: prevSia e "desfazer" em acoes irreversiveis.'),
  ('3b996352-3438-4e17-9016-9b3efdec0c4e', 'ausente',
   'AUSENTE no Hub: FVS, nao conformidade no app e seguranca (DDS/EPI/PT/ASO) pertencem a PS EHS (vertical separada). Nao ha rota de qualidade/seguranca sob /dashboard/projetos/* em system_screens.'),
  ('027626de-b708-4f6f-a190-c333b43ea4ca', 'parcial',
   'PARCIAL (Documentos e engenharia): ha /dashboard/projetos/engenharia, revisoes de escopo (/obras/[id]/revisoes) e Takeoff de plantas (/dashboard/projetos/takeoff). Falta: GED com revisoes/RFI, visualizador IFC leve e entrega com vistoria/assinatura.'),
  ('a9445b62-8093-48a7-b6a4-f332bd4c025d', 'parcial',
   'PARCIAL (Contratos de empreiteiros e medicoes): ha subempreiteiros (/obras/[id]/subempreiteiros) e medicoes (/obras/[id]/medicoes) em system_screens. Falta: medicao no app com foto/assinatura, reajuste por indice (CUB/INCC/IGP-M) e aditivo calculados automaticamente.'),
  ('a17abf1a-8908-4230-bb70-e185f34ef0d6', 'parcial',
   'PARCIAL (Compras da obra): o Hub registra materiais da obra (/obras/[id]/materiais) e gera a necessidade; a compra em si vai para a GE (#1677, marcado [->GE] no requisito, RD-35). Falta: gatilho automatico do cronograma -> necessidade -> compra na GE.'),
  ('5ace133a-a5b9-4c44-b969-e61aa643a5a6', 'ausente',
   'AUSENTE no Hub: comercial de incorporacao (unidades, espelho, tabela de vendas, contrato com correcao, distrato, repactuacao) e um dominio proprio de incorporacao imobiliaria, fora do Hub de obras/servicos. Sem rota sob /dashboard/projetos/* em system_screens.'),
  ('9a59e82f-80d5-4176-8c18-830ecb10d52b', 'parcial',
   'PARCIAL (Importacoes): ha importacao de orcamento por EAP (/dashboard/projetos/obras/[id]/orcamento/importar) em system_screens. Falta: padrao unico de modelo para baixar, leitura por nome de coluna e prevSia linha a linha generalizados.'),
  ('3b5c7b42-ca08-43bb-ad0a-006731c7d6f4', 'parcial',
   'PARCIAL (Diario de obra): ha RDO em /dashboard/projetos/obras/[id]/rdo ("Diario de Obra (RDO)" em system_screens). Falta confirmar: RDO offline no celular que alimenta o avanco fisico automaticamente.'),
  ('9e548b33-184c-4cae-8b50-6f8778245e91', 'parcial',
   'PARCIAL (Orcamento): ha catalogo de servicos (/dashboard/projetos/catalogo), orcamento por EAP (/obras/[id]/orcamento) e propostas (/dashboard/projetos/propostas) em system_screens. Falta: base SINAPI + composicoes proprias + BOM do estoque da GE com custo real, BDI/encargos calculados e diff entre versoes.'),
  ('b09e2c95-c82b-48ab-8385-c1ab4051081a', 'parcial',
   'PARCIAL (Apropriacao): custos por obra em /obras/[id]/custos e horas em /obras/[id]/horas (system_screens). Falta confirmar: uma apropriacao por lancamento amarrada a obra/etapa/servico de forma unica.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
