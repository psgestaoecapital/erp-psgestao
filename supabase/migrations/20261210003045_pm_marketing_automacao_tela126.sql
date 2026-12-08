-- P&M · tela 126 (Automação de marketing) · reqs 17247ee6 + ebbdf06b · fatia 2 (TELA)
--
-- Requisitos (blueprint_tela_requisito, essenciais):
--   17247ee6 — "E-mail marketing personalizado por contato usando dados do CRM."
--   ebbdf06b — "Fluxos de automação e nutrição de leads por comportamento."
--
-- A fatia 1 (banco) já criou as tabelas (agency_marketing_sequencia / agency_marketing_passo) e as RPCs
-- SECURITY DEFINER de leitura e escrita. Esta fatia SÓ liga a tela /dashboard/pm/marketing a essas RPCs e
-- registra a tela no menu, em system_screens e a ajuda de campo (RD-95). NÃO cria/altera tabela nem RPC, não
-- toca dado de cliente, não expõe nada ao anon. 100% ADITIVA e IDEMPOTENTE (INSERT ... ON CONFLICT).

-- ============================================================================
-- 1) MENU (module_catalog) — RD-98: a tela aparece no menu do P&M, subgrupo Comercial (perto de Leads/Campanhas).
-- ============================================================================
INSERT INTO module_catalog (id, nome, rota, grupo, subgrupo, icone, layer, ordem, ativo, is_shared, so_ps, so_demo, legacy, diferencial, rbac_isento, vertical_specific, descricao)
VALUES
  (
    'pm_marketing_automacao',
    'Automação de marketing',
    '/dashboard/pm/marketing',
    'pm',
    'pm_comercial',
    'Send',
    NULL,
    24,
    true, false, false, false, false, false, false,
    ARRAY['pm']::text[],
    'Sequências de nutrição de leads: e-mails em passos com atraso, assunto e corpo personalizados com campos do CRM ({{nome}}, {{empresa}}). O disparo real só acontece quando a conta de e-mail do próprio cliente estiver conectada (RD-42: sem conexão, a tela avisa "conecte sua conta" e nada é enviado).'
  )
ON CONFLICT (id) DO UPDATE SET
  nome = EXCLUDED.nome,
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  subgrupo = EXCLUDED.subgrupo,
  icone = EXCLUDED.icone,
  layer = EXCLUDED.layer,
  ordem = EXCLUDED.ordem,
  ativo = EXCLUDED.ativo,
  is_shared = EXCLUDED.is_shared,
  vertical_specific = EXCLUDED.vertical_specific,
  descricao = EXCLUDED.descricao;

-- ============================================================================
-- 2) system_screens (RD-98.3) — a tela fica auditável/selável (Eng. Chefe dá nota e sela).
-- ============================================================================
INSERT INTO system_screens (id, rota, area, titulo, estado_real, auditavel_robo, auditada_ok, prioridade_monitoramento, descricao_funcional, rpcs_chamadas)
VALUES
  (
    'pm_marketing_automacao',
    '/dashboard/pm/marketing',
    'pm',
    'P&M · Automação de marketing',
    'pronto',
    true, false, 'media',
    'Automação de marketing (tela 126, reqs 17247ee6 + ebbdf06b, fatia 2): lista as sequências de nutrição da agência (fn_pm_marketing_sequencias), cria/edita sequência com gatilho por comportamento do lead (fn_pm_marketing_sequencia_salvar) e exclui com motivo (fn_pm_marketing_sequencia_excluir). No editor, cada sequência tem seus passos (e-mails) em ordem, com atraso em dias, assunto e corpo com campos do CRM (fn_pm_marketing_sequencia_detalhe, fn_pm_marketing_passo_salvar, fn_pm_marketing_passo_remover). RD-42: enquanto o provedor de e-mail do cliente não está conectado, a tela mostra estado honesto "conecte sua conta" e nada é disparado. Escopo por company_id.',
    ARRAY['fn_pm_marketing_sequencias','fn_pm_marketing_sequencia_detalhe','fn_pm_marketing_sequencia_salvar','fn_pm_marketing_sequencia_excluir','fn_pm_marketing_passo_salvar','fn_pm_marketing_passo_remover']::text[]
  )
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota,
  area = EXCLUDED.area,
  titulo = EXCLUDED.titulo,
  estado_real = EXCLUDED.estado_real,
  auditavel_robo = EXCLUDED.auditavel_robo,
  descricao_funcional = EXCLUDED.descricao_funcional,
  rpcs_chamadas = EXCLUDED.rpcs_chamadas;

-- ============================================================================
-- 3) AJUDA DE CAMPO (RD-95) — "?" de cada campo/ação da tela.
-- ============================================================================
INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.marketing.tela', '/dashboard/pm/marketing', 'Automação de marketing', 'Automação de marketing',
   'Nada: aqui você cria e organiza as sequências de e-mail que nutrem os leads da agência.',
   'Reúne os fluxos de nutrição: cada sequência dispara uma série de e-mails para o lead conforme o comportamento dele, com os dados do CRM já preenchidos.',
   'Sequência "Boas-vindas ao lead novo" com 3 e-mails em 7 dias.',
   'Enquanto a conta de e-mail do cliente não estiver conectada, a sequência fica pronta mas nada é enviado (estado "conecte sua conta").',
   'pm', 1, 'publicado'),
  ('pm.marketing.nome', '/dashboard/pm/marketing', 'Automação de marketing', 'Nome da sequência',
   'Um nome curto que identifique o fluxo (o que ele faz).',
   'Serve para você achar e reconhecer a sequência na lista.',
   'Boas-vindas ao lead novo.',
   'Nome em branco não salva: a sequência precisa de um nome.',
   'pm', 2, 'publicado'),
  ('pm.marketing.objetivo', '/dashboard/pm/marketing', 'Automação de marketing', 'Objetivo',
   'Em uma frase, o que a sequência quer alcançar (opcional).',
   'Ajuda a equipe a entender para que serve o fluxo antes de abrir os passos.',
   'Apresentar a agência e marcar a primeira reunião.',
   'É opcional: pode deixar em branco.',
   'pm', 3, 'publicado'),
  ('pm.marketing.gatilho', '/dashboard/pm/marketing', 'Automação de marketing', 'Quando começa',
   'Escolha o que faz o lead entrar na sequência: ao chegar numa etapa do funil, por origem do lead, ou só quando você disparar à mão.',
   'Define o comportamento que elege o lead (req de nutrição por comportamento) — é o gatilho do fluxo.',
   'Ao chegar na etapa "Qualificado".',
   'Com "manual" nada entra sozinho: você escolhe os leads e dispara.',
   'pm', 4, 'publicado'),
  ('pm.marketing.gatilho_valor', '/dashboard/pm/marketing', 'Automação de marketing', 'Etapa ou origem',
   'Quando o gatilho é por etapa ou por origem, diga qual etapa do funil ou qual origem faz o lead entrar.',
   'Precisa o gatilho: só os leads que chegam nessa etapa (ou vêm dessa origem) entram na sequência.',
   'Etapa "Qualificado" ou origem "Site".',
   'No gatilho "manual" este campo não é usado e pode ficar em branco.',
   'pm', 5, 'publicado'),
  ('pm.marketing.ativo', '/dashboard/pm/marketing', 'Automação de marketing', 'Ativa',
   'Marque para a sequência ficar valendo; desmarque para pausá-la sem apagar.',
   'Uma sequência pausada guarda todos os passos, mas não recebe leads novos nem dispara.',
   'Ativa enquanto a campanha está no ar.',
   'Se pausar, os leads já na sequência param de receber os próximos e-mails.',
   'pm', 6, 'publicado'),
  ('pm.marketing.provedor', '/dashboard/pm/marketing', 'Automação de marketing', 'Conta de e-mail',
   'Nada aqui: a conta de e-mail do cliente se conecta na tela de Integrações.',
   'Os e-mails saem pela conta do próprio cliente. Sem conta conectada, a sequência fica pronta mas nada é enviado (RD-42, estado honesto).',
   'Conectar a conta de e-mail para a sequência começar a disparar.',
   'Ver "conecte sua conta" não é erro: é o aviso de que falta conectar a conta de e-mail.',
   'pm', 7, 'publicado'),
  ('pm.marketing.passo_atraso', '/dashboard/pm/marketing', 'Automação de marketing', 'Atraso (dias)',
   'Quantos dias esperar, depois do passo anterior, para enviar este e-mail (0 = no mesmo momento da entrada).',
   'Controla o ritmo da nutrição: espaça os e-mails para não cansar o lead.',
   '0 no primeiro, 3 no segundo, 7 no terceiro.',
   'Vai de 0 a 365 dias; valor fora disso é ajustado para esse limite.',
   'pm', 8, 'publicado'),
  ('pm.marketing.passo_assunto', '/dashboard/pm/marketing', 'Automação de marketing', 'Assunto do e-mail',
   'O título do e-mail que o lead vê na caixa de entrada. Pode usar campos do CRM: {{nome}}, {{empresa}}.',
   'É a primeira coisa que o lead lê; bons assuntos aumentam a abertura.',
   'Olá {{nome}}, uma ideia para a {{empresa}}.',
   'Assunto em branco não salva: todo passo precisa de um assunto.',
   'pm', 9, 'publicado'),
  ('pm.marketing.passo_corpo', '/dashboard/pm/marketing', 'Automação de marketing', 'Corpo do e-mail',
   'O texto do e-mail. Use {{nome}} e {{empresa}} para personalizar com os dados do lead no CRM.',
   'É a mensagem em si; os campos do CRM são trocados pelos dados reais do lead no envio.',
   'Oi {{nome}}, vi que a {{empresa}} está crescendo...',
   'Os campos entre chaves só são trocados se existirem no cadastro do lead; confira a grafia {{nome}}.',
   'pm', 10, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo,
  erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem,
  status = EXCLUDED.status;
