-- RD-95: "?" no seletor de empresa do cabeçalho do Workspace · Produção & Marketing (/dashboard/producao).
-- Ao retrofitar a tela para o kit (PaginaPremium + FaixaKpi, RD-106), o seletor de empresa passa a ser um campo
-- novo/alterado e precisa do "?" (gate check-ajuda-campo-telas-alteradas). Explica que a troca filtra TODOS os
-- dados da tela pela empresa escolhida.
-- Aditivo: só INSERT de texto (ON CONFLICT (chave) DO NOTHING), nunca altera dado de cliente.
-- Code: desenvolvedor_4_g (faixa de segundos :45–:54).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES (
  'pm.jobs.empresa', 'Jobs', 'Empresa',
  'Escolha a empresa (agência) cujos jobs, clientes, kanban e horas você quer ver e editar nesta tela.',
  'Todos os números e listas do Workspace — KPIs, kanban, lista de jobs, clientes e timesheet — são filtrados pela empresa selecionada aqui. Trocar a empresa recarrega a tela com os dados dela.',
  'Selecionar "Agência (P&M) - DEMO" para ver os jobs e as horas dessa agência no mês.',
  'Estranhar que os números zeraram depois de trocar a empresa: a tela sempre mostra só a empresa escolhida; volte ao seletor e confira qual está ativa.',
  0, '/dashboard/producao', 'pm', 'publicado'
)
ON CONFLICT (chave) DO NOTHING;
