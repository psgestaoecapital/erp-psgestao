-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 329 "Dashboard individual e prontuario da obra".
-- O placar estava SEM NENHUMA cobertura (7 requisitos essenciais com status NULL). Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar
-- requisito e sem tocar em dado de cliente. Apenas os 7 requisitos ESSENCIAIS.
--
-- Evidencia lida ao vivo (12/2026) em src/app/dashboard/projetos/obras/[id]/cockpit/page.tsx
-- (rota /dashboard/projetos/obras/[id]/cockpit):
--  Fontes: v_obra_resultado_alocado (security_invoker, RLS de origem) para receita/custo/margem; projetos_obras
--  (pct_conclusao, prazo, cliente, area_construida_m2); fn_obra_cockpit_orcamento (orcado/contratado/pago/pendente);
--  fn_obra_plano_acao_abertas; fn_obra_licenca_listar (regularizacao); projetos_obra_rdo (ultimos diarios);
--  projetos_obra_tarefa (etapas atrasadas); projetos_obra_medicao (aprovacoes pendentes); fn_obra_custo_listar
--  (fornecedores); projetos_equipe_membro (equipe). KPIs: orcado/contratado/pago/pendente, avanco fisico x
--  financeiro, custo por m2, IDC/IDP, gasto por dia.
--  Abas (PRONTUARIO_SECOES, so rotas reais): Dados gerais, Estrutura, Partes, Orcamento, Custos, Materiais,
--  Mao de obra, Subempreiteiros, Medicoes, Cronograma, Diario, Linha do tempo, Regularizacao, Revisoes,
--  Relatorio, Portal do cliente, Calendario, Entrega e pos-obra.
--  LACUNAS: faltam abas Financeiro, Mapeamento fotografico, Documentos e projetos, Laudos e vistorias,
--  Notas fiscais, Compras, Tributos, Pendencias e definicoes; filtros por perfil (ocultar valores para
--  cliente/campo/encarregado); modos de uso; situacao das simulacoes de INSS/ISS; gastos por categoria/etapa.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS =====
  ('5f2ff4ac-c178-4c2c-b0bc-331a18c082f3', 'parcial',
   'PRONTUARIO_SECOES ja abre as abas donas do assunto sem duplicar dado (Dados gerais, Orcamento, Custos, Cronograma, Diario, Medicoes, Regularizacao, Relatorio, Portal do cliente, Entrega e pos-obra, etc.). FALTAM as abas Financeiro, Mapeamento fotografico, Documentos e projetos, Laudos e vistorias, Notas fiscais, Compras, Tributos e Pendencias e definicoes.'),
  ('a2cbf869-4b96-4e98-a143-6c9e6d779259', 'parcial',
   'O cockpit mostra etapas atrasadas (projetos_obra_tarefa com fim no passado e <100%), aprovacoes pendentes (projetos_obra_medicao em rascunho), ultimos diarios (projetos_obra_rdo), fornecedores (fn_obra_custo_listar agregado) e equipe (projetos_equipe_membro). FALTAM os ultimos registros fotograficos (mapeamento fotografico) no bloco.'),
  ('81cec33c-da3e-47b1-b8f7-3cf93333a4df', 'parcial',
   'O Cockpit existente foi EVOLUIDO no lugar (mesma rota /obras/[id]/cockpit, sem tela nova, RD-26) para dashboard individual + prontuario (indicadores, breakdown financeiro, blocos de andamento e abas do prontuario). FALTA completar o prontuario (abas e blocos ausentes acima) para fechar o requisito.'),
  ('cbde929d-cac1-4709-a445-f26a7f45005a', 'parcial',
   'Indicadores da obra presentes com a mesma fonte do resultado (tela 318): orcado/contratado/pago/pendente (fn_obra_cockpit_orcamento), % de execucao fisica (pct_conclusao) e financeira (receita realizada/prevista), custo atualizado por m2 (custo realizado / area_construida_m2), margem e IDC/IDP, comparativo previsto x realizado. FALTAM o breakdown de gastos POR CATEGORIA e POR ETAPA e a projecao do custo final (saldo/estimativa) no cockpit.'),
  -- ===== AUSENTES =====
  ('0c114941-ef63-4a7c-bc10-31b1c0fa4de0', 'ausente',
   'Nao ha filtros dos indicadores/graficos no cockpit nem ocultacao de valores por perfil de acesso (cliente, equipe de campo e encarregado veriam os mesmos numeros). O controle atual e so de acesso a obra na empresa (fn_obra_existe -> OBRA-403), nao de visibilidade de valores por perfil.'),
  ('cf7042f7-1892-41f2-9404-a40887241c3a', 'ausente',
   'Nao ha selecao/adaptacao por MODO de uso (Construtora / Prestadora painel do servico dela / Escritorio / Pessoa fisica versao simples). O cockpit mostra o mesmo conteudo para todos. Nenhuma logica de modo/perfil na page.tsx (depende da governadora 328).'),
  ('20eb42c3-89f1-4f79-84b4-e48e21964b8b', 'ausente',
   'Nao ha bloco com a situacao das simulacoes de INSS e ISS da obra. Pendencias documentais aparecem so parcialmente via Regularizacao (fn_obra_licenca_listar, alvara/licencas vencidos), sem o consolidado fiscal (INSS/ISS e pendencias fiscais) pedido.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
