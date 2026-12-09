-- P&M · tela 101 · req 0a84bf80 (blueprint_tela_requisito 0a84bf80-6585-45bd-aa15-f1c9806d6da3)
-- "Evitar o atrito de mercado (Proposta mistura orçamento, ordem de produção, BV/honorário e
--  faturamento): na P&M o orçamento do job é produção; o que vira dinheiro dispara evento para a GE
--  (contrato, faturamento, comissão e repasse ficam na GE)."
--
-- Fatia SÓ-TELA: a tela Propostas · Orçamentos (/dashboard/pm/propostas) passa a dizer que a proposta é
-- o ORÇAMENTO DE PRODUÇÃO da P&M; o que vira dinheiro (contrato, faturamento, comissão, repasse) segue
-- para a GE na aprovação. Casa com a prévia do efeito na GE da modal de aprovação (req c984224f).
-- ADITIVO: só semeia a chave de ajuda do indicador novo (RD-95 "?"). Nenhuma regra nova, nenhum dado
-- alterado. RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.propostas.fronteira_ge', 'Fronteira P&M × GE',
  'A proposta é o orçamento de produção',
  'Nada a preencher — é o lembrete da fronteira entre produção (P&M) e faturamento (GE).',
  'Aqui você monta o orçamento dos jobs: é a PRODUÇÃO da P&M. O que vira dinheiro não mora nesta tela — ao APROVAR a proposta, nasce um pedido de contrato na GE e é lá que ficam o faturamento, a comissão e o repasse. Assim o orçamento de produção não se mistura com o financeiro do cliente.',
  'Proposta de R$ 12.000 em 4 jobs: aqui é o orçamento; ao aprovar, a GE cria o contrato, fatura o cliente e registra a comissão do comercial.',
  'Procurar o boleto/faturamento ou a comissão nesta tela: isso é da GE — aqui é só o orçamento de produção.',
  1, '/dashboard/pm/propostas')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
