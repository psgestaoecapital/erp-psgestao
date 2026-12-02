-- pm · tela 4 · propostas: RD-95 — chave de ajuda "?" do botão "Link de aceite do cliente"
-- Aditiva e idempotente. Semeia a chave usada por <AjudaCampo chave="pm.propostas.link_aceite_cliente" />
-- na tela /dashboard/pm/propostas (PR #7305). Não altera nenhuma chave existente nem dado de cliente.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.propostas.link_aceite_cliente',
   '/dashboard/pm/propostas',
   'Proposta',
   'Link de aceite do cliente',
   'Nada a preencher: é a ação de gerar um link público de aceite para o cliente desta proposta.',
   'Cria um link seguro que o cliente abre pelo celular, sem login, para revisar a proposta e confirmar o aceite. O sistema registra QUEM aceitou, QUANDO e de qual IP, com consentimento LGPD — serve como comprovação do "de acordo". O aceite não gera contrato nem cobrança sozinho: isso segue no fluxo interno da agência.',
   'Gere o link, copie e envie ao cliente por WhatsApp ou e-mail; quando ele confirmar, a tela mostra quem aceitou, a data/hora e o IP.',
   'Se a proposta estiver vencida ou já tratada, o link não permite o aceite — reenvie uma versão válida ou verifique o status antes.',
   'pm',
   18,
   1,
   'publicado')
on conflict (chave) do update set
  rota            = excluded.rota,
  grupo           = excluded.grupo,
  rotulo          = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher,
  para_que_serve  = excluded.para_que_serve,
  exemplo         = excluded.exemplo,
  erro_comum      = excluded.erro_comum,
  vertical        = excluded.vertical,
  ordem           = excluded.ordem,
  status          = excluded.status,
  atualizado_em   = now();
