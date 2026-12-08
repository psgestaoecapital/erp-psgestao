-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 259 "HB2"
-- (bloco comercial/orcamento/proposta). Placar estava vazio (0 de 4 essenciais com cobertura).
-- Esta migration SO grava a cobertura (aditiva, idempotente), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38), sem alterar nenhum requisito nem tocar dado de cliente. Resultado honesto:
-- 1 atendido - 2 parcial - 1 ausente.
--
-- Evidencia lida ao vivo:
--  - Aceite online: src/app/p/proposta/[token]/page.tsx (pagina publica) +
--    src/app/api/proposta-aceite/[token]/route.ts -> RPC fn_pm_proposta_aceitar_publico
--    (grava nome, IP do servidor e data do aceite). erp_orcamentos tem hash_publico,
--    visualizado_em/ip, qtd_visualizacoes, data_aprovacao, data_recusa, enviado_em/canal.
--  - Montagens/kits: src/app/dashboard/projetos/simulador -> fn_simular_montagem
--    (reusa fn_precificar_montagem + BOM); recalculo pelo catalogo por empresa/linha.
--  - Tabela de preco: erp_tabela_preco_cliente/condicao/vinculo/versao_item +
--    src/.../projetos/tabelas-preco (MedicaoContrato -> fn_tabela_preco_medir: preco por
--    faixa/volume e regime do contrato, com codigo do cliente).
--  - Itens opcionais: erp_orcamentos_itens NAO tem coluna de item opcional
--    (tem tipo_item, reembolsavel, avulso; nenhuma flag "opcional" nem exclusao do total ate aceite).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('49f79c86-694c-4a54-9ba3-03ded19effd0', 'atendido',
   'Aceite/assinatura online da proposta PRONTO DE FABRICA: pagina publica src/app/p/proposta/[token] abre a proposta pelo hash_publico (erp_orcamentos.hash_publico, visualizado_em/ip, qtd_visualizacoes) e o aceite formal grava nome + IP do servidor + data via src/app/api/proposta-aceite/[token]/route.ts -> fn_pm_proposta_aceitar_publico (data_aprovacao/data_recusa). Sem configuracao pelo usuario.'),
  ('c22d4773-661f-452b-a109-344260f2d053', 'parcial',
   'Montagens/kits reutilizaveis recalculados pelo catalogo EXISTEM: src/app/dashboard/projetos/simulador usa fn_simular_montagem (reusa fn_precificar_montagem + BOM) por empresa/linha, gerando materiais + orcamento; erp_orcamentos_itens aceita servico_id e projetos_orcamento_item_eap guarda custo_material_unit/custo_mao_obra_unit. FALTA a insercao direta de uma montagem salva como item num orcamento JA ABERTO "num clique" (hoje o caminho e pelo simulador que monta o orcamento).'),
  ('1deeaaba-19f1-48e4-9c6a-bc0a5f4a41ea', 'parcial',
   'Niveis de preco por cliente/contrato com desconto por volume EXISTEM: erp_tabela_preco_cliente/condicao/vinculo/versao_item + fn_tabela_preco_medir (preco por FAIXA/volume e regime do contrato, com codigo do cliente) usados em projetos/tabelas-preco (MedicaoContrato). FALTA a PRECEDENCIA de preco mostrada na tela do ITEM do orcamento: erp_orcamentos_itens usa preco_unitario direto, sem vinculo a tabela de preco nem exibicao de qual nivel/faixa prevaleceu.'),
  ('8f4b2c15-3e66-4ceb-af38-b845c5c67bb1', 'ausente',
   'Orcamento com OPCOES que o cliente escolhe (itens opcionais fora do total ate o aceite) NAO existe: erp_orcamentos_itens nao tem coluna de item opcional (tem tipo_item, reembolsavel, avulso); nenhum calculo exclui itens opcionais do total nem fluxo de escolha pelo cliente na proposta publica.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
