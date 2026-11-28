-- Hub §329 (cockpit / prontuário da obra): ajuda de campo ("?") do bloco "Equipe da obra".
-- Só texto novo, aditivo e idempotente (RD-97): nenhuma linha existente é alterada.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('projetos.cockpit.equipe_obra', '/dashboard/projetos/obras/[id]/cockpit', 'Cockpit da obra', 'Equipe da obra',
   'Nada a preencher: o sistema reúne as pessoas que tiveram horas apontadas nesta obra (apontamentos de mão de obra ligados à obra, por colaborador).',
   'Mostra, sem sair do cockpit, quem trabalhou na obra, quantas horas cada pessoa lançou e quanto custou essa mão de obra — para o gestor ver quem está alocado e abrir "Lançar horas" para o detalhe.',
   'João da Silva — 32,0 h · R$ 1.280,00.',
   'Estranhar a lista vazia: a pessoa só aparece aqui depois que há horas lançadas na obra COM o colaborador escolhido; apontamento sem colaborador (membro) não entra — nesse caso use "Lançar horas" e escolha a pessoa.',
   'projetos', 919)
ON CONFLICT (chave) DO NOTHING;
