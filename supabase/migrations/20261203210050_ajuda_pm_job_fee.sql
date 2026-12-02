-- P&M · tela 113 (Z1 · e65d58a6) · RD-95
-- Semeia a ajuda "?" do seletor de fee no formulário de job (/dashboard/producao),
-- usado pelo aviso "job de fee nasce do planejamento". Aditiva e idempotente.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.job.fee', '/dashboard/producao', 'Job', 'Fee (contrato)',
   'Escolha o fee (contrato recorrente) do cliente, se este job for de um fee.',
   'O job de um fee nasce do Planejamento do mês (a partir do fee), não aqui — assim ele conta contra o escopo contratado. Este campo só sinaliza a origem.',
   'Fee recorrente · R$ 3.500/mês.',
   'Criar o job do fee direto aqui: o certo é gerar o mês no Planejamento do fee e usar "Gerar job" em cada post.',
   'pm', 50, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
