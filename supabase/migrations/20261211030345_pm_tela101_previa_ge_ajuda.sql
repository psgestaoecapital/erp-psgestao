-- P&M · tela 101 · req c984224f (blueprint_tela_requisito c984224f-a144-47ee-9d05-1ed8342e11e8)
-- "Evitar o atrito de mercado (Regra de faturamento escondida em configuração): a tela diz,
--  antes de aprovar, o que vai acontecer (gera título na GE? quando? quanto?)."
--
-- Fatia SÓ-TELA: a modal "Aprovar proposta" (/dashboard/pm/propostas) passa a mostrar, ANTES da
-- confirmação, o resumo do efeito na GE lido das regras que JÁ existem (fn_agency_proposta_aprovar):
-- qual pedido/título nasce (receita/a receber), valor do fee, periodicidade, dia e 1º vencimento,
-- nº de parcelas, vigência e a comissão prevista. Nenhuma regra nova, nenhum movimento de dinheiro.
-- Esta migration é ADITIVA: só semeia a chave de ajuda do indicador novo (RD-95 "?").
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.propostas.previa_ge', 'Aprovação',
  'O que acontece ao aprovar',
  'Confira este resumo antes de confirmar. Ele mostra o efeito da aprovação no financeiro da GE a partir dos valores que você preencheu acima (fee, vencimento, periodicidade, parcelas e comissão).',
  'A aprovação não lança o título direto: ela cria na GE um pedido de contrato de receita (status "solicitado"). O financeiro confirma esse pedido e é ele que gera os títulos a receber, com o valor, o vencimento e as parcelas mostrados aqui. A conta/boleto é definida pela GE no cadastro do contrato. Fee R$ 0 não gera contrato recorrente; só a comissão prevista, quando houver, é registrada.',
  'Fee de R$ 4.500,00 mensal · vencimento todo dia 10 · 1º em 10/01/2027 · 12 parcelas · comissão prevista de R$ 450,00.',
  'Confirmar sem olhar o resumo e descobrir depois que o vencimento ou o nº de parcelas ficou errado no financeiro.',
  25, '/dashboard/pm/propostas')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
