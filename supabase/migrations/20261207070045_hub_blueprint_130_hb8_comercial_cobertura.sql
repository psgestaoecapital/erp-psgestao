-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 130 "HB8 · Comercial".
-- Placar estava vazio (0 de 22 essenciais com cobertura). Esta migration SÓ grava a cobertura
-- (aditiva, idempotente), reavaliada pelo CÓDIGO/BANCO VIVOS (RD-38), sem alterar nenhum
-- requisito nem tocar dado de cliente.
--
-- VEREDITO: a frente INCORPORADORA (HB8 Comercial — unidades imobiliárias, espelho de vendas,
-- distratos, comissão de corretor, condições de pagamento em séries Price/SAC) NÃO EXISTE no Hub.
-- 7 dos 22 requisitos já estão marcados no próprio texto como "na frente incorporadora (HB8, sob
-- decisão do CEO)" — ou seja, gated por decisão do CEO. Os 15 restantes dependem das mesmas
-- estruturas inexistentes. Resultado honesto: 0 atendido · 0 parcial · 22 ausente.
--
-- Evidência lida ao vivo (varredura em src/):
--  - Nenhuma rota/tela de incorporadora: `find src/app/dashboard -iname '*incorporad*|*unidade*|
--    *espelho*|*distrato*'` = 0. "incorporadora" só aparece em GE › permutas (leitura de contrato),
--    não na frente comercial. "tabela de preços" só em projetos/viagens e permutas. "distrato",
--    "reserva de unidade", "quadro de unidades", "espelho de vendas/de unidades" = 0 arquivos.
--  - O comercial do Hub hoje é CRM genérico (src/app/dashboard/projetos/oportunidades, Kanban de
--    oportunidades) + orçamento/proposta de serviço — nada de unidade imobiliária, fração ideal,
--    valor indexado, Price/SAC, comissão de corretor por % recebido, ou distrato Lei 13.786/2018.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('27fc0c37-7c7d-4924-b0e2-8690437b8685', 'ausente',
   'Analise de comissoes de corretores (-> GE-B6) nao existe: nenhuma tela/funcao de comissao de corretor imobiliario. O comercial do Hub e CRM de oportunidades (projetos/oportunidades), sem cadastro de corretor nem comissao sobre venda de unidade.'),
  ('38cb5428-a982-4c99-b708-a3b74b145742', 'ausente',
   'Aprovacao de proposta comercial + de credito numa so etapa nao existe para incorporadora. Ha aprovacao generica de peca/proposta (tela 123), mas sem analise de credito nem fluxo de proposta de venda de unidade.'),
  ('a6eb5a76-87ee-4dee-b507-febf7a42d9b1', 'ausente',
   'Assinatura sequencial do contrato (de venda de unidade) nao existe: sem modulo de contrato de venda imobiliaria. "distrato"/"espelho"/"reserva de unidade" = 0 arquivos em src/.'),
  ('ed288fc5-b956-4afb-a29e-b9c5ce4ba950', 'ausente',
   'Cadastro de unidade (tipologia, areas, fracao ideal, valor indexado) nao existe: nenhuma rota *unidade* imobiliaria em src/app/dashboard. Depende da frente incorporadora (HB8, sob decisao do CEO).'),
  ('2814ac62-8eee-4331-a055-206f381ff30f', 'ausente',
   'Comissao liberada por % recebido do contrato e bloqueada por inadimplencia (-> GE-B6) nao existe: sem contrato de venda de unidade nem regra de liberacao de comissao por recebimento.'),
  ('e6d59ccd-dc8f-4157-a907-f6b9f284dad7', 'ausente',
   'Condicoes de pagamento em series (ato, mensais, chaves, financiamento) com Price/SAC nao existem: nenhum calculo Price/SAC nem plano de pagamento de unidade em src/.'),
  ('0ff50c79-d2ea-4a98-8bd7-ba2817f53274', 'ausente',
   'Contrato de venda em PDF com assinatura eletronica (custo so com gatilho RD-42) nao existe. Ha geracao de PDF de PROPOSTA de servico (src/lib/orcamento/propostaPdf.ts), mas nao de contrato de venda de unidade nem integracao de assinatura eletronica.'),
  ('6bc45dc1-01ae-42cd-94a5-8db9d488d948', 'ausente',
   'Distrato com calculo de devolucao e liberacao da unidade nao existe: "distrato" = 0 arquivos em src/. Depende da frente incorporadora (HB8).'),
  ('4e0b37bf-2342-47ff-965f-b19ac4dde67a', 'ausente',
   'Distrato pela Lei 13.786/2018 com deducoes padrao nao existe: sem configuracao de distrato nem tipos de deducao em src/.'),
  ('bd0b03fa-5945-4939-adc0-6f78309ab2f7', 'ausente',
   'Espelho de vendas em cards coloridos por situacao (quadro de unidades) nao existe: "espelho de vendas"/"espelho de unidades"/"quadro de unidades" = 0 arquivos ("espelho" em src/ e espelho de ponto do P&M, nao imobiliario).'),
  ('b4810c6a-8c87-44ab-aeff-8170dbd53bbb', 'ausente',
   'Alteracao de contratos em lote (frente incorporadora, HB8, sob decisao do CEO) nao existe: sem contrato de venda de unidade, nao ha operacao em lote.'),
  ('e8b1a8f9-ee93-4a37-8fe2-b016472c92c1', 'ausente',
   'Alteracoes em lote de unidades (frente incorporadora, HB8, sob decisao do CEO) nao existe: sem cadastro de unidade imobiliaria.'),
  ('02a5973d-afc5-4351-b11d-992ce1cdbcb0', 'ausente',
   'Apoio do pro-vendas (frente incorporadora, HB8, sob decisao do CEO) nao existe: sem modulo de vendas de incorporadora.'),
  ('370ca5bf-0398-4d3f-875d-a881ef70f235', 'ausente',
   'Cadastro de tabela de precos de unidades (frente incorporadora, HB8, sob decisao do CEO) nao existe: "tabela de precos" em src/ so em projetos/viagens e GE/permutas, nunca de unidade imobiliaria.'),
  ('8483e217-eca3-47fc-b948-32a2cd8bdf5b', 'ausente',
   'Copia de unidade (frente incorporadora, HB8, sob decisao do CEO) nao existe: sem cadastro de unidade para copiar.'),
  ('8efcc69a-1b42-456d-8528-29c950aa7750', 'ausente',
   'Tipos de condicao de pagamento (frente incorporadora, HB8, sob decisao do CEO) nao existem: sem series de pagamento de venda de unidade.'),
  ('530025cb-c444-450e-a11f-75b95ecc5d31', 'ausente',
   'Tipos de imoveis e caracteristicas (frente incorporadora, HB8, sob decisao do CEO) nao existem: sem cadastro de tipologia de imovel.'),
  ('1cb612d4-a880-46e0-aef1-0df881df9cf9', 'ausente',
   'Painel de unidades (estoque, vendidas, projecao de receita) nao existe: sem cadastro de unidade nem espelho, nao ha dashboard de unidades.'),
  ('de6306c7-601f-4fcf-b91b-0a040c77875c', 'ausente',
   'Proposta de venda com tabela de precos, plano de pagamento e valor presente (simulacao) nao existe: o fluxo de proposta do Hub e de servico/orcamento, sem unidade, plano de pagamento em series nem valor presente.'),
  ('e5926460-3a87-4353-8029-977901ac58c8', 'ausente',
   'Reserva de unidade com validade automatica nao existe: "reserva de unidade" = 0 arquivos em src/. Depende do cadastro de unidade (inexistente).'),
  ('6e2ae63e-315d-44f4-b136-71bb1c871f39', 'ausente',
   'Resultado por unidade (receitas x despesas de cada unidade) nao existe: sem unidade imobiliaria, nao ha receita/despesa por unidade. O resultado do Hub e por obra/contrato, nao por unidade de venda.'),
  ('6551612b-21f6-4861-8610-3eb96722eaa6', 'ausente',
   'Tabela de vendas para corretores nao existe: sem tabela de precos de unidades nem cadastro de corretor.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
