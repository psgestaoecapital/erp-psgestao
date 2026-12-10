-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — telas 123/129/153/155
-- 123 cobranca de administracao de obra, 129 empreendimento comercial (incorporacao), 153 materiais da
-- obra, 155 estrutura padrao de codigos. 1 requisito essencial por tela, sem cobertura. Esta migration SO
-- grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38). Financeiro sempre pela GE (RD-35). Sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  123: a ficha da obra classifica o modelo de contratacao como "Administracao (taxa sobre o custo)"
--    (obras/[id]/ficha), mas nao ha a COBRANCA calculada da taxa sobre o custo acumulado (titulo a receber).
--  129: nao ha tela de empreendimento comercial (VGV, agrupamentos, comissoes, incorporacao) no Comercial.
--  153: a aba Materiais (obras/[id]/materiais, HBF-1.1) cria requisicao a partir do item de escopo
--    (projetos_obra_item) e gera solicitacao de compra na GE (fn_obra_requisicao_criar reusa
--    fn_compras_solicitacao_salvar), com status e link para Compras. NAO ha estoque da obra, transferencia
--    entre obras, consumo e defeitos.
--  155: existe a biblioteca padrao PS (tela 8) e o orcamento por EAP com codigos; falta a estrutura padrao
--    de codigos (etapa/servico/tipo de custo) herdada automaticamente pelas obras em linguagem simples.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('0675c5e0-d24b-4121-ac08-45915c5ee41c', 'parcial',
   'A ficha da obra ja tem o modelo de contratacao "Administracao (taxa sobre o custo)". FALTA a COBRANCA de administracao: calculo da taxa de administracao sobre o custo acumulado e geracao do titulo a receber (financeiro pela GE, RD-35).'),
  ('8adfe688-ba2b-46e8-9cfc-ed360a4584ca', 'ausente',
   'Nao ha tela de empreendimento comercial no Comercial (VGV, agrupamentos, comissoes, incorporacao, registro de reserva): a incorporacao nao esta construida (vide reauditoria HB8 das telas 131-134).'),
  ('63f8cb15-9b3f-4bdf-a6a3-ed6ff2bcc90b', 'parcial',
   'A aba Materiais (HBF-1.1) cria requisicao a partir do item de escopo e gera solicitacao de compra na GE (fn_obra_requisicao_criar), com status e link para Compras (recebimento pela GE). FALTAM estoque da obra, transferencia entre obras, consumo e defeitos [->GE-B7].'),
  ('c98506fb-d7b2-4ce6-9943-86d017798811', 'parcial',
   'Existe a biblioteca padrao PS (tela 8) e o orcamento por EAP com codigos. FALTA a estrutura padrao de codigos (etapa/servico/tipo de custo) herdada automaticamente pelas obras, em linguagem simples (Company Admin).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
