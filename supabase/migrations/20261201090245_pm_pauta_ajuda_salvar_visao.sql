-- RD-95/RD-106 · P&M Pauta: ajuda "?" dos campos do modal "Salvar como visão".
-- A tela trocava window.prompt (nome) + window.confirm (compartilhar) por um modal (RD-106 — sem diálogo nativo).
-- O input de nome e a opção de compartilhamento são campos novos e exigem "?" (RD-95).
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.pauta.visao_nome',
   '/dashboard/pm/pauta',
   'Pauta · Salvar visão',
   'Nome da visão',
   'Dê um nome para o filtro atual. A visão guarda os filtros que você montou para reabrir depois com um clique.',
   'Evita refazer o mesmo filtro toda vez. A visão salva aparece na lista e pode ser aberta ou compartilhada por link.',
   'Ex.: Atrasados da equipe; Jobs do cliente X; Entregas da semana.',
   'Deixar o nome em branco: sem nome a visão não é salva.',
   'pm', 70, 'publicado'),
  ('pm.pauta.visao_compartilhar',
   '/dashboard/pm/pauta',
   'Pauta · Salvar visão',
   'Compartilhar com a equipe',
   'Marque para a visão ficar disponível para toda a equipe da empresa; desmarcado, a visão é só sua.',
   'Padroniza como a equipe enxerga a pauta: quem é da equipe abre o link e já cai na pauta filtrada.',
   'Ex.: marque para "Atrasados da equipe" que todos acompanham.',
   'Compartilhar sem querer: desmarque se a visão for pessoal. Só quem pode gerir vê esta opção.',
   'pm', 71, 'publicado')
ON CONFLICT (chave) DO NOTHING;
