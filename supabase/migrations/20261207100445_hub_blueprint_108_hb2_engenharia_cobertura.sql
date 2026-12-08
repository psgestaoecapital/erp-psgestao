-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 108 "HB2 · Engenharia".
-- Placar estava vazio (0 de 8 essenciais com cobertura). Esta migration SÓ grava a cobertura
-- (aditiva, idempotente), reavaliada pelo CÓDIGO/BANCO VIVOS (RD-38), sem alterar nenhum
-- requisito nem tocar dado de cliente. Resultado honesto: 1 atendido · 5 parcial · 2 ausente.
--
-- Evidência lida ao vivo:
--  - BDI: src/components/projetos/BdiPreview.tsx implementa a fórmula AEC TCU/SINAPI
--    BDI=((1+AC+SG+RI+GA)*(1+DF)*(1+LU))/(1-IM)-1 com os 7 componentes (incl. impostos),
--    impacto por serviço e status de margem; BdiSlider + config em projetos/configuracoes.
--  - Orçamento por EAP: src/app/dashboard/projetos/obras/[id]/orcamento/page.tsx (material × MO ×
--    total por nó, modo EAP/Local) e .../relatorios/page.tsx com 3 formatos (Sintético, Analítico,
--    Planilha cega) sobre fn_projetos_orcamento_eap_arvore / fn_projetos_orcamento_item_eap_listar.
--  - fn_projetos_orcamento_copiar (RPC) existe no banco.
--  - Catálogo de insumos global: src/app/dashboard/projetos/insumos/page.tsx (preço/detalhe).
--  - Status do orçamento (erp_orcamentos.status: rascunho/enviado/aprovado/convertido/cancelado)
--    exibido só-leitura no Hub; a mudança de estado segue no fluxo do Comércio.
--  - NÃO existe reajuste em massa de insumos de OBRA ("em massa" só em fiscal/cadastros); nenhuma
--    tela "a preços adotados" com rateio automático; nenhum versionamento com diff entre versões.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('6c7d4ae3-6cac-4861-9743-a143216c0050', 'atendido',
   'BDI calculado pela composicao TCU/SINAPI (AEC) com encargos/impostos: src/components/projetos/BdiPreview.tsx (calcularBdiAec, 7 componentes AC/SG/RI/GA/DF/LU/IM) + BdiSlider + config em /dashboard/projetos/configuracoes. Recalcula o total e mostra o impacto por servico (custo -> preco de venda) e o status das margens.'),
  ('3d7cac2f-26a9-4483-bf06-4b719a068dfb', 'parcial',
   'Emissao sintetica E analitica existem: /dashboard/projetos/obras/[id]/orcamento/relatorios (Sintetico = arvore EAP material x MO x total por etapa; Analitico = itens com custo unitario e subtotal; + Planilha cega para cotar). FALTA aplicar BDI/encargos NA EMISSAO (os relatorios mostram CUSTO; o BDI e aplicado a parte no BdiPreview, nao sai no sintetico/analitico).'),
  ('0ef1b3a8-a372-4e2f-ab42-9f0501d6d989', 'parcial',
   'Copiar orcamento: a RPC fn_projetos_orcamento_copiar existe no banco. FALTA o botao/UI "copiar orcamento de outra obra" na tela e a opcao "de modelo" (nenhuma string "copiar orcamento"/"Copia de Orcamento" em src/).'),
  ('96ab29c6-389a-433b-a0c8-1d817e202056', 'parcial',
   'Insumos existem no catalogo global do Hub (/dashboard/projetos/insumos, com preco e detalhe) e entram no orcamento por EAP como material. FALTA o contexto DA OBRA: override de preco/marca/detalhe do insumo por obra (hoje o preco e do catalogo da empresa, nao da obra).'),
  ('3e5e9fb0-7630-4f87-8bab-368d07e1d83e', 'parcial',
   'Orcamento de venda a partir do custo com margem alvo: BdiPreview aplica margem alvo/minima (margemAlvoPct/margemMinimaPct) sobre o custo e gera o preco de venda por servico com status. FALTA a tela dedicada "a precos adotados" e o rateio automatico do alvo por servico/etapa.'),
  ('a52d5924-375d-4ba5-b82c-7164a1f51802', 'ausente',
   'Reajuste de precos dos insumos da obra EM MASSA nao existe: nenhuma funcao/tela de reajuste em massa de insumos de obra em projetos ("em massa" so em fiscal/cadastros). A edicao de insumo e item a item no catalogo.'),
  ('0cd967e9-80a8-4b22-933f-31fe2ad7a0c5', 'ausente',
   'Reajuste em massa de insumos por % ou indice, com opcao de levar as obras, nao existe: sem aplicacao por indice nem propagacao do reajuste do catalogo para os orcamentos das obras.'),
  ('2f25f813-ea68-4dab-9daa-80adb2fb830c', 'parcial',
   'Fluxo de estado do orcamento existe (erp_orcamentos.status: rascunho/enviado/aprovado/convertido/cancelado), exibido so-leitura no Hub (obra/orcamento); a mudanca de estado segue no fluxo do Comercio. FALTA o VERSIONAMENTO do orcamento (varias versoes) com a DIFERENCA visivel entre versoes — hoje ha um unico orcamento por obra com um status.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
