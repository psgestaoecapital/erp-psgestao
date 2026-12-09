-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — telas HB3/HB4 (colaboracao e campo)
-- 159 Reunioes, 162 Tarefas, 163 Plano de inspecao/teste, 164 Modelos de inspecao, 167 Diario (RDO),
-- 169 Observacao/nao-conformidade, 170 Fotos. 1 requisito essencial por tela, sem cobertura. Esta migration
-- SO grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO
-- VIVOS (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Tarefas: projetos_obra_tarefa (+ _avanco/_dependencia/_item) — etapas do cronograma com fim e percentual;
--    o cockpit da obra ja detecta etapas ATRASADAS (fim no passado, percentual < 100).
--  Inspecao: ehs_inspecao_modelo / ehs_inspecao_item existem no EHS (construtor de inspecao).
--  Reuniao: erp_plano_acao_reuniao (+ _historico/_proposta/_segmento/_trecho) existe (plano de acao de reuniao).
--  Diario: projetos_obra_rdo / projetos_obra_os com fn_obra_rdo_salvar/_excluir; fotos em bucket privado com
--    URL assinada (src/app/dashboard/projetos/obras/[id]/rdo), tela HBF-4.2 (Livro de Ordem).
--  Nao ha, no Hub, observacao/nao-conformidade com causa raiz.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('ccb68ae1-2117-404d-9a90-ac1aa09975b6', 'parcial',
   'Existe o bloco de plano de acao de reuniao (erp_plano_acao_reuniao + historico). FALTA a reuniao DA OBRA com pauta, ata, presenca e itens de acao que viram TAREFAS da obra e passam para a proxima reuniao.'),
  ('417c80a3-68e0-456c-8e3e-b12b75c9cda0', 'parcial',
   'projetos_obra_tarefa (etapas do cronograma com fim e percentual) existe e o cockpit ja lista etapas ATRASADAS. FALTA a tarefa da obra com RESPONSAVEL explicito e LEMBRETE de atraso (notificacao), alem da etapa de cronograma.'),
  ('d99373ed-5b64-4ae7-8eef-d1cb6a3e2da1', 'parcial',
   'O construtor de inspecao existe no EHS (ehs_inspecao_modelo / ehs_inspecao_item). FALTA o plano de inspecao e teste DA OBRA com liberacao por assinatura, usando esse mesmo construtor.'),
  ('9a4785bc-c647-4fb8-ad4b-7c90ba222f31', 'parcial',
   'ehs_inspecao_modelo/ehs_inspecao_item dao os modelos de inspecao no EHS. FALTA adotar os modelos de inspecao (FVS) da empresa com respostas padrao na obra do Hub, pelo mesmo construtor de checklist de campo.'),
  ('e16e7540-29a5-451c-811c-a9a5771e2e80', 'parcial',
   'O diario (RDO) existe por obra/OS (projetos_obra_rdo, fn_obra_rdo_salvar/_excluir, fotos em bucket privado, tela HBF-4.2). FALTAM os lancamentos do subempreiteiro no diario, o clima automatico, o aviso de empresas faltando e o modo offline de campo.'),
  ('96f6eca4-d58b-4436-843b-f6456e102671', 'ausente',
   'Nao ha, no Hub, observacao/nao-conformidade da obra com causa raiz integrada ao EHS: o EHS tem inspecao, mas nao a NC com causa raiz ligada a obra.'),
  ('e1b20e70-6d9e-49c9-a2e2-a4759d52e8d2', 'parcial',
   'Ha fotos da obra no RDO/relatorio/encerramento (bucket privado, URL assinada, com data e ligadas ao diario). FALTAM os ALBUns organizados por local e data, a entrada por e-mail e a ligacao automatica ao diario mais completa.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
