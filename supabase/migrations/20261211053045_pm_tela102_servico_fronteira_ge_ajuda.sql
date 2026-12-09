-- P&M · tela 102 · req ae10a2b0 (blueprint_tela_requisito ae10a2b0)
-- "tela mista separada entre P&M e GE — ref. mercado: Item de serviço interno"
--
-- Fatia SÓ-TELA: o Catálogo de Serviços (/dashboard/pm/servicos) passa a DIZER a fronteira — o que é
-- PRODUÇÃO da P&M (tempo, equipe, entregáveis e etapas que o job herda) e o que vira DINHEIRO na GE
-- (faturamento ao cliente, títulos a receber e comissão). O "valor base" do serviço é só a referência
-- de preço da proposta; editar o serviço NÃO gera nem altera lançamento financeiro. Evita o atrito de
-- mercado de confundir o item de serviço (produção) com o item faturável (comercial/GE). Nenhuma regra
-- nova, nenhum dado alterado. ADITIVO: só semeia a chave de ajuda do aviso novo (RD-95 "?").
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.servico.fronteira_ge', 'Fronteira P&M × GE',
  'O que é produção (P&M) e o que vira dinheiro (GE)',
  'Nada a preencher — é um lembrete da fronteira entre as duas áreas.',
  'O Catálogo de Serviços descreve a PRODUÇÃO da P&M: tempo, equipe, entregáveis e as etapas que cada job herda. O "valor base" do serviço é apenas a referência de preço para montar a proposta. O FATURAMENTO ao cliente, os TÍTULOS A RECEBER e a COMISSÃO ficam na GE (contratos e financeiro). Por isso editar um serviço aqui não gera nem altera nenhum lançamento financeiro.',
  'Serviço "Social mensal": aqui você define 20h/mês, equipe de design e os entregáveis; o boleto do cliente e a comissão do comercial são lançados na GE quando a proposta é aprovada.',
  'Achar que mudar o "valor base" do serviço refatura o cliente ou mexe em contas a receber: isso é feito na GE, não neste cadastro.',
  3, '/dashboard/pm/servicos')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
