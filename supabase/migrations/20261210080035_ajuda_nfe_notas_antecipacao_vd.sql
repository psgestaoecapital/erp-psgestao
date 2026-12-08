-- RD-107 · NT 2025.002 v1.60 (grupo VD, notas de antecipação de pagamento) · RD-95: "?" do campo "Notas de
-- adiantamento deste pedido" no card da NF-e do pedido (OTC). Norma: docs/fiscal/nt/NT_2025.002_v1.60_RTC_NF-e_IBS_CBS_IS.pdf
-- (leiaute VD01-VD03 pág. 35; regras VD01-10/VD03-05/10/20/30 pág. 87-88). Agente code-desenvolvedor-3 (faixa :35).
-- Só dado de ajuda (tabela global erp_ajuda_campo), aditivo e idempotente (ON CONFLICT DO NOTHING). RD-100 ok.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES (
  'otc.nfe.notas_antecipacao', 'NF-e do pedido', 'Notas de adiantamento deste pedido',
  'Só se o cliente pagou parte do pedido antes da entrega e você já emitiu a nota de adiantamento (nota de débito de pagamento antecipado). Cole a chave de acesso de 44 posições de cada uma, uma por linha. Sem adiantamento, deixe em branco.',
  'A partir de 14/12/2026 a nota da entrega pode informar as notas de adiantamento que ela abate (NT 2025.002 v1.60, grupo VD). O sistema confere a chave antes de emitir: formato, estado, mês, dígito e se é NF-e modelo 55.',
  '4226 1211 2223 3300 0181 5500 1000 0001 2311 2345 6785 (copiada do DANFE da nota de adiantamento).',
  'Colar a chave de uma nota de venda comum ou de um cupom (NFC-e): a SEFAZ recusa. Repetir a mesma chave duas vezes também é recusado.',
  5, '/dashboard/commerce/otc', 'comercio', 'publicado'
)
ON CONFLICT (chave) DO NOTHING;
