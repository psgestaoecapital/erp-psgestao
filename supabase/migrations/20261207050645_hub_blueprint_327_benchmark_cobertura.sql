-- Reauditoria do Blueprint do Hub de Projetos — tela 327
-- "Hub V29 · Benchmark consolidado — o que precisa entrar" (14 requisitos essenciais, 0 cobertos).
-- Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo
-- BANCO/CODIGO VIVO (RD-38), sem alterar requisito, sem tocar status_baseline e sem tocar em dado de
-- cliente (RD-100). Referencia os requisitos apenas pelo id.
--
-- Leitura ao vivo (12/2026), por tabela/rota/funcao:
--  Mao de obra: projetos_mao_obra (encargos_pct), erp_funcao_mao_obra, erp_mao_obra_custo; ponto em
--   projetos_obra_mao_obra_apontamento. NAO ha colunas CBO/vinculo/regime nem importador completo.
--  Cronograma: projetos_obra_tarefa (inicio_base/fim_base = linha de base) +
--   projetos_obra_tarefa_dependencia. Sem caminho critico (folga) nem curva S.
--  Estoque: obra_reserva_material + projetos_obra_requisicao. Sem almoxarifado por obra, sem
--   transferencia entre obras, sem estoque minimo.
--  Medicao: projetos_obra_medicao/_etapa/_item + obra_subempreiteiro_medicao.
--  Resultado: v_obra_resultado + v_obra_resultado_alocado (apropriacao alocada).
--  Cotacao/mapa: erp_cotacoes/_itens/_propostas + erp_mapa_desenvolvimento (GE, nao ligado ao Hub).
--  Orcamento: projetos_servicos_bom + v_projetos_bom_completo (composicao) + projetos_modulo_config
--   (BDI) + projetos_eap_padrao. Sem bases oficiais externas de custo.
--  Curva ABC: so fn_curva_abc_estoque/fn_psgc_abc_consolidado (estoque/outro modulo), nao da obra.
--  FVS: ehs_inspecao_modelo/_item (EHS), nao ha FVS do Hub ligada a medicao.
--  Contrato: obra_subempreiteiro_contrato/_item + erp_obra_retencao_garantia + hub_permuta_aditivo.
--  Apontamento: projetos_obra_mao_obra_apontamento + projetos_obra_tarefa_avanco + projetos_obra_rdo
--   existem SEPARADOS (nao ha apontamento unico alimentando os tres).
--
-- Resultado: 0 atendido, 11 parcial, 3 ausente.
-- Placar: atendido = capacidade claramente implementada; parcial = existe mas incompleta; ausente = nao ha.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAL (11) =====
  ('37de7d98-dd93-4a7d-9ec4-4b07e35880f9', 'parcial',
   'Importador de mao de obra (encargos da empresa + funcionarios com CBO/vinculo/regime) e ponto da obra: existem projetos_mao_obra (com encargos_pct), erp_funcao_mao_obra, erp_mao_obra_custo e o ponto da obra em projetos_obra_mao_obra_apontamento (data, funcao_id, horas, custo_hora, valor). FALTA: nao ha colunas CBO/vinculo/regime no cadastro de mao de obra nem um importador que traga encargos da empresa e funcionarios de uma vez.'),
  ('d3d22a05-5969-4deb-bd22-f872603cf999', 'parcial',
   'Gantt real (dependencias, caminho critico, linhas de base, curva S): projetos_obra_tarefa tem inicio_base/fim_base (linha de base) e ha projetos_obra_tarefa_dependencia (dependencias). FALTA: nao ha calculo de caminho critico (sem folga/flag critico na tarefa) nem curva S.'),
  ('2bd209d0-a64b-4ad4-b9a1-b3880a870dbd', 'parcial',
   'Estoque de obra (almoxarifados, transferencia entre obras, estoque minimo, apropriacao na baixa): existem obra_reserva_material e projetos_obra_requisicao (reserva/requisicao de material). FALTA: nao ha tabela de almoxarifado por obra, transferencia de material entre obras nem controle de estoque minimo.'),
  ('33d08f90-17ee-45fa-8f7f-83c78dc06619', 'parcial',
   'Medicao dentro do contrato por periodo (quantidade, valor, %, acumulado, saldo, complementar, estorno): existem projetos_obra_medicao, projetos_obra_medicao_etapa e projetos_obra_medicao_item, alem de obra_subempreiteiro_medicao. FALTA: o acumulado/saldo por contrato e os lancamentos complementar/estorno ainda nao estao comprovadamente completos na medicao.'),
  ('1dbe0ae9-1d28-4dff-b84e-19404fc5d2e6', 'parcial',
   'Portal do cliente enriquecido (boletos, pastas, diario com fotos, mensagens, previsto x realizado, aprovacao de compra pelo cliente): o portal esta no ar (/dashboard/projetos/obras/[id]/portal-cliente, /portal/obras) com acesso por obra (erp_obra_cliente_acesso), diario (projetos_obra_rdo) e arquivos/fotos (erp_obra_arquivos). FALTA: boletos, mensagens e aprovacao de compra pelo cliente ainda nao estao evidenciados no portal.'),
  ('a58dfd37-0fff-4c8b-8394-322523a7349e', 'parcial',
   'RDO (um por dia por obra; clima, mao de obra, equipamentos, atividades, ocorrencias, checklist, material, fotos, anexos; assinatura por link; aprovacao em quadro): existe projetos_obra_rdo (RDO por obra/dia). FALTA: assinatura por link e aprovacao em quadro ainda nao comprovadas; cobertura completa dos blocos (equipamentos/clima/checklist) a confirmar.'),
  ('58c7bb63-599c-4cd0-9072-b6de756a63be', 'parcial',
   'Resultado da obra (apropriacao por tarefa e insumo, alerta acima de 100%, lucro previsto x realizado, indices de desempenho de prazo e custo): existem v_obra_resultado e v_obra_resultado_alocado (apropriacao alocada e resultado por obra). FALTA: alerta acima de 100%, e os indices de desempenho de prazo (IDP) e de custo (IDC) ainda nao existem.'),
  ('06ce2e43-f21b-4304-9ed1-17f8ab1986db', 'parcial',
   'Compras de obra (solicitacao -> cotacao -> mapa de cotacao -> alcada inclusive do cliente -> ordem -> recebimento parcial): a solicitacao por obra existe (projetos_obra_requisicao) e cotacao/mapa existem na GE (erp_cotacoes/_itens/_propostas, erp_mapa_desenvolvimento). FALTA: o fluxo nao esta ligado ponta a ponta no Hub — sem alcada do cliente na compra e sem recebimento parcial integrado a requisicao da obra.'),
  ('0b621796-fac8-4cd2-ab46-7c18badaaa9a', 'parcial',
   'Orcamento com bases oficiais de custo, BDI e composicao por insumo: composicao por insumo existe (projetos_servicos_bom + v_projetos_bom_completo), BDI em projetos_modulo_config e EAP padrao em projetos_eap_padrao. FALTA: bases OFICIAIS de custo (tabelas externas de referencia) ainda nao integradas.'),
  ('9f19f2f8-cdc1-4b63-8d52-b3fc816037e2', 'parcial',
   'Motor unico de contrato para A Pagar e A Receber (itens = tarefas do orcamento, com retencao, deducao, adiantamento, aditivo e reajuste; liberacao gera titulo): existe o contrato de subempreiteiro A Pagar (obra_subempreiteiro_contrato/_item) com retencao (erp_obra_retencao_garantia) e aditivo (hub_permuta_aditivo). FALTA: um motor UNICO cobrindo tambem A Receber, com deducao/adiantamento/reajuste e liberacao que gera titulo automaticamente.'),
  ('e526f397-87bf-4207-9068-fe09e2ce8ba1', 'parcial',
   'Apontamento unico de campo que alimenta RDO, avanco fisico e medicao: existem, separados, projetos_obra_mao_obra_apontamento (mao de obra), projetos_obra_tarefa_avanco (avanco fisico) e projetos_obra_rdo (RDO). FALTA: um unico apontamento de campo que alimente os tres ao mesmo tempo (hoje sao lancamentos independentes).'),
  -- ===== AUSENTE (3) =====
  ('1e9462ae-185e-4720-bfbf-03e4ea918e8e', 'ausente',
   'Curva ABC da obra por fase, servico, insumo, categoria e tipo de custo: NAO existe curva ABC da obra. As unicas funcoes ABC sao de estoque/outro modulo (fn_curva_abc_estoque, fn_psgc_abc_consolidado, fn_psgc_recalcular_abc), nao da obra por fase/servico/insumo.'),
  ('2429f87c-785a-47a8-9e38-6d24ca871ac4', 'ausente',
   'App de campo que funciona sem internet (diario, aprovacoes, recebimentos offline): NAO existe app de campo offline. Diario/apontamento exigem conexao (gravacao direta em banco), sem fila offline nem sincronizacao posterior.'),
  ('5633c7e6-a679-4343-9070-c412532f5c67', 'ausente',
   'Fichas de verificacao de servico (FVS) configuraveis (pontuacao e criticidade), reinspecao que reaproveita a ficha, inspecao ligada a medicao: NAO existe FVS no Hub de Projetos. O que ha e inspecao do modulo EHS (ehs_inspecao_modelo/_item), nao configuravel por servico nem ligada a medicao da obra.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
