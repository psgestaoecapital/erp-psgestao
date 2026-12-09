-- P&M · tela 123 (Gestão de social media) · req f556f98f · fatia 2 (TELA) — SMARTLINK (link na bio)
--
-- Registro da tela /dashboard/pm/smartlink que liga a UI às RPCs da fatia 1 (banco, migration
-- 20261210100145_pm_smartlink_banco.sql, já na main): fn_pm_smartlink_listar / fn_pm_smartlink_salvar /
-- fn_pm_smartlink_item_salvar / fn_pm_smartlink_item_excluir. Esta migration é ADITIVA e IDEMPOTENTE
-- (só INSERT ... ON CONFLICT em catálogos de menu, telas e ajuda) — não toca dado de cliente nem estrutura.
-- A PÁGINA PÚBLICA (/p/bio/[slug]) e o incremento anônimo de cliques são fatia própria (acesso anônimo = OK CEO).

-- ============================================================================
-- 1) module_catalog (menu) — SmartLink no grupo Comercial do P&M, ao lado da Automação de marketing.
-- ============================================================================
INSERT INTO module_catalog (id, nome, rota, grupo, subgrupo, icone, layer, ordem, ativo, is_shared, so_ps, so_demo, legacy, diferencial, rbac_isento, vertical_specific, descricao)
VALUES
  (
    'pm_smartlink',
    'SmartLink (link na bio)',
    '/dashboard/pm/smartlink',
    'pm',
    'pm_comercial',
    'Link2',
    NULL,
    25,
    true, false, false, false, false, false, false,
    ARRAY['pm']::text[],
    'Página "link na bio" da agência (SmartLink): uma página com vários links agrupados em seções e contagem de cliques por link, para usar na bio das redes sociais. Aqui você cria/edita a página (título, endereço, cor de destaque, logo) e os botões de link. A página pública e o rastreio anônimo de cliques são liberados em etapa própria.'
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
    'pm_smartlink',
    '/dashboard/pm/smartlink',
    'pm',
    'P&M · SmartLink (link na bio)',
    'pronto',
    true, false, 'media',
    'SmartLink (tela 123, req f556f98f, fatia 2): lista as páginas "link na bio" da agência (fn_pm_smartlink_listar), cria/edita página com título, endereço (slug), descrição, cor de destaque, logo e ativo (fn_pm_smartlink_salvar), e dentro de cada página inclui/edita/exclui os botões de link, com seção opcional e ordem (fn_pm_smartlink_item_salvar, fn_pm_smartlink_item_excluir). Mostra a contagem de cliques por link (preenchida pela página pública, fatia posterior) e o endereço público /p/bio/<slug> com estado honesto de que a página pública está em liberação. Escopo por company_id; erros em linguagem do usuário.',
    ARRAY['fn_pm_smartlink_listar','fn_pm_smartlink_salvar','fn_pm_smartlink_item_salvar','fn_pm_smartlink_item_excluir']::text[]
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
  ('pm.smartlink.tela', '/dashboard/pm/smartlink', 'SmartLink', 'SmartLink (link na bio)',
   'Nada aqui: esta tela reúne as páginas "link na bio" da agência e os botões de cada uma.',
   'Uma página SmartLink junta vários links num endereço só (ideal para a bio das redes), com seções e contagem de cliques por link.',
   'Página "minha-agencia" com os botões Site, Portfólio e WhatsApp.',
   'A página pública e o rastreio de cliques são liberados em etapa própria; aqui você já monta e organiza tudo.',
   'pm', 1, 'publicado'),
  ('pm.smartlink.titulo', '/dashboard/pm/smartlink', 'SmartLink', 'Título da página',
   'O nome que aparece no topo da página (normalmente o nome da marca ou da agência).',
   'É o cabeçalho que o visitante vê ao abrir o seu link na bio.',
   'Agência Exemplo.',
   'Título em branco não salva: a página precisa de um título (de 1 a 120 caracteres).',
   'pm', 2, 'publicado'),
  ('pm.smartlink.slug', '/dashboard/pm/smartlink', 'SmartLink', 'Endereço do link',
   'O trecho final do endereço público, só com letras minúsculas, números ou hífen (de 3 a 40 caracteres).',
   'Forma o endereço público /p/bio/<endereço> que você coloca na bio das redes. É único: não pode repetir outra página.',
   'minha-agencia (vira /p/bio/minha-agencia).',
   'Espaços, maiúsculas e acentos não valem; se o endereço já estiver em uso, escolha outro.',
   'pm', 3, 'publicado'),
  ('pm.smartlink.descricao', '/dashboard/pm/smartlink', 'SmartLink', 'Descrição',
   'Uma frase curta abaixo do título (opcional), até 300 caracteres.',
   'Dá contexto ao visitante — quem é a marca e o que ele encontra nos links.',
   'Links oficiais da Agência Exemplo.',
   'É opcional: pode deixar em branco.',
   'pm', 4, 'publicado'),
  ('pm.smartlink.cor', '/dashboard/pm/smartlink', 'SmartLink', 'Cor de destaque',
   'A cor dos botões na página pública, no formato #RRGGBB (opcional).',
   'Deixa a página com a identidade visual da marca.',
   '#1E88E5.',
   'Use o formato #RRGGBB (seis dígitos); outro formato não salva.',
   'pm', 5, 'publicado'),
  ('pm.smartlink.logo', '/dashboard/pm/smartlink', 'SmartLink', 'Logo (endereço da imagem)',
   'O endereço (URL) de uma imagem de logo já publicada, começando com http:// ou https:// (opcional).',
   'Mostra a logo da marca no topo da página pública.',
   'https://exemplo.com/logo.png.',
   'Precisa ser um endereço http/https válido; não é upload de arquivo nesta etapa.',
   'pm', 6, 'publicado'),
  ('pm.smartlink.ativo', '/dashboard/pm/smartlink', 'SmartLink', 'Página ativa',
   'Marque para a página ficar disponível; desmarque para desativá-la sem apagar os links.',
   'Uma página desativada guarda tudo, mas não fica no ar quando a página pública for liberada.',
   'Ativa enquanto o link está na bio.',
   'Desativar não apaga: os links e a contagem continuam guardados.',
   'pm', 7, 'publicado'),
  ('pm.smartlink.item_rotulo', '/dashboard/pm/smartlink', 'SmartLink', 'Nome do botão',
   'O texto que aparece no botão (de 1 a 80 caracteres).',
   'É o que o visitante lê e clica na página pública.',
   'Fale com a gente no WhatsApp.',
   'Nome em branco não salva: todo botão precisa de um nome.',
   'pm', 8, 'publicado'),
  ('pm.smartlink.item_url', '/dashboard/pm/smartlink', 'SmartLink', 'Link do botão',
   'O endereço (URL) para onde o botão leva, começando com http:// ou https://.',
   'É o destino do clique — o site, o perfil ou o número que você quer divulgar.',
   'https://wa.me/5511999999999.',
   'O link precisa começar com http:// ou https://; sem isso não salva.',
   'pm', 9, 'publicado'),
  ('pm.smartlink.item_secao', '/dashboard/pm/smartlink', 'SmartLink', 'Seção',
   'Um rótulo opcional para agrupar botões parecidos na página (até 60 caracteres).',
   'Organiza a página em blocos (ex.: "Contato", "Conteúdo") quando há muitos links.',
   'Contato.',
   'É opcional: sem seção o botão aparece solto, fora de qualquer grupo.',
   'pm', 10, 'publicado'),
  ('pm.smartlink.item_ordem', '/dashboard/pm/smartlink', 'SmartLink', 'Ordem',
   'Um número que define a posição do botão na página (menor aparece primeiro).',
   'Controla a sequência em que os botões aparecem para o visitante.',
   '1 para o botão principal, 2 para o próximo.',
   'Botões com o mesmo número saem pela ordem de criação; use números diferentes para ter certeza.',
   'pm', 11, 'publicado'),
  ('pm.smartlink.item_ativo', '/dashboard/pm/smartlink', 'SmartLink', 'Botão ativo',
   'Marque para o botão aparecer na página; desmarque para escondê-lo sem apagar.',
   'Permite tirar um link do ar temporariamente sem perder o texto nem os cliques já contados.',
   'Ativo enquanto a promoção está valendo.',
   'Desativar não apaga: para remover de vez, use Excluir.',
   'pm', 12, 'publicado'),
  ('pm.smartlink.cliques', '/dashboard/pm/smartlink', 'SmartLink', 'Cliques',
   'Nada: é só leitura. Mostra quantas vezes o botão foi clicado na página pública.',
   'Ajuda a ver quais links do bio mais interessam ao público.',
   '128 cliques no botão Portfólio.',
   'A contagem começa a subir quando a página pública estiver no ar (etapa posterior).',
   'pm', 13, 'publicado'),
  ('pm.smartlink.endereco_publico', '/dashboard/pm/smartlink', 'SmartLink', 'Endereço público',
   'Nada: é só leitura. É o endereço /p/bio/<endereço> que você vai colocar na bio das redes.',
   'Mostra, já montado, o link que o público usará para abrir a sua página.',
   '/p/bio/minha-agencia.',
   'A página pública está em liberação; o endereço já fica reservado pelo endereço que você escolheu.',
   'pm', 14, 'publicado')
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
