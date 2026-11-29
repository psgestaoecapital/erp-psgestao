-- P&M · Briefing a partir da conversa (PRIORIDADE 03/07): "?" (RD-95) da ação "Montar a partir da conversa".
-- Aditivo, idempotente. rota /dashboard/pm/briefings.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('pm.briefing.da_conversa','/dashboard/pm/briefings','Briefings · Ações','Montar a partir da conversa','Cole a conversa com o cliente (WhatsApp, e-mail ou transcrição).','A IA preenche objetivo, público, peças, prazo e referências e lista o que falta perguntar — você confere e edita antes de salvar.','Mensagens trocadas fechando uma campanha de Dia das Crianças.','Esperar a IA inventar o que não está na conversa — o que faltar aparece em "o que falta perguntar". O texto colado não é guardado.','pm',15,'publicado')
ON CONFLICT (chave) DO NOTHING;
