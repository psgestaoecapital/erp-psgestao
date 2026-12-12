-- P&M · Rentabilidade por cliente (tela 102, rota /dashboard/pm/rentabilidade) · req b5eef5f7 (blueprint_tela_requisito)
-- "tela mista separada entre P&M e GE — ref. mercado: Rentabilidade cliente × hora."
--
-- Fatia SÓ-TELA: um aviso curto no topo da tela de Rentabilidade deixa claro que a RECEITA faturada e as
-- DESPESAS da empresa nascem e são lançadas na Gestão Empresarial (GE); aqui a P&M só LÊ esses números para
-- calcular a margem de cada cliente por hora. Nenhuma regra nova, nenhum número muda, o dinheiro não se move
-- aqui. Esta migration só semeia a chave de ajuda "?" (RD-95) do aviso. ADITIVO/idempotente.
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.rentab.fronteira_ge', 'Rentabilidade',
  'A receita e o custo vêm da GE; a margem por hora é da P&M',
  'Nada a preencher — é um aviso que explica onde cada coisa acontece.',
  'Evita confundir onde o dinheiro é lançado com onde a margem é analisada. A RECEITA faturada ao cliente e as DESPESAS da empresa nascem e são lançadas na Gestão Empresarial (GE). Nesta tela da P&M a margem de cada cliente é CALCULADA por leitura: receita menos o custo direto das horas apontadas e menos as despesas indiretas rateadas. Esta tela não fatura nem lança nada.',
  'Para o cliente "Padaria do Zé": a nota e os pagamentos de fornecedor saem na GE; aqui você vê a margem % do período — se a receita paga o custo das horas da equipe dedicadas a ele.',
  'Procurar nesta tela como emitir a nota ou registrar uma despesa: isso é na Gestão Empresarial. Aqui é só a análise da margem.',
  1, '/dashboard/pm/rentabilidade')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
