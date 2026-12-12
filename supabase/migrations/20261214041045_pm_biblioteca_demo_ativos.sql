-- req 34215aaf (tela 133, /dashboard/pm/biblioteca) · SÓ-DEMO
-- A biblioteca de ativos da DEMO P&M tinha só 2 fotos de 1 cliente, então a tela não
-- demonstrava "fotos, vídeos e artes aprovadas por cliente, com busca por descrição".
-- Esta seed acrescenta 3 peças de exemplo (1 vídeo, 1 arte, 1 foto) em 3 clientes diferentes
-- da própria DEMO, com descrições pesquisáveis e marcações (tags). Nenhuma estrutura muda.
--
-- Guarda SÓ-DEMO: toda escrita é da empresa DEMO P&M (b0700000-0000-4000-a000-000000000002)
-- e presa a jobs já existentes dessa empresa. Aditiva e idempotente (ids fixos + ON CONFLICT).
-- A migration não toca dado de cliente real.

INSERT INTO public.agency_job_peca_final
  (id, job_id, company_id, versao, titulo, descricao, link_nuvem, arquivo_nome, aprovado_por, aprovado_em, tags, feita_com_ia)
VALUES
  ('b0730133-0000-4000-a000-000000000001',
   'daeb427d-cd3c-4401-b4a8-b8a408e97481',          -- job "Reels — banho e tosa em 30 segundos" (Pet Amigo, DEMO)
   'b0700000-0000-4000-a000-000000000002', 1,
   'Reels — banho e tosa em 30 segundos',
   'Vídeo vertical de 30 s mostrando o antes e depois do banho e tosa, com trilha animada e selo do Pet Amigo.',
   'https://exemplo.demo/pet-amigo/reels-banho-tosa.mp4', 'reels-banho-tosa.mp4',
   'Marina (produção)', now() - interval '6 days',
   ARRAY['reels','vídeo','pet','banho e tosa'], false),

  ('b0730133-0000-4000-a000-000000000002',
   'e62a4a8a-cb86-4d5b-bfe5-e63a1026b893',          -- job "Folder — feira de ciências" (Escola Aprender, DEMO)
   'b0700000-0000-4000-a000-000000000002', 1,
   'Folder — feira de ciências',
   'Arte editorial do folder A4 da feira de ciências (Illustrator), com mapa das salas e horários das apresentações.',
   'https://exemplo.demo/escola-aprender/folder-feira-ciencias.ai', 'folder-feira-ciencias.ai',
   'Ana (atendimento)', now() - interval '9 days',
   ARRAY['folder','feira de ciências','impresso','editorial'], true),

  ('b0730133-0000-4000-a000-000000000003',
   '4f1d2e04-f5c4-48ad-9506-49254664694b',          -- job "Post — look do dia" (Moda Lume, DEMO)
   'b0700000-0000-4000-a000-000000000002', 1,
   'Post — look do dia',
   'Foto do look do dia em luz natural, fundo neutro, enquadramento vertical para o feed da Moda Lume.',
   'https://exemplo.demo/moda-lume/look-do-dia.jpg', 'look-do-dia.jpg',
   'Bruno (social)', now() - interval '3 days',
   ARRAY['moda','look do dia','feed','foto'], false)
ON CONFLICT (job_id, versao) DO NOTHING;
