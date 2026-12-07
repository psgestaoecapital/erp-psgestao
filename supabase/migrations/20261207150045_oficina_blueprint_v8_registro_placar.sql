-- Blueprint da vertical OFICINA · registro estruturado no placar (Central de Desenvolvimento).
-- Fonte: "Oficina — Documento Mestre Vivo (MASTER V8)", aprovado pelo CEO em 25/11/2026
-- (erp_documento_vertical d3645e94-7263-4bb7-9ebd-389a01598e2b). Eng. Chefe msg 3fe47a4a (CEO 05/12).
-- Aditiva e idempotente: so insere se a vertical ainda nao tem linha (hoje 0). Nao toca tela nem dado de cliente.
-- RD-100: texto 100% generico, sem nome de sistema de terceiro. RD-38: 'atendido' citando arquivo/funcao/PR real.
-- Code: desenvolvedor_4_g

DO $mig$
BEGIN
IF NOT EXISTS (SELECT 1 FROM public.blueprint_tela_requisito WHERE vertical = 'oficina') THEN
  INSERT INTO public.blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline) VALUES
    ('oficina', 1, 'Recepção', '/dashboard/oficina/recepcao', 'Check-in por placa com prefill do veículo, cliente e histórico de passagens', 'funcao', 'essencial', 'atendido', 'rota recepcao + erp_os_recepcao (cadeia original #697)'),
    ('oficina', 1, 'Recepção', '/dashboard/oficina/recepcao', 'KM em destaque; marcador separa "não informado" de "não deu para ler"', 'campo', 'essencial', 'atendido', 'Onda 6 (#1420/#1421); erp_os.km_indisponivel'),
    ('oficina', 1, 'Recepção', '/dashboard/oficina/recepcao', 'Checklist de entrada (combustível, pneus, estepe, faróis, retrovisores, vidros, documentos, tapetes)', 'bloco', 'essencial', 'atendido', 'cadeia original #697'),
    ('oficina', 1, 'Recepção', '/dashboard/oficina/recepcao', 'Registro de avarias, objetos deixados e fotos do veículo em bucket privado', 'bloco', 'essencial', 'atendido', '#697 bucket privado oficina-recepcao'),
    ('oficina', 1, 'Recepção', '/dashboard/oficina/recepcao', 'Mecânico atribuído por seleção, não pelo usuário que digitou', 'campo', 'essencial', 'atendido', 'Onda 6; erp_os_mecanico'),
    ('oficina', 1, 'Recepção', '/dashboard/oficina/recepcao', 'Consentimento separado operacional × pós-venda ao cadastrar contato (LGPD)', 'regra', 'essencial', 'atendido', 'Onda 10 (#1443-1449); erp_oficina_contato'),
    ('oficina', 1, 'Recepção', '/dashboard/oficina/recepcao', 'Identificação do veículo pela placa com preenchimento automático e tabela pública de preço (FIPE)', 'funcao', 'diferencial', 'ausente', 'V8.3/V8.4 Pilar 1 A1 (roadmap)'),
    ('oficina', 1, 'Recepção', '/dashboard/oficina/recepcao', 'Checklist de entrada assinado pelo cliente no ato (prova de estado de entrada)', 'bloco', 'diferencial', 'ausente', 'padrão de mercado; V8'),
    ('oficina', 2, 'Diagnóstico', '/dashboard/oficina/diagnostico', 'Laudo por item com causa, severidade, serviço do tempário e peça', 'funcao', 'essencial', 'atendido', 'cadeia original #698; erp_os_diagnostico_item'),
    ('oficina', 2, 'Diagnóstico', '/dashboard/oficina/diagnostico', 'Item do diagnóstico ligado ao catálogo com alternância Serviço/Peça', 'campo', 'essencial', 'atendido', 'Onda 1 (#1406-1414); fn_oficina_servico_criar com dedup normalizado'),
    ('oficina', 2, 'Diagnóstico', '/dashboard/oficina/diagnostico', 'Foto ligada ao item do diagnóstico, com anotação em camada (original preservado)', 'funcao', 'essencial', 'atendido', 'Onda 2 DVI (#1422-1433); erp_os_registro_foto'),
    ('oficina', 2, 'Diagnóstico', '/dashboard/oficina/diagnostico', 'Diagnóstico assistido por IA ranqueando causas prováveis com a evidência do histórico do próprio cliente', 'funcao', 'diferencial', 'ausente', 'V8.5 Pilar 2 (roadmap)'),
    ('oficina', 2, 'Diagnóstico', '/dashboard/oficina/diagnostico', 'Dicionário de códigos de falha (leve e pesado) traduzido em linguagem simples, ligado ao item', 'funcao', 'diferencial', 'ausente', 'V8.5/V8.6 P3 (roadmap)'),
    ('oficina', 2, 'Diagnóstico', '/dashboard/oficina/diagnostico', 'Voz para texto na observação técnica do item', 'campo', 'diferencial', 'atendido', 'Onda 1 voz na observação (#1406-1414)'),
    ('oficina', 3, 'Aprovação / Orçamento', '/dashboard/oficina/aprovacao', 'Valor do tempário por item, editável, com aprovação item a item e trilha', 'funcao', 'essencial', 'atendido', 'cadeia original #699/#701; erp_os_aprovacao'),
    ('oficina', 3, 'Aprovação / Orçamento', '/dashboard/oficina/aprovacao', 'Envio do orçamento por mensagem ao cliente sem custo de envio (link)', 'funcao', 'essencial', 'atendido', 'Onda 2 (RD-42, wa.me)'),
    ('oficina', 3, 'Aprovação / Orçamento', '/dashboard/oficina/aprovacao', 'Assinatura inline ligada ao valor, aos itens, ao aprovador e ao canal; mudar item limpa a assinatura', 'funcao', 'essencial', 'atendido', 'Onda 3 (#1427); erp_os_aprovacao.assinatura'),
    ('oficina', 3, 'Aprovação / Orçamento', '/dashboard/oficina/aprovacao', 'Item sem preço fica fora do total, com aviso do que falta e do impacto', 'regra', 'essencial', 'atendido', 'regra 0e580f96 (#1447)'),
    ('oficina', 3, 'Aprovação / Orçamento', '/dashboard/oficina/aprovacao', 'Link público da OS com URL assinada no servidor, validade curta, sem indexação e sem valor ao público', 'guard', 'essencial', 'atendido', 'Onda 2; erp_os_link_publico; /os/[token]'),
    ('oficina', 3, 'Aprovação / Orçamento', '/dashboard/oficina/aprovacao', 'Serviço não aprovado vira recaptura: lembrete automático de follow-up', 'funcao', 'diferencial', 'ausente', 'V8.9/V8.10 (roadmap)'),
    ('oficina', 4, 'Pátio', '/dashboard/oficina/patio', 'Fila da oficina por etapa, com placa inline', 'tela', 'essencial', 'atendido', 'cadeia original #705-#712; rota patio'),
    ('oficina', 4, 'Pátio', '/dashboard/oficina/patio', 'Quadro de pátio previsto × real por etapa (visão do dono)', 'bloco', 'diferencial', 'parcial', 'rota patio no ar; quadro kanban completo em evolução (V8.9)'),
    ('oficina', 5, 'Agenda', '/dashboard/oficina/agenda', 'Agenda de serviços com agendamentos reais', 'tela', 'essencial', 'atendido', 'Onda 7 confirmou agenda real (#1415-1419); 60 agendamentos'),
    ('oficina', 5, 'Agenda', '/dashboard/oficina/agenda', 'Agendamento online público do cliente', 'funcao', 'diferencial', 'ausente', 'V8.9 booking público (roadmap)'),
    ('oficina', 6, 'Apontamento', '/dashboard/oficina/apontamento', 'Cronômetro como fonte do tempo (tempo_cronometro_h gravado sempre)', 'funcao', 'essencial', 'atendido', 'Onda 1 (#1406-1414); erp_os_apontamento'),
    ('oficina', 6, 'Apontamento', '/dashboard/oficina/apontamento', 'Ajuste manual fica marcado, nunca sobrepõe o cronômetro em silêncio', 'regra', 'essencial', 'atendido', 'Onda 1'),
    ('oficina', 6, 'Apontamento', '/dashboard/oficina/apontamento', 'Executor do serviço distinto de quem registrou (mecanico_id = executor, criado_por = clicador)', 'campo', 'essencial', 'atendido', 'Onda 1 (#1410)'),
    ('oficina', 6, 'Apontamento', '/dashboard/oficina/apontamento', 'Tela do mecânico com fila própria, tarefa em dois toques e botão grande (modo bancada)', 'modo', 'essencial', 'atendido', 'Onda 1; princípio de dois toques (V8 Parte V)'),
    ('oficina', 6, 'Apontamento', '/dashboard/oficina/apontamento', 'Relógio da OS mede eficiência do serviço e nunca é tratado como relógio de ponto da folha', 'regra', 'essencial', 'atendido', 'V8 2.5/VII; separação jurídica preservada'),
    ('oficina', 6, 'Apontamento', '/dashboard/oficina/apontamento', 'Voz para texto no apontamento', 'campo', 'diferencial', 'atendido', 'Onda 1 voz'),
    ('oficina', 7, 'Serviços do mecânico', '/dashboard/oficina/servicos-mecanico', 'Lista de serviços do mecânico sem exibir valor financeiro (R4)', 'guard', 'essencial', 'atendido', 'R4 controle por rota; contagem é operação, valor é dinheiro (655bb74b)'),
    ('oficina', 7, 'Serviços do mecânico', '/dashboard/oficina/servicos-mecanico', 'Painel de eficiência do técnico (horas faturadas ÷ reais, produtividade, proficiência)', 'kpi', 'diferencial', 'ausente', 'V8.7 M2 (roadmap)'),
    ('oficina', 8, 'Solicitações de peça', '/dashboard/oficina/solicitacoes', 'Solicitação de peça estruturada ligada à OS', 'funcao', 'essencial', 'atendido', 'cadeia original #703; erp_os_peca_solicitacao'),
    ('oficina', 8, 'Solicitações de peça', '/dashboard/oficina/solicitacoes', 'Cotar e comprar peça em vários fornecedores sem sair da OS; preço e margem só ao dono (R4)', 'funcao', 'diferencial', 'ausente', 'V8.4 Pilar 1 A4 (roadmap)'),
    ('oficina', 8, 'Solicitações de peça', '/dashboard/oficina/solicitacoes', 'Matriz automática de preço de peça por faixa de custo (markup)', 'regra', 'diferencial', 'ausente', 'V8.9; parâmetros com matriz preenchida e desligada'),
    ('oficina', 9, 'Consulta de estoque', '/dashboard/oficina/consulta-estoque', 'Consulta de estoque de peça a partir da OS (leitura)', 'tela', 'essencial', 'atendido', 'rota consulta-estoque no ar'),
    ('oficina', 9, 'Consulta de estoque', '/dashboard/oficina/consulta-estoque', 'Peça por aplicação do veículo com equivalência (cross-reference)', 'funcao', 'diferencial', 'ausente', 'V8.4 Pilar 1 A3 (roadmap)'),
    ('oficina', 10, 'Comparativo da OS', '/dashboard/oficina/comparativo', 'Comparativo da OS: previsto × real de tempo e de custo', 'bloco', 'essencial', 'atendido', 'rota comparativo no ar; Onda 1/Onda 4'),
    ('oficina', 11, 'Tempário', '/dashboard/oficina/tempario', 'Custo homem-hora calculado do financeiro real da empresa, não digitado', 'funcao', 'essencial', 'atendido', 'fn_oficina_custo_hora lê erp_pagar (V8.2; confirmado em código)'),
    ('oficina', 11, 'Tempário', '/dashboard/oficina/tempario', 'Preço do serviço pelo tempo padrão × custo-hora + margem alvo', 'funcao', 'essencial', 'atendido', 'erp_oficina_servicos/execucao; parâmetros margem_alvo'),
    ('oficina', 11, 'Tempário', '/dashboard/oficina/tempario', 'Tempário próprio que aprende com o histórico real da oficina (passos 1-3 de 7)', 'funcao', 'essencial', 'parcial', 'V8 3.4 passos 1-3 no ar; passos 4-7 (Onda 8) sem tempo real apontado'),
    ('oficina', 11, 'Tempário', '/dashboard/oficina/tempario', 'Validação do tempo padrão por IA comparando com o tempo real (passos 4-7)', 'funcao', 'diferencial', 'travado', 'Onda 8 gated no uso (V8); sem apontamento real a IA não compara'),
    ('oficina', 11, 'Tempário', '/dashboard/oficina/tempario', 'Matriz de margem de peça por faixa de custo (ligar quando o dono decidir)', 'regra', 'essencial', 'parcial', 'matriz preenchida; usar_matriz_peca=false (D8, decisão do dono)'),
    ('oficina', 11, 'Tempário', '/dashboard/oficina/tempario', 'Imposto, comissão e custo fixo entram no preço quando parametrizados', 'regra', 'essencial', 'parcial', 'parâmetros nulos hoje (D9, decisão do dono)'),
    ('oficina', 12, 'Entregues', '/dashboard/oficina/entregues', 'Lista de OS entregues com margem verdadeira por OS', 'tela', 'essencial', 'atendido', 'Onda 4 (#1429-1434); fn ...entregues_listar'),
    ('oficina', 12, 'Entregues', '/dashboard/oficina/entregues', 'Custo desconhecido gera margem nula e motivo, nunca margem de 100% falsa', 'regra', 'essencial', 'atendido', 'Onda 4; qtd_custo_incompleto reconciliado'),
    ('oficina', 12, 'Entregues', '/dashboard/oficina/entregues', 'Valor de OS entregue não é exibido ao mecânico (R4)', 'guard', 'essencial', 'atendido', 'R4 (#1435/#1438); 4 portas fechadas'),
    ('oficina', 13, 'Pós-venda', '/dashboard/oficina/pos-venda', 'Contagem regressiva por veículo (sem voltar há X tempo), não lista de vencidos', 'funcao', 'essencial', 'atendido', 'Onda 10 (#1443-1449); pivô 13/09'),
    ('oficina', 13, 'Pós-venda', '/dashboard/oficina/pos-venda', 'Central de mensagens de pós-venda com desfecho; quem recusa sai da fila', 'funcao', 'essencial', 'atendido', 'Onda 10; wa.me (RD-42)'),
    ('oficina', 13, 'Pós-venda', '/dashboard/oficina/pos-venda', 'Revisão programada por km, hora-motor ou data, com disparo automático', 'funcao', 'diferencial', 'ausente', 'V8.6 P2 tri-gatilho (roadmap)'),
    ('oficina', 14, 'Comissão', '/dashboard/oficina/comissao', 'Comissão por período: horas × regra, com o pagamento disparado por evento à Gestão Empresarial', 'funcao', 'essencial', 'parcial', 'cadeia original #704; tela e RPCs prontas, 0 regras cadastradas (Onda 5 gated)'),
    ('oficina', 14, 'Comissão', '/dashboard/oficina/comissao', 'Cálculo de comissão agrupado por executor (id), não por nome', 'regra', 'essencial', 'ausente', 'Onda 5; hoje agrupa por mecanico_nome (dívida conhecida)'),
    ('oficina', 14, 'Comissão', '/dashboard/oficina/comissao', 'Comissão sem regra fica fora do total (não soma R$ 0,00)', 'regra', 'essencial', 'atendido', 'regra 0e580f96 (#1447)'),
    ('oficina', 15, 'Veículos', '/dashboard/oficina/veiculos', 'Busca de veículo por placa ou cliente com histórico de passagens', 'funcao', 'essencial', 'atendido', 'cadeia original #702'),
    ('oficina', 15, 'Veículos', '/dashboard/oficina/veiculos', 'Estado vazio que ensina o próximo passo', 'visual', 'essencial', 'atendido', 'regra 0e580f96 (#1447)'),
    ('oficina', 16, 'Usuários', '/dashboard/oficina/usuarios', 'Gestão de usuários da oficina por papel', 'tela', 'essencial', 'atendido', 'cadeia original; rota usuarios no ar'),
    ('oficina', 16, 'Usuários', '/dashboard/oficina/usuarios', 'Estado vazio que ensina o próximo passo', 'visual', 'essencial', 'atendido', 'regra 0e580f96 (#1447)'),
    ('oficina', 17, 'Painel da Oficina', '/dashboard/oficina', 'Painel inicial da oficina com os indicadores operacionais do dia', 'tela', 'essencial', 'atendido', 'rota /dashboard/oficina no ar; fn_oficina_home_metricas'),
    ('oficina', 17, 'Painel da Oficina', '/dashboard/oficina', 'Faturamento não é exibido ao mecânico no painel (R4)', 'guard', 'essencial', 'atendido', 'R4 (#1435); porta home fechada'),
    ('oficina', 18, 'Ordem de Serviço (OS)', '/dashboard/os', 'Edição, exclusão e restauração de OS com soft delete e trilha (EDITOU/EXCLUIU/RESTAUROU)', 'funcao', 'essencial', 'atendido', 'cadeia original #713; audit_log_global'),
    ('oficina', 18, 'Ordem de Serviço (OS)', '/dashboard/os', 'Guarda: não altera valores de OS já faturada', 'guard', 'essencial', 'atendido', '#713'),
    ('oficina', 19, 'Relatório de OS', '/dashboard/os/relatorio', 'Relatório de OS com os filtros operacionais', 'tela', 'essencial', 'atendido', 'rota /dashboard/os/relatorio no ar'),
    ('oficina', 20, 'Faturar OS', '/dashboard/financeiro/faturar-os', 'Faturamento de OS em lote com subtransação por OS (falha isolada não derruba o lote)', 'funcao', 'essencial', 'atendido', 'Onda 0 (#1436-1442); fn_os_faturar_lote'),
    ('oficina', 20, 'Faturar OS', '/dashboard/financeiro/faturar-os', 'Gate por papel: só dono/admin fatura; perfis de oficina bloqueados', 'guard', 'essencial', 'atendido', 'Onda 0'),
    ('oficina', 20, 'Faturar OS', '/dashboard/financeiro/faturar-os', 'Vincular ou criar cliente com deduplicação ao faturar', 'funcao', 'essencial', 'atendido', 'Onda 0'),
    ('oficina', 20, 'Faturar OS', '/dashboard/financeiro/faturar-os', 'Fila de faturamento vive na Gestão Empresarial, nunca dentro da Oficina (fronteira)', 'regra', 'essencial', 'atendido', 'V8 1.4; rota em /dashboard/financeiro'),
    ('oficina', 20, 'Faturar OS', '/dashboard/financeiro/faturar-os', 'Nota de peça e de serviço na mesma OS (NFS-e e NF-e/NFC-e)', 'funcao', 'essencial', 'parcial', 'faturamento no ar; regras fiscais amplas são V8.9 (roadmap)'),
    ('oficina', 21, 'Link público da OS', '/os/[token]', 'Página pública da OS com URL assinada, validade curta, sem indexação e página neutra em token inválido', 'tela', 'essencial', 'atendido', 'Onda 2; /os/[token]; auditavel_robo=false'),
    ('oficina', 22, 'Portal do veículo', '/veiculo/[token]', 'Portal público do veículo sem valores financeiros e sem dado pessoal exposto', 'tela', 'essencial', 'atendido', 'Onda 10; /veiculo/[token]; noindex'),
    ('oficina', 30, 'Consulta técnica — Óleo e Fluidos', '—', 'Óleo: tipo, viscosidade, norma, capacidade em litros e intervalo por veículo, sem valor ao mecânico', 'funcao', 'diferencial', 'ausente', 'V8.4 Pilar 1 A2 (roadmap aprovado)'),
    ('oficina', 30, 'Consulta técnica — Óleo e Fluidos', '—', 'Base própria do dado de óleo/fluido complementada por IA, com custo medido por empresa', 'funcao', 'diferencial', 'ausente', 'V8.4/V8.5 (roadmap)'),
    ('oficina', 31, 'Consulta técnica — Peças', '—', 'Peça por aplicação do veículo com equivalência (cross-reference) a partir da placa', 'funcao', 'diferencial', 'ausente', 'V8.4 Pilar 1 A3 (roadmap)'),
    ('oficina', 31, 'Consulta técnica — Peças', '—', 'Cotar e comprar peça em vários fornecedores sem sair da OS; preço e margem só ao dono (R4)', 'funcao', 'diferencial', 'ausente', 'V8.4 Pilar 1 A4 (roadmap)'),
    ('oficina', 32, 'Consulta técnica — Procedimentos', '—', 'Torque, passo a passo, diagrama, plano de revisão e reset de luz por veículo', 'funcao', 'diferencial', 'ausente', 'V8.4 Pilar 1 A5 (roadmap)'),
    ('oficina', 33, 'IA de diagnóstico', '—', 'IA aterrada no histórico do cliente (RAG): ranqueia causas com evidência, testes por custo e peças prováveis', 'funcao', 'diferencial', 'ausente', 'V8.5 Pilar 2 (roadmap)'),
    ('oficina', 33, 'IA de diagnóstico', '—', 'Reparo confirmado ao fechar a OS realimenta a base de conhecimento do próprio cliente', 'funcao', 'diferencial', 'ausente', 'V8.5 moat (roadmap)'),
    ('oficina', 33, 'IA de diagnóstico', '—', 'IA de bancada: limpeza da nota técnica, foto da inspeção vira sugestão de peça/serviço', 'funcao', 'diferencial', 'ausente', 'V8.5 (roadmap)'),
    ('oficina', 34, 'Custo de IA por empresa', '—', 'Gateway único de IA que injeta identificação do cliente e da consulta; o cliente nunca chama a IA direto', 'guard', 'diferencial', 'ausente', 'V8.5 (roadmap)'),
    ('oficina', 34, 'Custo de IA por empresa', '—', 'Registro de uso de IA por consulta (modelo, tokens, custo) e painel de custo de IA por empresa', 'funcao', 'diferencial', 'ausente', 'V8.5 ledger de tokens (roadmap)'),
    ('oficina', 34, 'Custo de IA por empresa', '—', 'Créditos de IA por plano, com cota, excedente comprável e limite de custo por empresa', 'regra', 'diferencial', 'ausente', 'V8.5 (roadmap)'),
    ('oficina', 35, 'Pesado — Fundação do ativo (frota/unidade)', '—', 'Cadastro Cliente → Frota → Unidade (chassi, motor, câmbio, eixos, freios, pós-tratamento), com taxonomia padrão', 'funcao', 'diferencial', 'ausente', 'V8.6 Onda P0 (cliente de pesado fechado)'),
    ('oficina', 35, 'Pesado — Fundação do ativo (frota/unidade)', '—', 'Hodômetro e horímetro por unidade; reboque/implemento como ativo próprio', 'campo', 'diferencial', 'ausente', 'V8.6 P0'),
    ('oficina', 36, 'Pesado — Inspeção do motorista vira OS', '—', 'Inspeção pré/pós-viagem no celular com foto obrigatória, GPS e hora; defeito vira OS e persiste até reparo', 'funcao', 'diferencial', 'ausente', 'V8.6 Onda P1 (roadmap)'),
    ('oficina', 37, 'Pesado — Manutenção preventiva tri-gatilho', '—', 'Preventiva por km, hora-motor ou data, com OS automática e checklist, e alerta de documento do veículo', 'funcao', 'diferencial', 'ausente', 'V8.6 Onda P2 (roadmap)'),
    ('oficina', 38, 'Pesado — Códigos de falha do motor (SPN/FMI)', '—', 'Dicionário de código de falha de pesado com severidade simples, ligando falha → diagnóstico → componente', 'funcao', 'diferencial', 'ausente', 'V8.6 Onda P3 (roadmap)'),
    ('oficina', 39, 'Pesado — Tempário e conhecimento', '—', 'Tempário de pesado próprio ou licenciado, com tempo ligado à taxonomia de componente', 'funcao', 'diferencial', 'ausente', 'V8.6 Onda P4 (roadmap)'),
    ('oficina', 40, 'Pesado — Peças, garantia e componente', '—', 'Ordens por componente serializado (turbo, injetor, módulo) com histórico e garantia próprios', 'funcao', 'diferencial', 'ausente', 'V8.6 Onda P5 (roadmap)'),
    ('oficina', 41, 'Pesado — Pneus', '—', 'Pneu por posição com sulco, pressão, rodízio, recapagem e custo por km', 'funcao', 'diferencial', 'ausente', 'V8.6 Onda P6 (roadmap)'),
    ('oficina', 42, 'Pesado — Telemetria e portal de frota', '—', 'Conector de telemetria para hodômetro, horímetro e código de falha; central de frota com aprovação remota', 'funcao', 'diferencial', 'ausente', 'V8.6 Onda P7 (roadmap)'),
    ('oficina', 43, 'Pesado — Conformidade Brasil', '—', 'Conformidade do transporte: tacógrafo, jornada do motorista, registro de transportador e inspeção veicular', 'funcao', 'diferencial', 'ausente', 'V8.6 Onda P9 (fosso regulatório BR)'),
    ('oficina', 44, 'Moto / Powersports', '—', 'Ficha de unidade de moto (chassi, modelo, ano, 2T/4T) e tempário de revisão por km/tempo', 'funcao', 'diferencial', 'ausente', 'V8.7 M1 (roadmap)'),
    ('oficina', 44, 'Moto / Powersports', '—', 'Boletins técnicos e recall por modelo; garantia da unidade e fluxo de claim', 'funcao', 'diferencial', 'ausente', 'V8.7 M3 (roadmap)'),
    ('oficina', 45, 'Elétricos (EV)', '—', 'Checklist de desenergização de alta tensão por OS (tensão zero, responsável, data/hora) e trava de competência', 'guard', 'diferencial', 'ausente', 'V8.8 EV1 puxada à frente (segurança)'),
    ('oficina', 45, 'Elétricos (EV)', '—', 'Saúde da bateria (histórico de SoH), autonomia estimada, garantia restante e anexo de laudo', 'funcao', 'diferencial', 'ausente', 'V8.8 EV2 (roadmap)'),
    ('oficina', 46, 'Fiscal da OS', '—', 'Nota de serviço pelo padrão nacional e nota de peça, com regras fiscais por UF, município, vigência e regime', 'funcao', 'essencial', 'ausente', 'V8.9 fiscal (roadmap)'),
    ('oficina', 47, 'Pagamento do cliente', '—', 'Pagamento do cliente por link (Pix, cartão, parcelado) enviado por mensagem; não fere o R4 (dinheiro do cliente)', 'funcao', 'diferencial', 'ausente', 'V8.9/V8.10 Text-to-Pay (roadmap)'),
    ('oficina', 48, 'Painel de rede / multi-oficina', '—', 'Painel de rede com múltiplas oficinas padronizadas e resultado consolidado', 'kpi', 'diferencial', 'ausente', 'V8.9 painel de rede (roadmap)'),
    ('oficina', 50, 'Regras transversais da Oficina', '—', 'R4 — o mecânico nunca vê dinheiro: vale para função, view e tela; a função não pode devolver valor', 'guard', 'essencial', 'atendido', 'V8 1.5; R4 (#1435/#1438); 655bb74b'),
    ('oficina', 50, 'Regras transversais da Oficina', '—', 'Fronteira: a Oficina lê o financeiro da GE mas nunca escreve; dispara evento para a Gestão Empresarial', 'regra', 'essencial', 'atendido', 'V8 1.4; c2869c85 (fronteira por quem chama)'),
    ('oficina', 50, 'Regras transversais da Oficina', '—', 'Toda tela diz o que falta e o impacto ("falta X" + "sem X você não consegue Y")', 'regra', 'essencial', 'atendido', 'regra 0e580f96 (#1447); CEO todas as verticais'),
    ('oficina', 50, 'Regras transversais da Oficina', '—', 'Dado faltante nunca é afirmado como verdade (custo desconhecido não vira margem de 100%)', 'regra', 'essencial', 'atendido', 'V8 princípio 6 (RD-51); Onda 4'),
    ('oficina', 50, 'Regras transversais da Oficina', '—', 'Tarefa principal do mecânico em até dois toques; botão grande no modo bancada', 'regra', 'essencial', 'atendido', 'V8 Parte V; Onda 1'),
    ('oficina', 50, 'Regras transversais da Oficina', '—', '"?" em todo campo, coluna, filtro, indicador e ação (RD-95)', 'regra', 'essencial', 'parcial', 'RD-95 (CEO 08/10); cobertura por tela em avaliação'),
    ('oficina', 50, 'Regras transversais da Oficina', '—', 'Nenhuma tela copia leiaute, ordem, nomes ou fluxo de concorrente; design próprio (RD-96)', 'regra', 'essencial', 'atendido', 'RD-96 (CEO 08/10); design system PS'),
    ('oficina', 50, 'Regras transversais da Oficina', '—', 'Bot de auditoria da Oficina com ambiente de auditoria e seed idempotente; camada de jornada clica a tela', 'funcao', 'essencial', 'atendido', 'bot de auditoria (#1451/#1452); gold_screen_buttons'),
    ('oficina', 50, 'Regras transversais da Oficina', '—', 'DEMO realista da Oficina: 10 OS em todas as etapas, agenda, pós-venda e comissão (para venda)', 'funcao', 'essencial', 'ausente', 'achado da auditoria Chrome 04/12; DEMO só tem 3 OS de robô');

  -- cobertura avaliada agora para os requisitos ja atendidos (evidencia = a mesma do baseline).
  INSERT INTO public.blueprint_tela_cobertura (requisito_id, status, evidencia, avaliado_em)
  SELECT r.id, r.status_baseline, r.evidencia_baseline, now()
    FROM public.blueprint_tela_requisito r
   WHERE r.vertical = 'oficina' AND r.status_baseline = 'atendido'
     AND NOT EXISTS (SELECT 1 FROM public.blueprint_tela_cobertura c WHERE c.requisito_id = r.id);
END IF;
END
$mig$;

-- Central de Desenvolvimento passa a enxergar a Oficina: areas do dashboard da vertical.
UPDATE public.dev_vertical
   SET areas_telas = ARRAY['oficina','os']::text[]
 WHERE slug = 'oficina' AND areas_telas IS NULL;
