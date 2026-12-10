-- P&M · chamado #14613 (agência piloto) — briefing EXATO dos 4 modelos padrão de job.
-- A #8286 publicou os 4 modelos de job (pm_modelo_pronto, tipo 'job') com um briefing de PARTIDA
-- genérico ("roteiro de partida"). O Eng. Chefe leu os 5 prints da agência no chamado 14613 e passou
-- o texto exato. Esta migration ATUALIZA o nome sugerido do título (conteudo.titulo), a peça
-- (conteudo.tipo) e o briefing (conteudo.descricao) dos 4 modelos padrão, pelo texto dos prints
-- (mantendo as marcações "( )"). No modelo 2 a numeração do print pula o 1 e o 6: renumerada 1..9
-- sem perder item. Nada de cliente; sem nome de terceiro (RD-100); social é plataforma, não ERP.
-- Idempotente (UPDATE por tipo+nome, re-rodar grava o mesmo valor); aditiva (nenhuma DDL, nenhum delete).

-- MODELO 1 — Externa — captação de foto e vídeo (peça: captação de foto e vídeo → 'video')
UPDATE public.pm_modelo_pronto
SET conteudo = jsonb_build_object(
  'tipo', 'video',
  'titulo', 'EXTERNA - HORÁRIO DATA CIDADE - Captação de reels e fotos',
  'descricao', $m1$1. SOBRE O CLIENTE:
a) Nome da Empresa/Marca;
b) Contato Principal (Nome e Telefone);
c) Setor de Atuação;
d) Redes Sociais e/ou Site;
e) Logotipo do cliente (link do drive).
2. SOBRE A CAPTAÇÃO:
f) Horário agendado com o cliente: início;
g) Local onde será realizado o job;
h) O que será captado? ( ) Fotos ( ) Vídeos em reels ( ) Outro - detalhar;
i) Roteiro do que será captado;
j) Prazo de entrega dos materiais.$m1$)
WHERE tipo = 'job' AND nome = 'Externa — captação de foto e vídeo';

-- MODELO 2 — Edição de vídeo (peça: Vídeo/Reels → 'video'); numeração renumerada 1..9
UPDATE public.pm_modelo_pronto
SET conteudo = jsonb_build_object(
  'tipo', 'video',
  'titulo', 'Editar (colocar reel ou vídeo) (tema) - publicar em (data de publicação)',
  'descricao', $m2$1. Material de Captação: ( ) Realizado pela agência ( ) Enviado pelo cliente (anexar link do drive).
2. Trilha Sonora: ( ) Anexo de música já escolhida; Referência de música.
3. Formato: ( ) Horizontal (institucional, Youtube) ( ) Vertical (Storie & Reels) ( ) Outro dimensão. Qual:
4. Duração: ( ) Até 15 seg. ( ) Até 30 seg. ( ) 60 seg. ( ) Mais que 60 seg. Quanto tempo:
5. Legendar o vídeo: ( ) SIM ( ) NÃO.
6. Referências.
7. Marca da empresa em PNG (caminho no servidor ou anexo).
8. Link redes sociais do cliente.
9. Roteiro ou orientações para edição:$m2$)
WHERE tipo = 'job' AND nome = 'Edição de vídeo';

-- MODELO 3 — Edição de fotos (peça: Tratamento de fotos → 'outro')
UPDATE public.pm_modelo_pronto
SET conteudo = jsonb_build_object(
  'tipo', 'outro',
  'titulo', 'Editar/tratar fotos - (prazo xx/xx)',
  'descricao', $m3$1. Origem das fotos: ( ) Fotos captadas pela agência ( ) Fotos enviadas pelo cliente (anexar link do drive).
2. Quantidade de fotos para edição: (coloque a quantidade de fotos).
3. Objetivo da edição: ( ) Post para redes sociais ( ) Campanha publicitária ( ) Site ( ) Material impresso ( ) Catálogo ( ) Uso institucional ( ) Outro.
4. Tipo de edição desejada: ( ) Ajustes básicos (cor, luz, contraste, nitidez) ( ) Tratamento profissional completo ( ) Recorte ( ) Remoção de fundo ( ) Inserção de fundo ( ) Inserção de logo ( ) Inserção de texto ( ) Padronização de layout ( ) Tratamento de pele / pessoas ( ) Remoção de objetos ( ) Outro.
5. Referência de estilo de edição: link ou descrição.$m3$)
WHERE tipo = 'job' AND nome = 'Edição de fotos';

-- MODELO 4 — Post de rede social (peça: Post redes sociais → 'post_rede_social')
-- Obs.: o print traz "tempo estimado 0:45"; o modelo (conteudo = {tipo,titulo,descricao}, via
-- fn_pm_job_modelo_salvar) não carrega tempo estimado, então ele não é gravado aqui — anotado ao
-- Eng. Chefe para decidir se vira campo do modelo numa fatia à parte.
UPDATE public.pm_modelo_pronto
SET conteudo = jsonb_build_object(
  'tipo', 'post_rede_social',
  'titulo', 'Feed e story - (tema do post) (xx/xx)',
  'descricao', $m4$Adaptar em formato de story: ( ) Sim ( ) Não.
Tem referência de criação: ( ) Sim, em anexo ( ) Não.
Será impulsionado: ( ) Sim ( ) Não.
SUGESTÕES GERAIS: descrever aqui — imaginei o post com isso, ou com aquilo; ou esse post tem o objetivo de…; ou esse post faz parte da campanha tal; ou usar o selo da campanha; ou só usar imagens de pessoas da empresa… (usar esse espaço para colocar as particularidades).
Texto da imagem: texto que deve conter na imagem — mencionar aqui se algum texto deve estar destacado, ou com uma fonte diferente, usar algum selo de campanha.
Texto de apoio: texto que irá ser a legenda do post.$m4$)
WHERE tipo = 'job' AND nome = 'Post de rede social';
