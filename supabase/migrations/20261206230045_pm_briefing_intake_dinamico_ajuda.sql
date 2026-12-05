-- PM · Briefings (tela 9) · req 8c772726 "Formulário de intake dinâmico (lógica condicional) que cria briefing/job
-- e roteia ao responsável." — Fatia 1 (Code: desenvolvedor_5_g): ao escolher o tipo de serviço no briefing, o
-- formulário revela perguntas específicas daquele tipo (lógica condicional). Aditiva e idempotente: só semeia os
-- textos do "?" (RD-95) dos campos condicionais novos em erp_ajuda_campo (catálogo GLOBAL de ajuda, sem dono/RLS).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum) VALUES
  ('pm.briefing.intake_redes', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 40,
   'Redes', 'As redes sociais em que a peça vai ser publicada.',
   'Define onde o conteúdo será veiculado e orienta o formato de cada entrega.', 'Instagram, Facebook, LinkedIn',
   'Deixar em branco quando o cliente já disse quais redes usa.'),
  ('pm.briefing.intake_formato_social', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 41,
   'Formato', 'O formato da peça de social: feed, stories, reels ou carrossel.',
   'Cada formato tem medida e esforço diferentes; já entra no job para o time produzir certo.', 'Carrossel',
   'Escolher um formato que não combina com a rede (ex.: reels fora de vídeo).'),
  ('pm.briefing.intake_formato_peca', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 42,
   'Formato / medidas', 'O tamanho ou formato da peça de design (medidas ou proporção).',
   'Garante que a arte nasça na medida certa e evite retrabalho.', '1080x1080, A4, 1920x1080',
   'Informar só "grande" ou "pequeno" sem medida.'),
  ('pm.briefing.intake_uso', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 43,
   'Onde será usado', 'Se a peça é para meio digital, impresso ou ambos.',
   'Muda a resolução e o acabamento exigidos da arte.', 'Digital',
   'Pedir arte impressa sem informar o formato de corte.'),
  ('pm.briefing.intake_duracao', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 44,
   'Duração', 'A duração aproximada do vídeo.',
   'Orienta roteiro e edição e entra no job para o prazo de produção.', '15s, 30s, 1min',
   'Pedir "um vídeo" sem dizer a duração.'),
  ('pm.briefing.intake_orientacao', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 45,
   'Orientação', 'A orientação do vídeo: vertical, horizontal ou quadrado.',
   'Define o enquadramento conforme a rede onde o vídeo será publicado.', 'Vertical',
   'Produzir horizontal para uma rede que mostra só vertical.')
ON CONFLICT (chave) DO NOTHING;
