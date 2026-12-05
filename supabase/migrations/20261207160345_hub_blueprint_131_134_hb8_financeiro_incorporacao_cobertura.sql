-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — telas 131, 132, 133 e 134
-- "Ref. mercado > HB8 > Contabilidade/Fiscal e Financeiro (incorporacao imobiliaria financiada)".
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO VIVO + BANCO
-- (RD-38, metodo "pelo codigo/banco" autorizado pelo Eng. Chefe). Nao altera requisito, menu/layout,
-- financeiro/fiscal (RD-35: fica na GE) nem dado de cliente — apenas DOCUMENTA a cobertura.
--
-- Avaliacao honesta: os 9 essenciais destas 4 telas sao TODOS financeiro de INCORPORACAO imobiliaria
-- financiada (POC/custo orcado x incorrido, cessao de direitos, reajuste/repactuacao de contrato de VENDA,
-- entrega de chaves por quitacao, cronograma de 4 curvas de obra financiada, gestao de credito). O proprio
-- requisito marca [->GE-B8]. Isso e dominio da Gestao Empresarial (financeiro, RD-35) e de incorporacao
-- imobiliaria, FORA do escopo do Hub de obras/servicos. Nao ha rota sob /dashboard/projetos/* em
-- system_screens que entregue essas capacidades.
-- Resultado honesto: 0 atendido - 0 parcial - 9 ausente (no Hub; cobertos, se adotados, pela GE-B8).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('9c3c5bdb-6c8a-4f2f-8215-f1759580df6c', 'ausente',
   'AUSENTE no Hub (tela 131): configuracao do custo orcado x incorrido (COI) para receita por POC e [->GE-B8] — receita por avanco de custo e contabilidade/financeiro da incorporacao, dominio da GE (RD-35). Sem rota no Hub.'),
  ('e7be81a3-9a58-44fe-b930-2dda5833fcff', 'ausente',
   'AUSENTE no Hub (tela 131): geracao do POC (receita da incorporacao pelo avanco do custo) e [->GE-B8] — apropriacao de receita por POC e da GE/contabilidade (RD-35). Sem rota no Hub.'),
  ('da805ae1-d870-49ca-bd49-021862e5b7ff', 'ausente',
   'AUSENTE no Hub (tela 132): cessao de direitos do contrato de VENDA e comercial de incorporacao imobiliaria, fora do Hub de obras/servicos. Sem rota no Hub.'),
  ('b8742b0c-6c8a-4b06-bb7d-ad348d537f2f', 'ausente',
   'AUSENTE no Hub (tela 132): reajuste anual / repactuacao de contratos de VENDA e financeiro de incorporacao (GE, RD-35). O Hub trata contrato de obra/empreiteiro, nao contrato de venda de unidade. Sem rota no Hub.'),
  ('3d77cbd4-1404-4743-b50b-095173fe55a1', 'ausente',
   'AUSENTE no Hub (tela 133): entrega de chaves condicionada a quitacao e financeiro/comercial de incorporacao (GE, RD-35). Sem rota no Hub.'),
  ('519bfa44-c320-4d77-bb19-85f4fffc57bf', 'ausente',
   'AUSENTE no Hub (tela 133): reajuste programado de contrato de VENDA e financeiro de incorporacao (GE, RD-35). Sem rota no Hub.'),
  ('c8ba53bf-f9be-445b-a327-8d832c4a0c9a', 'ausente',
   'AUSENTE no Hub (tela 133): repactuacao anual automatica do contrato de VENDA (correcao de aniversario) e financeiro de incorporacao (GE, RD-35). Sem rota no Hub.'),
  ('40036199-ff97-43c4-926f-6160749fec13', 'ausente',
   'AUSENTE no Hub (tela 134): cronograma fisico-financeiro de 4 curvas para obra financiada (credito associativo) e incorporacao financiada (GE-B8/financeiro, RD-35). O Hub tem cronograma de obra, mas nao a curva de financiamento/credito. Sem rota no Hub para isso.'),
  ('59be577f-f4a6-4800-8cd4-6e9e25d321e8', 'ausente',
   'AUSENTE no Hub (tela 134): painel de juros de obra / dashboard de gestao de credito para incorporacao financiada (GE-B8/financeiro, RD-35). Sem rota no Hub.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
