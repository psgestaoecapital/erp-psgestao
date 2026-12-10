-- RD-95 · tela 17 (P&M) · req 01cb4f46 · ficha do cliente (/dashboard/producao)
-- Grupo/segmentação na ficha do cliente: a aba "Grupos" das Configurações CRIA os grupos da carteira
-- (ex.: VIP, Varejo, Contrato anual); faltava CLASSIFICAR o cliente num grupo na ficha dele. Agora a ficha
-- tem o campo "Grupo" (agency_clientes.grupo_id) e, com isso, a carteira pode ser filtrada por grupo nas
-- telas que já leem o grupo (Pauta, Painel de Jobs). O campo ganha o "?" padrão da tela (RD-95).
-- Aditiva e idempotente (ON CONFLICT (chave) DO NOTHING) — não sobrescreve texto já publicado. Sem DDL.

INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.rota, v.chave, 'P&M', 'pm', v.ordem, v.rotulo, 'publicado', 1, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('/dashboard/producao','pm.cliente.grupo', 1, 'Grupo do cliente',
   'Escolha o grupo da carteira a que este cliente pertence, ou deixe "sem grupo". Os grupos são criados em Configurações › Grupos.',
   'Classifica o cliente num grupo/segmento (ex.: VIP, Varejo, Contrato anual) para filtrar a carteira e ver a produção por grupo na Pauta e no Painel de Jobs.',
   'VIP; Varejo; Contrato anual; ou "sem grupo" para um cliente avulso.',
   'Esperar criar o grupo aqui — o grupo é cadastrado em Configurações › Grupos; nesta ficha você só escolhe um dos grupos já existentes.'),
  ('/dashboard/producao','pm.clientes.filtro_grupo', 2, 'Filtrar por grupo',
   'Escolha um grupo para ver só os clientes daquele grupo da carteira; "Sem grupo" mostra os clientes ainda não classificados; "Todos os grupos" tira o filtro.',
   'Segmenta a carteira na tela para olhar um grupo de cada vez (ex.: só os clientes VIP).',
   'VIP (só os clientes do grupo VIP); Sem grupo (os não classificados).',
   'O filtro só aparece quando já existe algum grupo cadastrado em Configurações › Grupos.')
) AS v(rota, chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
ON CONFLICT (chave) DO NOTHING;
