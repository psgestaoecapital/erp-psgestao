-- P&M · Mídia / PI (tela 117) · req cc482b87/2a8b05d7 — SÓ-DEMO: 2 PIs na empresa DEMO da P&M.
-- A DEMO P&M (b0700000-0000-4000-a000-000000000002) tinha agency_pi = 0, então a tela de Mídia aparecia sempre
-- vazia — impossível provar a lista, a coluna "Título a pagar (GE)" e as próximas fatias (cancelar, comprovante,
-- export CENP-Meios). Semeia 2 PIs em RASCUNHO (não autorizados: nenhum título a pagar é gerado, nada toca o
-- financeiro de cliente real).
--
-- Guardas de segurança:
--  * escreve SÓ na DEMO: o INSERT ... SELECT só roda se a empresa for is_demo = true (dupla trava: id da DEMO +
--    companies.is_demo). Em qualquer outro banco/empresa não insere nada.
--  * idempotente: ids determinísticos + ON CONFLICT (id) DO NOTHING.
--  * cliente/campanha são os da própria DEMO (dados sintéticos do bot), não dado de cliente real.
INSERT INTO public.agency_pi
  (id, company_id, numero, veiculo, praca, formato, periodo_inicio, periodo_fim,
   valor_bruto, valor_desconto, valor_comissao, valor_liquido, cliente_id, campanha_id, observacao, situacao)
SELECT v.id, v.company_id, v.numero, v.veiculo, v.praca, v.formato, v.periodo_inicio, v.periodo_fim,
       v.valor_bruto, v.valor_desconto, v.valor_comissao, v.valor_liquido, v.cliente_id, v.campanha_id, v.observacao, v.situacao
FROM (
  VALUES
    ('b0d10000-0000-4000-a000-0000000000a1'::uuid, 'b0700000-0000-4000-a000-000000000002'::uuid,
     'PI-0001', 'Rádio Cidade FM', 'São Paulo', 'Spot 30"',
     DATE '2026-12-01', DATE '2026-12-31',
     10000::numeric, 2000::numeric, 1600::numeric, 8000::numeric,
     '849c2360-501e-4e62-b4d9-879531a5d0ab'::uuid, 'b0cafe00-0000-4000-a000-000000000c19'::uuid,
     'Negociação com bônus de 2 inserções.', 'rascunho'),
    ('b0d10000-0000-4000-a000-0000000000a2'::uuid, 'b0700000-0000-4000-a000-000000000002'::uuid,
     'PI-0002', 'Portal Fitness Brasil', 'São Paulo', 'Banner 300x250',
     DATE '2026-12-05', DATE '2027-01-05',
     6000::numeric, 600::numeric, 1080::numeric, 5400::numeric,
     '849c2360-501e-4e62-b4d9-879531a5d0ab'::uuid, 'b0cafe00-0000-4000-a000-000000000c18'::uuid,
     'Veiculação mensal, faturar em 1 parcela.', 'rascunho')
) AS v(id, company_id, numero, veiculo, praca, formato, periodo_inicio, periodo_fim,
       valor_bruto, valor_desconto, valor_comissao, valor_liquido, cliente_id, campanha_id, observacao, situacao)
WHERE EXISTS (
  SELECT 1 FROM public.companies c
   WHERE c.id = 'b0700000-0000-4000-a000-000000000002'::uuid AND c.is_demo = true
)
ON CONFLICT (id) DO NOTHING;
