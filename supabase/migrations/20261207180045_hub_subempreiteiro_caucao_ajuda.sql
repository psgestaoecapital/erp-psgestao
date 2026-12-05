-- Hub · Construção · Obras · Subempreiteiros (tela 121 req HB5 "Caução / retenção técnica"):
-- indicador só-leitura "Retenção acumulada (caução)" no painel de medições do subempreiteiro.
-- Soma o valor_retencao (já calculado pela RPC fn_obra_subempreiteiro_medicao_listar) das
-- medições APROVADAS — a caução que será devolvida ao término do contrato.
-- RD-95: a chave de ajuda do indicador. Migração ADITIVA e idempotente (só seed de ajuda;
-- nenhuma linha existente é tocada; nenhum movimento financeiro).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('projetos.subempreiteiro.caucao_acumulada','/dashboard/projetos/obras/[id]/subempreiteiros','Subempreiteiros','Retenção acumulada (caução)',
  'Indicador automático — você não digita. É a soma da retenção técnica retida em todas as medições APROVADAS deste contrato.',
  'Saber quanto está retido do subempreiteiro a título de caução (garantia de execução), valor que normalmente é devolvido ao término da obra. Ajuda no encerramento do contrato e na conferência do que ainda será pago.',
  'Duas medições aprovadas com 5% e 10% de retenção sobre R$ 30.000 e R$ 20.000 → caução acumulada de R$ 3.500,00.',
  'Confundir a caução com o imposto retido: INSS e ISS são recolhidos e não voltam; a retenção técnica (caução) é devolvida ao fim, conforme o contrato. Medições em rascunho ou canceladas não entram na soma.',
  'hub_projetos',26,'publicado'),
 ('projetos.subempreiteiro.impostos_acumulados','/dashboard/projetos/obras/[id]/subempreiteiros','Subempreiteiros','Impostos retidos (INSS + ISS)',
  'Indicador automático — você não digita. É a soma do INSS e do ISS retidos nas medições APROVADAS deste contrato.',
  'Saber quanto já foi retido de imposto do subempreiteiro (INSS e ISS), valor recolhido aos órgãos e que não volta ao prestador — diferente da caução, que é devolvida ao término.',
  'Duas medições aprovadas: INSS 11% e 3,5% + ISS 5% e 2% sobre R$ 30.000 e R$ 20.000 → INSS R$ 4.000,00 + ISS R$ 1.900,00 = R$ 5.900,00.',
  'Somar imposto com caução: são naturezas diferentes. Imposto é recolhido (não volta); caução é garantia devolvida ao fim. Rascunho e canceladas não entram.',
  'hub_projetos',27,'publicado')
ON CONFLICT (chave) DO NOTHING;
