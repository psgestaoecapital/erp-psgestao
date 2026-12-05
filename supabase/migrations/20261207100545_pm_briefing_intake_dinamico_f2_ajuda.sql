-- PM · Briefings (tela 9) · req 8c772726 intake dinâmico — Fatia 2 (Code: desenvolvedor_5_g): estende a lógica
-- condicional aos tipos tráfego/anúncios, campanha e site/landing page. Aditiva e idempotente: só semeia os textos
-- do "?" (RD-95) dos campos condicionais novos em erp_ajuda_campo (catálogo GLOBAL de ajuda, sem dono/RLS).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum) VALUES
  ('pm.briefing.intake_objetivo_ads', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 46,
   'Objetivo', 'O objetivo da campanha de anúncios: alcance, engajamento, conversão ou leads.',
   'Orienta a estratégia de mídia e a métrica que o anúncio vai perseguir.', 'Conversão',
   'Escolher "alcance" quando o cliente quer, na verdade, vendas.'),
  ('pm.briefing.intake_plataformas_ads', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 47,
   'Plataformas', 'As plataformas de anúncio em que a campanha vai rodar.',
   'Define onde a verba será investida e o formato dos criativos.', 'Meta, Google, TikTok',
   'Deixar vago quando o cliente já definiu o canal.'),
  ('pm.briefing.intake_periodo_campanha', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 48,
   'Período', 'O intervalo de datas em que a campanha fica no ar.',
   'Dimensiona o cronograma de produção e as entregas do job.', '01/12 a 24/12',
   'Informar só o mês sem o dia de início e fim.'),
  ('pm.briefing.intake_canais_campanha', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 49,
   'Canais', 'Os canais em que a campanha será veiculada.',
   'Mostra o alcance da campanha e quais peças cada canal exige.', 'social, e-mail, loja',
   'Confundir canal (onde) com objetivo (para quê).'),
  ('pm.briefing.intake_paginas_site', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 50,
   'Número de páginas', 'Quantas páginas o site ou landing page terá.',
   'Dimensiona o esforço de produção e o prazo do job.', '1 (landing), 5',
   'Pedir "um site" sem dizer quantas páginas.'),
  ('pm.briefing.intake_dominio_site', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 51,
   'Domínio', 'O endereço (domínio) em que o site vai ficar disponível.',
   'Serve para configurar a publicação e eventuais integrações.', 'cliente.com.br',
   'Informar um domínio que ainda não foi registrado sem avisar.')
ON CONFLICT (chave) DO NOTHING;
