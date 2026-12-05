-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 320 "Medicao do empreiteiro".
-- O placar estava SEM NENHUMA cobertura (21 requisitos essenciais com status NULL), embora boa parte
-- do fluxo ja esteja no banco e na tela. Esta migration SO grava blueprint_tela_cobertura (aditiva e
-- idempotente), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar nenhum requisito, sem tocar em
-- dado de cliente. Apenas os 21 requisitos ESSENCIAIS (o 1 diferencial fica sem cobertura, como pedido).
--
-- Evidencia lida ao vivo (12/2026):
--  Rotas:  src/app/dashboard/projetos/obras/[id]/medicoes/page.tsx  (medicao generica + fluxo de etapas)
--          src/app/dashboard/projetos/obras/[id]/subempreiteiros/page.tsx  (contrato + medicao a pagar)
--  Tabelas: projetos_obra_medicao (papel, fornecedor_id, cliente_id, inss_pct, iss_pct, irrf_pct,
--           valor_retido, valor_liquido, tipo, competencia, aprovada_em/por, contrato_ref)
--           projetos_obra_medicao_etapa (ordem, etapa, responsavel_user_id, prazo_em, decisao, motivo,
--           decidido_por, decidido_em, assinatura jsonb)
--           obra_subempreiteiro_contrato / obra_subempreiteiro_medicao (valor_bruto, retencao, inss, iss)
--  Funcoes: fn__obra_medicao_etapa_cadeia() = ['lancamento','aceite_contratado','engenharia',
--           'gestao_pessoas','diretoria','financeiro'] (identica a decisao CEO 21/11)
--           fn_obra_medicao_etapa_decidir(): devolucao reabre a etapa anterior, "quem lancou nao aprova",
--           alcada reaproveitada de Compras (fn_compras_alcada_obter) nas etapas de diretoria/financeiro,
--           assinatura com hash sha256 + usuario + data/hora, audit_log_global
--           fn_sub_medicao_gerar_pagar(): aprovacao da medicao do subempreiteiro gera o titulo a pagar (GE)
--  NAO existe: tabela de checklist documental da medicao; geracao de PDF da medicao; app offline/fotos
--           com geolocalizacao; atualizacao automatica do % do cronograma (317)/fisico-financeiro (318).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS (base no banco/tela; falta o complemento descrito) =====
  ('0eb58428-8f5b-4ae8-a468-4f6b24cefffa', 'parcial',
   'Financeiro basico presente: valor bruto, retencao, INSS, ISS e liquido em obra_subempreiteiro_medicao (tela subempreiteiros) e inss_pct/iss_pct/irrf_pct/valor_retido/valor_liquido em projetos_obra_medicao. FALTAM na tela: NF da medicao, valor total do contrato x ja medido x saldo residual (acumulado), outros descontos, previsao do saldo no fluxo, data/forma de pagamento e total pago.'),
  ('149f1a63-e0fb-4e88-a654-b50e0a76d4ae', 'parcial',
   'Liquido calculado automaticamente e o financeiro so confere: fn_sub_medicao_gerar_pagar gera o titulo a pagar pelo liquido (bruto - retencao/INSS/ISS). FALTA o motor de tributos (325): INSS e ISS sao percentuais DIGITADOS na medicao, nao calculados pelo regime do contratado e municipio da obra; tipo/regime do fornecedor nao e puxado do cadastro.'),
  ('164ef2b5-cdd8-4dab-9267-40df0ed6c789', 'parcial',
   'Cadeia de 6 etapas IDENTICA a decisao CEO 21/11: fn__obra_medicao_etapa_cadeia = lancamento/aceite_contratado/engenharia/gestao_pessoas/diretoria/financeiro. fn_obra_medicao_etapa_decidir grava quem/quando/decisao/motivo, a devolucao exige motivo e reabre a etapa anterior; MedicaoEtapas.tsx exibe o fluxo na tela. FALTAM: fluxo ligado tambem a medicao do subempreiteiro (hoje so na medicao generica), lancamento no app em campo/offline e aviso ativo ao proximo aprovador.'),
  ('2328bc77-70ab-4837-b668-85c8c1ad0eb2', 'parcial',
   'Medicao por itens existe na medicao generica: projetos_obra_medicao_item liga obra_item_id com percentual/quantidade/valor. FALTA na medicao do empreiteiro (obra_subempreiteiro_medicao): hoje e por valor bruto do periodo, sem vinculo item a item com a etapa da EAP do contrato.'),
  ('78c0434f-9966-41a9-a8ef-c67d5517bea4', 'parcial',
   'Coluna papel em projetos_obra_medicao distingue medir empreiteiro (a pagar) de ser medido/medir para o cliente (a receber), com fornecedor_id/cliente_id. FALTAM os MODOS por obra (Construtora/Prestadora/Escritorio/Pessoa fisica) como papel configuravel por obra.'),
  ('a59b30eb-1d2a-48c5-b230-e6a8a1883075', 'parcial',
   'Medicao aprovada gera o titulo a pagar na GE com retencoes: fn_sub_medicao_gerar_pagar cria o erp_pagar pelo liquido; a tela subempreiteiros mostra pagar_id/pagar_valor por medicao. FALTA: a baixa do pagamento refletir de volta na medicao (nao comprovado no codigo/banco).'),
  ('abee15b2-c6ba-490c-bde6-35098f729e93', 'parcial',
   'Fluxo de aprovacao em etapas com data/responsavel/sim-nao implementado: projetos_obra_medicao_etapa + fn_obra_medicao_etapa_decidir + MedicaoEtapas.tsx. Cobre engenharia defere, gestao de pessoas, diretoria autoriza e financeiro. FALTA: a etapa de gestao de pessoas BLOQUEAR por conferencia documental (nao ha checklist de documentos ligado a etapa).'),
  ('bc6f2f13-df4e-4b9a-9521-231d9409fc53', 'parcial',
   'Assinatura eletronica por decisao: fn_obra_medicao_etapa_decidir grava em projetos_obra_medicao_etapa.assinatura o usuario, data/hora e o hash sha256 do conteudo da medicao (id|numero|valor|competencia). FALTAM: carimbo garantido de dispositivo, PDF da medicao carimbado com todas as etapas e assinatura qualificada gov.br/ICP-Brasil.'),
  ('bd4b8b3e-59f5-4788-9b4c-3d9bf18c68a2', 'parcial',
   'Cabecalho da medicao com numero sequencial por contrato, data, competencia, valor, tipo (inicial/intermediaria/final em projetos_obra_medicao.tipo) e observacoes. FALTAM: resumo dos servicos executados e equipe presente na medicao.'),
  ('f3fec334-0652-4960-a385-eda20b4a8a16', 'parcial',
   'Passo dado rumo a UM modelo: projetos_obra_medicao ganhou a coluna papel (a pagar/a receber) + fornecedor_id/cliente_id e a tabela de etapas de aprovacao (projetos_obra_medicao_etapa). FALTA concluir a unificacao: obra_subempreiteiro_medicao continua em uso proprio na tela subempreiteiros; as tabelas erp_medicao_cliente e erp_nfse_obra_medicao seguem como reserva.'),
  ('f8032edc-14a8-4315-b7a5-e4a2c2ec34bf', 'parcial',
   'Alcada reaproveitada de Compras (RD-26): fn_obra_medicao_etapa_decidir usa fn_compras_alcada_obter (aprovador principal/substituto) nas etapas de diretoria e financeiro; "quem lancou nao aprova" aplicado; prazo_em por etapa; linha da etapa e imutavel (so registra nova decisao). FALTAM: aviso ativo de atraso por prazo e configuracao de aprovador por etapa nao-financeira.'),
  -- ===== AUSENTES (ainda nao ha tabela/funcao/tela) =====
  ('0e05c753-f687-4cfc-b0d6-30a8476a75d7', 'ausente',
   'Aditivos e servicos extras do contrato do empreiteiro com historico de revisoes nao existem: obra_subempreiteiro_contrato guarda o contrato base (valor_total, objeto, retencao) mas fn_obra_subempreiteiro_contrato_salvar nao versiona nem registra aditivos.'),
  ('695735af-1729-4ab9-a2b8-c777364a5ff1', 'ausente',
   'PDF da medicao no padrao da empresa com assinatura da engenharia e do contratado nao e gerado. Ha assinatura (hash) por etapa, mas nenhuma geracao de PDF da medicao.'),
  ('6fa419bd-45ef-428d-9708-7919400f8fc6', 'ausente',
   'Checklist documental com aprovado/nao por documento (CNDT, certidao federal/previdencia, CND estadual/municipal, CRF FGTS, GFIP/SEFIP, folha assinada, GPS, GRF, folhas de ponto, EPI/EPC) nao existe: nenhuma tabela de documentos da medicao.'),
  ('77188994-2556-4367-ba25-4c4e911eae8b', 'ausente',
   'Rateio de um valor entre varios itens por peso/percentual sem planilha paralela nao existe. Multiplas medicoes por contrato (numero) sao possiveis, mas nao ha rateio ponderado entre itens.'),
  ('7bc6a88f-b76c-4262-8c52-feeb5451fde7', 'ausente',
   'Valor medido = (% atual - % anterior) x valor do item, com teto de 100% do item/contrato, e atualizacao automatica do % do cronograma (317) e do fisico-financeiro (318) ao a engenharia deferir, nao esta implementado (projetos_obra_medicao_item tem percentual, mas sem o delta nem a propagacao).'),
  ('8e39c4dc-dc75-4e20-bba8-6db13be7ef84', 'ausente',
   'Lancamento no app em campo (escolher obra+contrato, tarefas da EAP x local com % acumulado, % ou quantidade por tarefa, fotos com data/hora/geolocalizacao, equipe do cadastro, funcionar sem internet e sincronizar) nao existe.'),
  ('9c72ad7d-c9c1-498b-b0d0-e103c755eb67', 'ausente',
   'Liberar o pagamento apenas com os documentos completos e aprovados, e o prazo de pagamento contado da entrega completa (ate 5 dias, configuravel), nao existe: depende do checklist documental, que nao ha.'),
  ('a1f5b28e-20db-4cfd-baee-e277f989a7af', 'ausente',
   'Documentos trabalhistas dos empregados da obra vinculados ao CNO, anexo por documento, e certidao com validade guardada e reaproveitada, nao existem (sem tabela de documentos da medicao nem vinculo ao CNO).'),
  ('ead5da04-72c1-4cf0-9dfe-f324921015dd', 'ausente',
   'Painel de medicoes (em que etapa cada uma esta, ha quantos dias parada, com quem, valor; total a pagar previsto por semana; devolvidas e motivos) nao existe. Ha apenas fn_obra_medicao_etapa_minhas_pendentes (minhas etapas pendentes), que nao e o painel consolidado.'),
  ('ed619a7d-10b8-4b76-ae18-5180c471f10c', 'ausente',
   'Documentos da empreiteira sem redigitacao (certidoes reaproveitadas do cadastro do fornecedor 324, EPI do PS EHS, ponto/folha do RH, o app mostrar o que falta e bloquear a etapa de gestao de pessoas ate completar) nao esta implementado.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
