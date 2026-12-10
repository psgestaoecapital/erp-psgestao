-- P&M · Mídia / PI (tela 102/117, rota /dashboard/pm/midia) · req 2a8b05d7 (blueprint_tela_requisito)
-- "tela mista separada entre P&M e GE — ref. mercado: Mídia simplificada."
--
-- Fatia SÓ-TELA: um aviso curto no topo deixa claro que o PEDIDO DE INSERÇÃO (PI) é um documento da P&M,
-- enquanto o TÍTULO A PAGAR (veiculação/comissão) nasce e é quitado no financeiro da Gestão Empresarial (GE).
-- A coluna "Título a pagar (GE)" já é LEITURA do status real do título na GE. Nenhuma regra nova, nenhum
-- número muda, o dinheiro não se move aqui. Esta migration só semeia a chave de ajuda "?" (RD-95) do aviso.
-- ADITIVO/idempotente. RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.midia.fronteira_ge', 'Mídia (PI)',
  'O PI é da P&M; o título a pagar é da GE',
  'Nada a preencher — é um aviso que explica onde cada coisa acontece.',
  'Evita confundir o cadastro do pedido de inserção com o pagamento da mídia. O PI (veículo, praça, período e valores) é um documento comercial aqui na P&M. Ao autorizar o PI, o TÍTULO A PAGAR da veiculação nasce no financeiro da Gestão Empresarial (GE); a coluna "Título a pagar (GE)" é apenas a LEITURA do status desse título. Esta tela não paga nem dá baixa — pagar e dar baixa é na GE.',
  'Para um PI líquido de R$ 8.000 autorizado: o pedido aparece aqui na P&M; o título "A pagar" e, depois, "Pago" vêm da GE, não são lançados nesta tela.',
  'Esperar que autorizar o pagamento ou dar baixa no título aconteça nesta tela: isso é na Gestão Empresarial; aqui é só o pedido de inserção.',
  1, '/dashboard/pm/midia')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
