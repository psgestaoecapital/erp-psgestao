-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 336 "Quantitativo".
-- Placar estava vazio (0 linhas em blueprint_tela_cobertura para a tela 336) mesmo depois de
-- #7623 (requisitos), #7679 (fn_quantitativo_gerar), #7681 (tela/documento consolidado) e #7690.
-- Esta migration SÓ grava a cobertura (aditiva, idempotente), reavaliada pelo CÓDIGO/BANCO VIVOS
-- (RD-38), sem alterar nenhum requisito nem tocar dado de cliente. Apenas os 13 requisitos
-- ESSENCIAIS da tela 336 (os 2 diferenciais ficam sem cobertura, como pedido).
--
-- Evidência lida ao vivo:
--  - fn_quantitativo_gerar(uuid,uuid,uuid,text): expande a BOM por serviço com perda%,
--    consolida por insumo/função (GROUP BY), monta a conta aberta (memoria_calculo),
--    versiona o documento (versao, origem_quantitativo_id, status vigente/substituido) e
--    aceita tipo 'orcamento'/'executivo'. Guarda só "sem_itens_com_composicao".
--  - src/app/dashboard/projetos/quantitativo/page.tsx: gera a partir do ORÇAMENTO e mostra o
--    DOCUMENTO CONSOLIDADO (quantidade bruta na unidade base) com a conta aberta por linha.
--    O próprio comentário do arquivo registra que as vias estoque/obra/cliente, a conversão de
--    embalagem e o PDF entram nas próximas fatias.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- PARCIAIS (base entregue por #7679/#7681; falta o complemento descrito)
  ('03c38b82-9369-4aae-b408-f69948826195', 'parcial',
   'Botao "Gerar quantitativo" a partir do ORCAMENTO implementado: fn_quantitativo_gerar (PR #7679) + tela src/app/dashboard/projetos/quantitativo/page.tsx (PR #7681). FALTA a entrada "Gerar quantitativo" na obra > Materiais (rota /dashboard/projetos/obras/[id]/materiais) — a fn ja aceita p_obra_id, mas nao ha UI na obra.'),
  ('795f5ba4-db2f-4eda-843d-94331af31648', 'parcial',
   'Calculo automatico implementado em fn_quantitativo_gerar (PR #7679): qtd do servico x (insumo x consumo x (1+perda%)) + horas de MO por funcao, CONSOLIDADO por insumo/funcao, com a conta aberta em projetos_quantitativo_item.memoria_calculo (exibida na tela #7681). FALTA arredondar NO TOTAL para a unidade de compra (fator de conversao/embalagem) — hoje grava a quantidade bruta na unidade base.'),
  ('d6b8b5e3-c574-4675-8f10-2bbb35ec9e63', 'parcial',
   'Aviso que bloqueia antes de gerar: fn_quantitativo_gerar (PR #7679) retorna "sem_itens_com_composicao" (mensagem em linguagem do usuario na tela #7681, MSG). FALTAM os avisos de insumo sem custo, unidade incompativel (m2 x peca sem fator de conversao) e itens duplicados "(copia)".'),
  ('df35c04e-6aa9-4099-9d7c-be1ffb37b219', 'parcial',
   'Versionamento do documento no banco: fn_quantitativo_gerar (PR #7679) cria nova versao do MESMO numero (versao, origem_quantitativo_id, status vigente->substituido) e aceita tipo "orcamento"/"executivo". FALTA a UI: botao "Gerar quantitativo executivo" e a tela de diferenca entre versoes por insumo (a tela #7681 so gera o tipo "orcamento").'),
  ('f65f13e7-f2c5-4472-bf6f-a9023fddbe9a', 'parcial',
   'Fonte unica no banco: projetos_quantitativo com status vigente/substituido garante uma versao vigente por documento (fn_quantitativo_gerar, PR #7679). Hoje so a visao "documento consolidado" existe na tela (#7681); FALTAM as 3 visoes sincronizadas e o registro da versao em que cada via foi entregue/impressa.'),
  -- AUSENTES (ainda nao ha funcao nem tela)
  ('259f7e60-52de-4220-865f-e927b149bcfa', 'ausente',
   'Painel de perda real x perda da composicao (aplicado - previsto por insumo/servico, com sugestao de corrigir a perda no catalogo) nao existe. fn_quantitativo_gerar so gera o previsto; nenhuma funcao/tela compara com o aplicado.'),
  ('3553c06f-5527-4096-8904-62bc91295435', 'ausente',
   'Cada via em tela + PDF (A4) + link publico com token: so existe a via "documento consolidado" em tela (#7681). Nao ha geracao de PDF A4 nem link somente-leitura por token.'),
  ('3796e4f4-0991-472e-97a4-0b6c4a1c8296', 'ausente',
   'Via OBRA (previsto/recebido/aplicado/sobra, baixa pelo celular no padrao RDO, alerta quando aplicado passa do previsto) nao implementada; a tela #7681 mostra apenas o documento consolidado.'),
  ('4f390824-42bf-4bfa-9771-b537baf06862', 'ausente',
   'Entrega direta (duas origens por linha na via estoque: "do estoque" x "entrega direta do fornecedor na obra", vinculada ao pedido de compra) nao existe — depende da via estoque, ainda nao implementada.'),
  ('5f016668-be23-439e-ac64-fecfad2c6919', 'ausente',
   'Ligacao com o resto (quantitativo vira o "previsto" da obra em materiais e horas, base do desembolso previsto do fluxo de caixa e do resultado por obra) nao implementada: fn_quantitativo_gerar grava apenas projetos_quantitativo(_item), sem alimentar obra/fluxo/resultado.'),
  ('5f467a6c-a0f6-4417-86de-a2eb3dd2788d', 'ausente',
   'Via CLIENTE (lista de materiais por servico/ambiente, sem custos nem margens, com a marca da empresa; memorial descritivo x lista completa, por contrato) nao esta na tela #7681 (o comentario do arquivo registra que as vias estoque/obra/cliente entram nas proximas fatias).'),
  ('925836db-94f8-478d-8d3c-646f5bc7d90e', 'ausente',
   'Contabilizacao em 3 passos reusando o estoque (saida -> "material em obra" -> custo da obra -> sobra de volta ao estoque) nao implementada; fn_quantitativo_gerar nao gera movimentacoes de estoque.'),
  ('b8a8de4c-f98d-4167-8995-03905fb7a824', 'ausente',
   'Via ESTOQUE/CARREGAMENTO (separacao por insumo e local, saldo atual, "o que falta comprar" com botao "gerar solicitacao de compra", conferencia separado/carregado, carregamento parcial) nao implementada.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
