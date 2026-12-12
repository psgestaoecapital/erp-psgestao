-- Estilo ultra premium (CEO 12/12/2026 08:07): o seletor de cores do topo ganha 3 escolhas (barra lateral, tom do ouro,
-- paleta interna) com prévia da tela. Padrão da casa: Verde inglês · Ouro velho · Grafite e ouro.
-- Só textos de ajuda (RD-95) das escolhas novas. Aditiva e idempotente; não toca dado de cliente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, status)
VALUES
  ('configuracoes.estilo_barra', '/dashboard', 'Aparência', 'Cor da barra lateral',
   'Toque numa das cores para a barra do menu à esquerda.',
   'Muda só o seu painel: a barra do menu passa para a cor escolhida, com o item da tela atual marcado em ouro. Não muda nada para os outros usuários.',
   'Verde inglês (padrão), Grafite, Azul marinho, Café espresso…', 'Achar que muda os dados — muda só a cor da barra.', 10, 'publicado'),
  ('configuracoes.estilo_ouro', '/dashboard', 'Aparência', 'Tom do ouro',
   'Toque num dos tons de ouro.',
   'É a cor dos contornos das telas, do item marcado no menu, da linha da lista aberta e do botão principal.',
   'Ouro velho (padrão), Ouro clássico, Champanhe…', 'Esperar que mude o verde/amarelo/vermelho de situação — esses não mudam.', 11, 'publicado'),
  ('configuracoes.estilo_paleta', '/dashboard', 'Aparência', 'Paleta interna da tela',
   'Toque numa das paletas.',
   'Define as cores dos ícones dos indicadores, das etapas e das séries dos gráficos dentro das telas. O fundo continua branco.',
   'Grafite e ouro (padrão), Joias, Oceano…', 'Confundir com o semáforo: ok, atenção e problema continuam verde, amarelo e vermelho.', 12, 'publicado'),
  ('configuracoes.estilo_previa', '/dashboard', 'Aparência', 'Como fica a tela',
   'Nada a preencher — é a prévia.',
   'Mostra na hora como ficam a barra, o ouro e a paleta antes de você seguir trabalhando. A escolha já fica salva para você.',
   'Troque a barra e veja a prévia mudar.', 'Procurar um botão de salvar — a escolha salva sozinha.', 13, 'publicado')
ON CONFLICT (chave) DO NOTHING;
