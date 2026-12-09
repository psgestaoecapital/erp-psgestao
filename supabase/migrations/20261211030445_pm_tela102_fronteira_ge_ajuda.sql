-- P&M · tela 102 · req 5d2e8128 (blueprint_tela_requisito 5d2e8128-fdb0-4b06-815e-3880d0100c17)
-- "tela mista separada entre P&M e GE — ref. mercado: Campanhas"
--
-- Fatia SÓ-TELA: a tela de Campanhas (/dashboard/pm/campanhas) passa a DIZER a fronteira — o que é da
-- P&M (produção: jobs, custo e resultado da agência) e o que fica na GE (faturamento ao cliente e
-- comissão). Evita o atrito de mercado de misturar campanha de produção com campanha comercial/
-- faturamento. Nenhuma regra nova, nenhum dado alterado. ADITIVO: só semeia a chave de ajuda do
-- indicador novo (RD-95 "?"). RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.campanhas.fronteira_ge', 'Fronteira P&M × GE',
  'O que é da P&M e o que é da GE',
  'Nada a preencher — é um lembrete da fronteira entre as duas áreas.',
  'Aqui ficam as campanhas de PRODUÇÃO da P&M: agrupam jobs e mostram o custo e o resultado da agência. O FATURAMENTO ao cliente e a COMISSÃO de cada campanha ficam na GE (contratos, títulos a receber e comissões). Por isso a "Receita ligada" desta tela é o valor dos jobs (produção), não o valor faturado ao cliente — veja o faturado na GE.',
  'Campanha "Lançamento de verão": aqui você vê 8 jobs, custo R$ 6.200 e resultado da agência; o boleto do cliente e a comissão do comercial estão na GE.',
  'Achar que a "Receita ligada" é o que foi faturado/recebido do cliente: isso está na GE, não nesta tela.',
  2, '/dashboard/pm/campanhas')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
