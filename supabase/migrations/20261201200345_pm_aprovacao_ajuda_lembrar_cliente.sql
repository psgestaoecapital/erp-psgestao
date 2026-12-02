-- RD-95 (CEO 08/10): "?" da ação "Lembrar cliente" na tela Aprovação do cliente (P&M) · /dashboard/pm/aprovacao.
-- PRIORIDADE 04/06 (fatia c): a lista passa a oferecer um lembrete pronto (texto com o link de aprovação) para o
-- gestor copiar no WhatsApp ou abrir no e-mail do cliente — sem cron novo, sem envio automático.
-- Aditivo: só texto novo em erp_ajuda_campo (sem tabela, sem RLS, sem dado de cliente). Idempotente (ON CONFLICT chave).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/aprovacao', 'pm', 'publicado'
FROM (VALUES
 ('pm.aprovacao.lembrar', 'Aprovação · Ações', 'Lembrar cliente',
  'Nada a preencher. Clique em Lembrar cliente para montar um lembrete pronto, já com o link de aprovação, e copie no WhatsApp ou abra no e-mail do cliente. Se o job ainda não tiver link, o botão gera o link na hora.',
  'Agiliza a cobrança do OK sem digitar nada: o texto já vem com o nome do job e o link de aprovação, para o cliente abrir, conferir e aprovar pelo celular. Não envia sozinho — você escolhe quando e por onde mandar.',
  'Job parado há dois dias → Lembrar cliente → Copiar lembrete → colar na conversa do WhatsApp do cliente.',
  'Esperar o lembrete sair sozinho: aqui ele é só montado e copiado/aberto por você; o envio automático só entra depois, com decisão do CEO.',
  5)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
