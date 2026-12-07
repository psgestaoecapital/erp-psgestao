-- pm · tela 124 (Cobrança · modo profissional liberal/solo) · req 3b85b6cb · ESTADO HONESTO (front-only)
-- A tela de Contratos (P&M) passa a MOSTRAR o estado real da assinatura eletrônica do contrato oficial vinculado
-- (lido de erp_contrato_assinatura_envio; sem envio = "assinatura não iniciada"). Nada de assinar aqui — a
-- assinatura acontece na tela do contrato oficial (GE). Esta migration é 100% ADITIVA: só a chave de ajuda "?"
-- do novo indicador (RD-95). Sem DDL de estrutura, sem função, sem toque em dado de cliente.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.contratos.assinatura_status', '/dashboard/pm/contratos', 'Contratos', 'Assinatura do contrato',
   'Nada a preencher: o selo mostra em que pé está a assinatura eletrônica do contrato oficial deste cliente.',
   'Acompanhar a assinatura sem sair da lista: "não iniciada" (ninguém foi convidado a assinar), "aguardando assinaturas", "cliente abriu o contrato", "assinado por todos" (com a data) ou "cancelada/vencida". A assinatura em si é feita na tela do contrato oficial (Gestão Empresarial).',
   'Enviou o contrato para o cliente assinar? Enquanto ele não assina o selo fica "Aguardando assinaturas"; quando todos assinam vira "Assinado por todos · 08/12/2026".',
   'Esperar o selo mudar sem ter enviado o contrato para assinatura — o selo só sai de "não iniciada" depois que a assinatura é iniciada no contrato oficial.',
   'pm', 54, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, status = excluded.status,
  atualizado_em = now();
