-- P&M · tela 132 (Publicação · /dashboard/pm/planejamento) — "?" (RD-95) do campo "Link da publicação ao vivo",
-- que aparece ao marcar o post como Publicado (req b287bdb1, publicação multi-rede honesta, RD-42: link colado à
-- mão enquanto não há conexão oficial com a rede).
-- Aditiva e idempotente (upsert por chave). Sem dado de empresa.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.planejamento.link_publicado','/dashboard/pm/planejamento','Publicação','Link da publicação ao vivo',
   'Cole o endereço (URL) do post já publicado na rede social. É opcional: você pode marcar como publicado sem o link e colá-lo depois.',
   'Guardar onde o conteúdo foi ao ar para a equipe e o cliente conferirem a publicação com um clique. Enquanto não há conexão oficial com a rede, o link é colado à mão.',
   'https://www.instagram.com/p/ABC123/ — ao confirmar, o post vira Publicado e mostra "Ver publicação ao vivo".',
   'Colar o link do rascunho ou do editor em vez do post público: use o endereço que qualquer pessoa abre. O link precisa começar com http:// ou https://.',
   'pm',10,1,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, versao = EXCLUDED.versao, status = EXCLUDED.status;
