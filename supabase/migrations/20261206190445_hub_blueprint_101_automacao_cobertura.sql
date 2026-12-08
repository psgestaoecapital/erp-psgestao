-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 101 "Automacao (gatilho -> acao)".
-- O placar estava SEM NENHUMA cobertura (10 requisitos essenciais com status NULL). Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar
-- requisito e sem tocar em dado de cliente. Apenas os 10 requisitos ESSENCIAIS (6 parcial + 4 ausente).
--
-- Achado central: NAO existe um MOTOR de automacao de negocio (gatilho -> acao) — o unico "disparo" no banco
-- e fn_github_disparar_workflow (CI, nao e automacao de negocio). As ACOES existem como RPCs manuais em
-- graus diferentes; o que falta e o gatilho automatico + o passo de decisao humana da tela 101.
--
-- Evidencia lida ao vivo (12/2026):
--  proposta -> obra: fn_obra_criar_de_orcamento, fn_hub_criar_obra_rapida, fn_pm_proposta_aceitar_publico.
--  medicao -> titulo GE: fn_sub_medicao_gerar_pagar (retencao/INSS/ISS na aprovacao).
--  RDO: fn_obra_rdo_salvar. Entrega: fn_obra_termo_entrega_registrar + fn_insp_vistoria_abrir/_concluir +
--  fn_obra_retencao_garantia_salvar. Reajuste por indice: fn_contrato_aplicar_reajuste, fn_indice_serie_*,
--  fn_tabela_preco_reajustar. NF<->pedido: erp_nfe_recebidas.pedido_compra_id.
--  NAO existe: motor de desvio de custo/prazo com causa provavel; geracao de necessidade de compra por data
--  do cronograma; fechamento de mes com margem/custo a incorrer/curva S; bloqueio de apontamento por ASO/EHS.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS (a ACAO existe como RPC; falta o gatilho automatico/decisao da tela 101) =====
  ('2c6e8b35-896b-43cc-ba5f-dc277f5a9f69', 'parcial',
   'NF de fornecedor casa com o PEDIDO: erp_nfe_recebidas.pedido_compra_id (e itens com pedido_item_id). FALTA casar com a OBRA e apropriar sozinha (a nota nao tem obra_id) e o gatilho automatico de apropriacao.'),
  ('5c54d8a5-dc24-4359-b319-58398b3721a3', 'parcial',
   'Entrega da obra: as acoes existem como RPC — fn_obra_termo_entrega_registrar/_obter (termo), fn_insp_vistoria_abrir/_concluir/_obter (vistoria) e fn_obra_retencao_garantia_salvar/_obter (garantia). FALTA o gatilho automatico que, na entrega, gera termo+vistoria+prazos de garantia encadeados e coleta a assinatura do cliente.'),
  ('6d8b4f15-8669-45ed-a062-31e6e542aead', 'parcial',
   'RDO existe: fn_obra_rdo_salvar (diario de obra). FALTA a sincronizacao automatica que atualiza avanco fisico, consumo e horas a partir do RDO para revisao do engenheiro.'),
  ('73d2b475-7c5f-401e-a83e-a48fd30c4c21', 'parcial',
   'Criar obra a partir do orcamento existe: fn_obra_criar_de_orcamento e fn_hub_criar_obra_rapida; aceite da proposta existe (fn_pm_proposta_aceitar_publico/_por_token). FALTA o encadeamento automatico "proposta aceita -> cria obra + etapas + orcamento base + cronograma inicial" com a confirmacao de datas pelo gestor.'),
  ('87d3f633-d780-407f-a94f-224aec7fd6e3', 'parcial',
   'Medicao do empreiteiro prepara o titulo na GE: fn_sub_medicao_gerar_pagar gera o a pagar pelo liquido com retencao/INSS/ISS na aprovacao. FALTAM caucao e reajuste no calculo da medicao e o gatilho como automacao (hoje e a propria aprovacao da medicao).'),
  ('c3c56182-9e86-4115-96d9-bb07d6a7e565', 'parcial',
   'Reajuste por indice existe: fn_contrato_aplicar_reajuste, fn_indice_serie_listar/_add/_indices (series CUB/INCC/IGP-M), fn_tabela_preco_reajustar e fn_mao_obra_ficha_reajustar. FALTA o disparo automatico "indice novo publicado -> reajusta contratos e tabelas na data certa" (hoje o reajuste e aplicado manualmente).'),
  -- ===== AUSENTES (nem a acao nem o gatilho existem) =====
  ('4d5d9e4b-5556-4ae3-8f1a-65530127dc8b', 'ausente',
   'Alerta de desvio de custo ou prazo com causa provavel e margem projetada nao existe: nao ha motor de deteccao de desvio nem projecao de margem da obra.'),
  ('574356a0-d096-4658-b668-7fa0e787d4c9', 'ausente',
   'Gerar necessidades de compra por data a partir do cronograma aprovado nao existe (nao ha funcao que leia o cronograma e gere a necessidade de compra por data; a requisicao de material e manual, item a item).'),
  ('77741715-b56f-4af4-9671-a2d890298fc0', 'ausente',
   'Fechamento de mes com margem por obra, custo a incorrer e curva S nao existe: nenhuma funcao de curva S / custo a incorrer / margem por obra para a diretoria.'),
  ('88d60e54-2a68-4f88-9c90-3a60f235dd77', 'ausente',
   'Bloqueio de apontamento na tarefa de risco para trabalhador sem ASO/treinamento/EPI valido (PS EHS) nao existe: as funcoes de apontamento sao de oficina/producao, sem guarda de ASO/EHS nem liberacao de excecao pelo supervisor.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
