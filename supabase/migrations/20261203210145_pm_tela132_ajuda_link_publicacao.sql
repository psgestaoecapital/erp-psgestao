-- RD-95 · Tela 132 (Publicação): ajuda "?" do campo "Link da publicação".
-- O fluxo honesto de publicação (sem API oficial conectada — RD-42) deixa o usuário colar o link ao vivo ao marcar o
-- post como publicado. Esse campo é novo e exige "?" (RD-95); esta chave alimenta o AjudaCampo da tela de planejamento.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.planejamento.link_publicacao',
   '/dashboard/pm/planejamento',
   'Planejamento · Publicação',
   'Link da publicação',
   'Opcional. Depois de publicar na rede, cole aqui o endereço (URL) da publicação ao vivo. Precisa começar com http:// ou https://.',
   'Guarda o link real do post publicado para abrir direto do calendário e do planejamento. Enquanto não há conta da rede conectada, é o jeito honesto de registrar o que já saiu ao vivo.',
   'Ex.: https://www.instagram.com/p/XXXXXXXXXXX/',
   'Colar um texto que não é endereço: só vale link começando com http:// ou https://.',
   'pm', 60, 'publicado')
ON CONFLICT (chave) DO NOTHING;
