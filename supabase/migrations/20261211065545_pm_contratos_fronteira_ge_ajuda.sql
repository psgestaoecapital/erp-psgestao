-- P&M · Fees (tela 102/113, rota /dashboard/pm/contratos) · req 724550c6 (blueprint_tela_requisito)
-- "Dizer a fronteira P&M × GE na tela de Fees, no mesmo padrão de #8214/#8223."
--
-- Fatia SÓ-TELA: um aviso curto no topo da tela de Fees deixa claro que o FEE (contrato recorrente e a
-- cobrança ao cliente) é da Gestão Empresarial, e que a P&M acompanha a PRODUÇÃO do fee (briefing →
-- planejamento → jobs, contratado × realizado). Nenhuma regra nova, nenhum número muda, o dinheiro não se
-- move aqui. Esta migration só semeia a chave de ajuda "?" (RD-95) do aviso. ADITIVO/idempotente.
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.contratos.fronteira_ge', 'Fees',
  'O fee é da GE; a produção é da P&M',
  'Nada a preencher — é um aviso que explica onde cada coisa acontece.',
  'Evita confundir o fee com a produção que ele paga. O FEE (contrato recorrente) e a COBRANÇA ao cliente nascem e são faturados na Gestão Empresarial (GE). Nesta tela da P&M você acompanha a PRODUÇÃO de cada fee — Briefing, Planejamento do mês e Jobs, contratado × realizado por serviço. O MRR mostrado é o valor do contrato na GE (só leitura); esta tela não cobra nada.',
  'Para o cliente "Padaria do Zé" com fee de R$ 5.000/mês: o contrato e a nota saem na GE; aqui você vê se a produção do mês (briefing, jobs) está dentro do que foi contratado.',
  'Procurar nesta tela como emitir a cobrança ou a nota do fee: isso é na Gestão Empresarial. Aqui é só a produção.',
  3, '/dashboard/pm/contratos')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
