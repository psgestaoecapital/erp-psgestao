-- P&M · Mídia / PI (tela 117) · req cc482b87/2a8b05d7 — coluna "Título a pagar (GE)" na lista de PIs.
-- A fatia b (#6781) fez a autorização do PI gerar o título a pagar na GE, e a RPC fn_pm_pi_listar já devolve
-- situacao/pagar_id/pagar_status. Esta migration é SÓ o "?" (RD-95) da coluna nova — aditiva e idempotente,
-- sem tocar tabela, função, RLS nem dado de cliente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('pm.midia.pi.titulo_ge','/dashboard/pm/midia','PI','Título a pagar (GE)',
  'Situação do título a pagar que o PI gera na Gestão Empresarial quando é autorizado.',
  'Mostra, sem sair da Mídia, se o PI já virou conta a pagar do veículo e em que pé está o pagamento.',
  'A pagar; Pago; Cancelado.',
  'Esperar o título antes de autorizar o PI: o título só nasce na autorização.',
  'pm',17,'publicado')
ON CONFLICT (chave) DO NOTHING;
