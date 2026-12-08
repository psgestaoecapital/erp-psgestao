-- P&M · tela 123 (Gestão de social media) · req 3707e140 · fatia 2 (TELA) — CAIXA DE ENTRADA SOCIAL
--
-- Registro da tela /dashboard/pm/caixa-entrada que liga a UI às RPCs da fatia 1 (banco, migration
-- 20261210150745_pm_inbox_social_banco.sql, já na main): fn_pm_inbox_estado / fn_pm_inbox_listar /
-- fn_pm_inbox_item_sentimento / fn_pm_inbox_item_status / fn_pm_inbox_item_marcar / fn_pm_inbox_marcacao_listar /
-- fn_pm_inbox_marcacao_salvar / fn_pm_inbox_marcacao_excluir. Esta migration é ADITIVA e IDEMPOTENTE (só
-- INSERT ... ON CONFLICT em catálogos de menu, telas e ajuda) — não toca dado de cliente nem estrutura.
-- A COLETA real das mensagens (provedor de redes conectado) é fatia própria sensível; por isso a tela mostra o
-- estado honesto "conecte sua conta" quando não há integração de redes conectada (RD-42).

-- ============================================================================
-- 1) module_catalog (menu) — Caixa de entrada no grupo Comercial do P&M, ao lado do SmartLink.
-- ============================================================================
INSERT INTO module_catalog (id, nome, rota, grupo, subgrupo, icone, layer, ordem, ativo, is_shared, so_ps, so_demo, legacy, diferencial, rbac_isento, vertical_specific, descricao)
VALUES
  (
    'pm_caixa_entrada',
    'Caixa de entrada social',
    '/dashboard/pm/caixa-entrada',
    'pm',
    'pm_comercial',
    'Inbox',
    NULL,
    26,
    true, false, false, false, false, false, false,
    ARRAY['pm']::text[],
    'Caixa de entrada única das redes sociais da agência: comentários e mensagens de todos os canais num lugar só. Triar o sentimento (positivo/neutro/negativo), mudar a situação (novo/em andamento/respondido/arquivado), marcar com tags e filtrar por canal, situação e sentimento. A coleta depende de uma conta de redes conectada em Integrações; sem conta conectada a caixa mostra o estado honesto "conecte sua conta".'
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
    'pm_caixa_entrada',
    '/dashboard/pm/caixa-entrada',
    'pm',
    'P&M · Caixa de entrada social',
    'pronto',
    true, false, 'media',
    'Caixa de entrada social (tela 123, req 3707e140, fatia 2): lista comentários/mensagens das redes com marcações (fn_pm_inbox_listar), mostra o estado honesto da conexão e os contadores total/novos (fn_pm_inbox_estado), tria o sentimento do item (fn_pm_inbox_item_sentimento), muda a situação (fn_pm_inbox_item_status), liga/desliga marcações no item (fn_pm_inbox_item_marcar) e faz o CRUD do catálogo de marcações da empresa (fn_pm_inbox_marcacao_listar/_salvar/_excluir — RD-98). Filtros por situação, canal e sentimento. Sem conta de redes conectada, mostra "conecte sua conta" com botão para Integrações (RD-42). Escopo por company_id; erros em linguagem do usuário.',
    ARRAY['fn_pm_inbox_estado','fn_pm_inbox_listar','fn_pm_inbox_item_sentimento','fn_pm_inbox_item_status','fn_pm_inbox_item_marcar','fn_pm_inbox_marcacao_listar','fn_pm_inbox_marcacao_salvar','fn_pm_inbox_marcacao_excluir']::text[]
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
-- 3) AJUDA DE CAMPO (RD-95) — "?" de cada filtro/indicador/ação da tela.
-- ============================================================================
INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.inbox.tela', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Caixa de entrada social',
   'Nada aqui: esta tela reúne os comentários e mensagens das redes da agência para você triar e organizar.',
   'Centraliza o que chega das redes num lugar só, para nada se perder: triar sentimento, mudar a situação e marcar.',
   'Um comentário do Instagram e uma mensagem do WhatsApp lado a lado, prontos para responder.',
   'A coleta depende de uma conta de redes conectada em Integrações; sem conta conectada a caixa fica vazia.',
   'pm', 1, 'publicado'),
  ('pm.inbox.total', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Mensagens na caixa',
   'Nada: é só leitura. Mostra quantas mensagens/comentários estão na caixa desta empresa.',
   'Dá a dimensão do volume que chega das redes para a equipe acompanhar.',
   '48 mensagens na caixa.',
   'Conta todas as situações (novo, em andamento, respondido e arquivado), não só as novas.',
   'pm', 2, 'publicado'),
  ('pm.inbox.novos', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Novas (sem triar)',
   'Nada: é só leitura. Mostra quantas mensagens ainda estão na situação "novo" (ninguém triou).',
   'Ajuda a priorizar o que ainda não foi lido nem respondido.',
   '7 novas aguardando.',
   'Assim que você muda a situação de uma mensagem, ela deixa de contar como nova.',
   'pm', 3, 'publicado'),
  ('pm.inbox.filtro_status', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Filtro por situação',
   'Escolha uma situação para ver só as mensagens nela (ou "Todas" para ver tudo).',
   'Foca a lista no que importa agora: só as novas, só as em andamento etc.',
   'Situação = Novo para atacar o que acabou de chegar.',
   'O filtro não muda a situação das mensagens; é só uma lente para a lista.',
   'pm', 4, 'publicado'),
  ('pm.inbox.filtro_canal', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Filtro por canal',
   'Escolha um canal (Instagram, Facebook, WhatsApp…) para ver só as mensagens dele.',
   'Útil quando uma pessoa cuida de um canal específico.',
   'Canal = WhatsApp para ver só as conversas por WhatsApp.',
   'Só aparecem os canais que já enviaram mensagens; a lista não inventa canais.',
   'pm', 5, 'publicado'),
  ('pm.inbox.filtro_sentimento', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Filtro por sentimento',
   'Escolha um sentimento (positivo, neutro, negativo, sem avaliação) para filtrar a lista.',
   'Ajuda a achar rápido elogios, reclamações ou o que ainda não foi avaliado.',
   'Sentimento = Negativo para cuidar primeiro das reclamações.',
   'O sentimento é o que você triou na mensagem; "sem avaliação" é o que ninguém marcou ainda.',
   'pm', 6, 'publicado'),
  ('pm.inbox.sentimento', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Sentimento da mensagem',
   'Clique em Positivo, Neutro ou Negativo para registrar como aquela mensagem soa.',
   'Marcar o sentimento alimenta os filtros e ajuda a entender como o público reage à marca.',
   'Marcar um elogio como Positivo e uma crítica como Negativo.',
   'Começa como "Sem avaliação"; clicar no sentimento atual não muda nada.',
   'pm', 7, 'publicado'),
  ('pm.inbox.status', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Situação da mensagem',
   'Escolha a situação: Novo (acabou de chegar), Em andamento (alguém cuida), Respondido ou Arquivado.',
   'Mostra em que ponto do atendimento a mensagem está e tira da fila o que já foi resolvido.',
   'Mudar para Respondido depois de responder o cliente no canal.',
   'Arquivar não apaga a mensagem; ela sai da fila mas continua guardada e pode ser filtrada.',
   'pm', 8, 'publicado'),
  ('pm.inbox.marcacoes', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Marcações (tags)',
   'Use "Marcar" para ligar/desligar marcações na mensagem; use "Marcações" (topo) para criar, editar ou excluir.',
   'Organiza as mensagens por tema (ex.: Elogio, Reclamação, Urgente) além da situação e do sentimento.',
   'Marcar uma mensagem como "Urgente" e "Reclamação" ao mesmo tempo.',
   'Excluir uma marcação a remove de todas as mensagens; as mensagens em si não são apagadas.',
   'pm', 9, 'publicado'),
  ('pm.inbox.marcacao_nome', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Nome da marcação',
   'O nome da marcação (de 1 a 40 caracteres), único dentro da empresa.',
   'É o rótulo que aparece na mensagem e nos filtros de organização.',
   'Elogio, Reclamação, Urgente.',
   'Nome em branco não salva; nome repetido também não (já existe uma marcação com esse nome).',
   'pm', 10, 'publicado'),
  ('pm.inbox.marcacao_cor', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Cor da marcação',
   'Uma cor opcional no formato #RRGGBB para diferenciar a marcação na tela.',
   'Deixa as marcações mais fáceis de reconhecer de relance.',
   '#1E88E5.',
   'Use o formato #RRGGBB (seis dígitos); outro formato não salva. A cor é opcional.',
   'pm', 11, 'publicado'),
  ('pm.inbox.conectar', '/dashboard/pm/caixa-entrada', 'Caixa de entrada social', 'Conectar conta',
   'Leva à área de Integrações, onde você conecta uma conta de redes sociais para a caixa começar a receber.',
   'Sem uma conta de redes conectada, não há mensagens para mostrar — a conexão é o primeiro passo.',
   'Conectar o Instagram da marca para receber comentários e mensagens.',
   'A caixa só mostra mensagens reais do provedor conectado; nada é inventado enquanto não houver conexão.',
   'pm', 12, 'publicado')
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
