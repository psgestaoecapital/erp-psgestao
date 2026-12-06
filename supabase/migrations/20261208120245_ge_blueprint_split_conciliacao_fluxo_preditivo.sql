-- Gestão Empresarial — requisitos novos no blueprint vivo (Eng. Chefe 06/12).
-- Só os que ainda NÃO existem: Pix Automático (tela 417) e lançamento de despesa por
-- foto do comprovante (telas 191/195/234/411) já estão no blueprint, então ficam de fora.
-- Entram: (1) conciliação do split payment na baixa do recebimento e (2) fluxo de caixa
-- preditivo pelo histórico de atraso do cliente.
-- Aditivo e idempotente (WHERE NOT EXISTS). Nenhum dado de cliente é tocado. RD-96/RD-100.
INSERT INTO public.blueprint_tela_requisito
  (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, v.status_baseline
FROM (VALUES
  ('gestao_empresarial', 417, 'Ref. Brasil 30/11 · Pix Automático e Reforma Tributária', '/dashboard/financeiro/receber',
   'Na baixa de recebimento com split payment (IBS/CBS), o sistema concilia automaticamente o valor líquido recebido contra o título e mostra, separada, a parcela de imposto retida na liquidação.',
   'funcao', 'essencial', 'ausente'),
  ('gestao_empresarial', 414, 'Ref. global 30/11 · Caixa previsto e ações', '/dashboard/financeiro/fluxo-caixa',
   'Fluxo de caixa preditivo que ajusta a data provável de cada recebimento pelo histórico de atraso do próprio cliente.',
   'funcao', 'diferencial', 'ausente')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito b
  WHERE b.vertical = v.vertical AND b.tela_num = v.tela_num AND b.requisito = v.requisito
);
