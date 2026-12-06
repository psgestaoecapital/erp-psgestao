-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 319 "Solicitacao, compra e nota com etapa".
-- O placar estava SEM NENHUMA cobertura (13 requisitos essenciais com status NULL). Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar
-- requisito e sem tocar em dado de cliente. Apenas os 13 requisitos ESSENCIAIS.
--
-- Evidencia lida ao vivo (12/2026):
--  Obra (Hub): src/app/dashboard/projetos/obras/[id]/materiais/page.tsx — a requisicao NASCE do item da
--    EAP (projetos_obra_item) e vira solicitacao de compra na GE: fn_obra_requisicao_criar (REUSA
--    fn_compras_solicitacao_salvar) / _listar / _excluir. Tabela projetos_obra_requisicao
--    (obra_id, solicitacao_id, qtd_itens) com marca de urgente na tela. A obra NAO compra.
--  Nota (GE/fiscal): erp_nfe_recebidas (chave_acesso, status, status_manifestacao, xml_raw, emitente/valor,
--    pedido_compra_id, lancado_pagar, total_confere, estoque_status, valor_* tributos) + _itens + _duplicatas
--    + _itens_tributo; fn_nfe_recebida_aplicar_xml/_upload_xml, fn_dfe_sincronizar_manifestacao,
--    fn_dfe_baixar_xml_pendentes_dispatch.
--  LACUNA central: a NOTA (GE) NAO tem obra_id/etapa/EAP e nao ha guarda "nota so entra na obra com
--  solicitacao da obra" nem conferencia de recebimento no app com foto/etapa. Por isso a maioria fica
--  PARCIAL (capacidade existe na GE, falta amarrar na OBRA) e alguns ficam AUSENTE (nada no vinculo obra).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS (capacidade existe — em geral na GE; falta amarrar na obra/etapa) =====
  ('160df3f5-3b99-4e00-a364-9469ead12044', 'parcial',
   'A GE guarda o XML original (erp_nfe_recebidas.xml_raw) e os itens (erp_nfe_recebidas_itens). FALTA a separacao da nota em materiais e servicos e guardar o arquivo (PDF/foto) junto do LANCAMENTO na obra — a nota nao liga a obra.'),
  ('67c54203-784c-42f3-9291-ef10de0e26c4', 'parcial',
   'Leitura de XML na GE: fn_nfe_recebida_aplicar_xml/_upload_xml preenche emitente, CNPJ, numero, data, valor, itens e tributos em erp_nfe_recebidas(_itens/_itens_tributo). FALTAM: leitura por PDF/foto (OCR) e a SUGESTAO de obra/fornecedor/etapa para o usuario confirmar (a nota nao tem obra/etapa).'),
  ('71a9804c-233f-44b2-bf6f-1f9055bd45b1', 'parcial',
   'Solicitacao de material da obra nasce do item da EAP: fn_obra_requisicao_criar a partir de projetos_obra_item vira solicitacao na GE (fn_compras_solicitacao_salvar), listada em /obras/[id]/materiais. FALTAM: quantidade e data de entrega POR ITEM e a atribuicao explicita de cada item a uma etapa/servico da EAP na requisicao (projetos_obra_requisicao so guarda obra_id/solicitacao_id/qtd_itens).'),
  ('7d98fc81-dc4e-4576-8a90-a9492d001ad0', 'parcial',
   'erp_nfe_recebidas.chave_acesso identifica a nota e evita relancar a mesma chave. FALTA o aviso explicito de "nota possivelmente duplicada" por fornecedor+numero+valor ANTES de lancar (nao ha funcao de guarda de duplicidade de nota; as de duplicidade existentes sao de clientes).'),
  ('a4597c9f-a009-4010-942b-915ccc453587', 'parcial',
   'Requisicao funciona no modo Construtora (obra pede, GE compra). FALTA configurar os MODOS por obra/perfil (Prestadora/Escritorio/Pessoa fisica) para material do servico.'),
  ('a882f0a4-24d6-429c-a6d7-94a0f96ccb97', 'parcial',
   'A requisicao aceita justificativa (fn_obra_requisicao_criar p_justificativa). A alcada e o corte de quantidade por item ocorrem na solicitacao/pedido da GE (fn_compras_solicitacao_salvar e alcada de Compras). FALTA registrar, ligado a obra, a diferenca entre quantidade SOLICITADA e APROVADA por item e a alcada propria para pedido fora do orcamento.'),
  ('b415a176-7f1e-499d-9b83-d1a24633891c', 'parcial',
   'Manifestacao do destinatario existe na GE: erp_nfe_recebidas.status_manifestacao + fn_dfe_sincronizar_manifestacao (sincroniza SEFAZ). FALTA expor na tela da obra o botao de RECUSA ("operacao nao realizada"/"desconhecida") com motivo e sem lancar no custo.'),
  ('be17939a-27c6-4d05-a9f5-82d3c5eaf70e', 'parcial',
   'A GE confere o total da nota (erp_nfe_recebidas.total_confere soma itens x cabecalho). FALTA o aviso consolidado de campos incompletos ou inconsistentes na confirmacao, exposto no fluxo da obra.'),
  ('e4894246-cad3-46cb-8027-3dd7dca00a3a', 'parcial',
   'A nota liga ao pedido de compra (erp_nfe_recebidas.pedido_compra_id) e gera o pagar (lancado_pagar). FALTAM: vinculo a CONTRATO e MEDICAO e a regra de so atualizar indicadores da obra e simulacoes tributarias APOS a validacao do usuario (a nota nao tem obra_id).'),
  -- ===== AUSENTES (nada no vinculo obra) =====
  ('166f86aa-5461-4ca8-86ae-a9ab5b17f0e7', 'ausente',
   'Conferencia de recebimento no app (foto da nota, conferencia e etapa da obra, substituindo o carimbo) nao existe. A GE registra recebida_em/quantidade_recebida, mas sem app, sem foto e sem etapa da obra. (O principio "obra nao compra" e respeitado: a requisicao gera solicitacao na GE.)'),
  ('7d1837f9-c8df-435a-8535-eb9d92825c32', 'ausente',
   'Nao ha lancamento da nota NA OBRA distinto do aproveitamento tributario — a nota e seus tributos vivem so na GE (erp_nfe_recebidas), sem registro separado "lancar na obra" x "aproveitar imposto da obra".'),
  ('8c56a6f5-984d-4805-8438-23fc049c0769', 'ausente',
   'Compra de urgencia (a nota entra pendente e a obra faz a solicitacao depois, indicando o servico) nao existe no vinculo obra. A requisicao tem marca de urgente, mas nao ha nota pendente aguardando a solicitacao da obra.'),
  ('b418ed6f-ebcd-4310-a660-788fffb92245', 'ausente',
   'Nao ha guarda que exija solicitacao da obra para a nota de compra entrar na obra: a nota (erp_nfe_recebidas) nao tem obra_id nem vinculo a projetos_obra_requisicao.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
