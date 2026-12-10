-- P&M · Relatório de Documentos (tela 102, rota /dashboard/pm/relatorio-documentos) · req a2f624a1 (blueprint_tela_requisito)
-- "tela mista separada entre P&M e GE — ref. mercado: Relatório de documentos."
--
-- Fatia SÓ-TELA: um aviso curto no topo deixa claro que os valores de FEE e ORÇAMENTO são do DOCUMENTO
-- COMERCIAL (P&M), enquanto as colunas de REALIZADO (faturado/recebido) são LEITURA do financeiro da
-- Gestão Empresarial (GE). Nenhuma regra nova, nenhum número muda, o dinheiro não se move aqui. Esta
-- migration só semeia a chave de ajuda "?" (RD-95) do aviso. ADITIVO/idempotente.
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.relatorio_documentos.fronteira_ge', 'Relatório de documentos',
  'O documento é da P&M; o faturado/recebido é da GE',
  'Nada a preencher — é um aviso que explica onde cada coisa acontece.',
  'Evita confundir o valor do documento comercial com o realizado financeiro. Os valores de FEE e ORÇAMENTO vêm do documento comercial aqui na P&M. As colunas de REALIZADO (faturado e recebido) são LEITURA do financeiro da Gestão Empresarial (GE), pelo vínculo do evento/documento. Esta tela não fatura nem dá baixa.',
  'Para um orçamento de R$ 10.500 vinculado a um evento: o valor do orçamento aparece na coluna do documento; o quanto já foi faturado/recebido vem da GE, não é digitado aqui.',
  'Esperar que faturar ou baixar um recebimento aconteça nesta tela: isso é na Gestão Empresarial; aqui é só o relatório.',
  1, '/dashboard/pm/relatorio-documentos')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
