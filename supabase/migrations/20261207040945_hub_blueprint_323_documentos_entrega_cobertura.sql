-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 323
-- "Documentos, entrega e pos-obra" (rota /dashboard/projetos/obras/[id]/encerramento; + /regularizacao).
-- Placar sem cobertura para 9 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Encerramento (src/app/dashboard/projetos/obras/[id]/encerramento/page.tsx): TERMO DE ENTREGA
--    (fn_obra_termo_entrega_obter/_registrar; rascunho que vira IMUTAVEL ao assinar; data_entrega), AS BUILT
--    e documentos por upload em erp_obra_arquivos (tipos termo_entrega/as_built/documentos), retencao de
--    garantia (fn_obra_retencao_garantia_*). O flip do status para pos-obra NAO existe: o CHECK de
--    projetos_obras so admite em_andamento|pausada|concluida|cancelada (comentario do proprio arquivo).
--  Regularizacao (src/app/dashboard/projetos/obras/[id]/regularizacao/page.tsx; projetos_obra_licenca;
--    fn_obra_licenca_listar/_salvar/_excluir): documentos legais (alvara, licencas previa/instalacao/
--    operacao, CNO, ART, RRT, habite-se) com situacao vigente/vence_30/vencido/sem_validade.
--
--  LACUNAS (ausente): nao ha chamado de pos-obra (unidade/ambiente/fotos/prioridade/responsavel/prazo/
--    custo/encerramento nem painel geral, nem encaminhamento a fornecedor/equipe com historico de
--    manutencao e manuais consultaveis); nao ha area de documentos gerais da ORGANIZACAO com permissao
--    interno x compartilhado e busca por obra/cliente/fornecedor/categoria/palavra; o encerramento/
--    regularizacao nao variam por MODO; nao ha controle de pendencias de entrega e vistorias finais com
--    transicao para pos-obra preservando historico. Confirmado por nenhuma tabela projetos_* de documento/
--    pasta/chamado/pos-obra (so projetos_obra_licenca e erp_obra_arquivos).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS =====
  ('39666236-6848-4001-ada8-7c88b0362a06', 'parcial',
   'Regularizacao (projetos_obra_licenca: alvara, licencas, CNO, ART, RRT, habite-se com situacao) + documentos por upload em erp_obra_arquivos cobrem parte. FALTAM pastas por DISCIPLINA com versao vigente, matricula, CND e averbacao estruturados, e contratos/propostas/orcamentos/notas agrupados em pasta.'),
  ('45628479-0adc-4793-ad49-c31ecff7a599', 'parcial',
   'TERMO DE ENTREGA (fn_obra_termo_entrega_obter/_registrar; imutavel ao assinar; data_entrega) e AS BUILT (erp_obra_arquivos tipo as_built) existem no encerramento. FALTAM checklist de conclusao por obra e por unidade, termo de RECEBIMENTO, manual do proprietario e dossie final no portal.'),
  ('4ab17d7b-5df2-485c-905c-efd5254176f9', 'parcial',
   'projetos_obra_licenca tem situacao vigente/vence_30/vencido/sem_validade (aviso de vencido e a vencer para os documentos legais). FALTA aviso de documento PENDENTE ou FALTANDO (checklist do que deveria existir por obra).'),
  ('17ef1d55-e9fc-4261-8ca6-52c0b36a1316', 'parcial',
   'A regularizacao (projetos_obra_licenca) controla habite-se e licencas com situacao. FALTAM, como bloco de regularizacao FINAL, CND, averbacao, comprovantes tributarios organizados e as partes responsaveis identificadas.'),
  -- ===== AUSENTE =====
  ('7dc54af7-b549-4d59-8163-14e1d9f93087', 'ausente',
   'Nao ha chamado de pos-obra por unidade/ambiente com fotos, prioridade, responsavel, prazo, custo e encerramento, nem painel geral de chamados de pos-obra: sem tabela/tela projetos_* de pos-obra no Hub.'),
  ('660922e0-a336-4e1d-89ab-059f8ad22d79', 'ausente',
   'O encerramento e a regularizacao nao variam por MODO (Construtora/Prestadora/Escritorio/Pessoa fisica): fluxo unico, sem bloco opcional por modo.'),
  ('ed36ad5c-07f8-4fad-8b4a-4c376da2dcc3', 'ausente',
   'Nao ha area de documentos gerais da ORGANIZACAO (alem da pasta de cada obra) com permissao separando documento interno e compartilhado com o cliente e busca por obra/cliente/fornecedor/categoria/palavra-chave: erp_obra_arquivos e por obra.'),
  ('57e1c2a4-414d-4ce4-87a7-798b008da556', 'ausente',
   'Nao ha controle das pendencias de entrega e registro das vistorias finais com transicao para POS-OBRA preservando o historico: o CHECK de projetos_obras so admite em_andamento|pausada|concluida|cancelada (sem estado pos-obra).'),
  ('992ba484-1823-449a-a531-a2b1665dfc33', 'ausente',
   'Nao ha chamado de pos-obra encaminhado a fornecedor ou equipe responsavel, historico de manutencao do imovel, nem manuais e projetos consultaveis a partir do chamado: sem modulo de pos-obra no Hub.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
