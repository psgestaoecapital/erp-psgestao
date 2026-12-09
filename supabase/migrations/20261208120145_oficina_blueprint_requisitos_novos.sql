-- Oficina — requisitos novos no blueprint vivo (RD-107 item 3 / Eng. Chefe 06/12).
-- Aditivo e idempotente (WHERE NOT EXISTS). Requisito em 1 frase verificável, desenho PS
-- (RD-96), sem nome de concorrente (RD-100). Nenhum dado de cliente é tocado.
INSERT INTO public.blueprint_tela_requisito
  (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, v.status_baseline
FROM (VALUES
  ('oficina', 3, 'Aprovação / Orçamento', '/dashboard/oficina/aprovacao',
   'Orçamento ou laudo com fotos é enviado por WhatsApp e aprovado pelo cliente por link, inclusive a aprovação adicional de itens que surgem durante o serviço.',
   'funcao', 'essencial', 'ausente'),
  ('oficina', 13, 'Pós-venda', '/dashboard/oficina/pos-venda',
   'Lembrete de revisão periódica gerado a partir do histórico de serviços da placa.',
   'funcao', 'diferencial', 'ausente'),
  ('oficina', 9, 'Consulta de estoque', '/dashboard/oficina/consulta-estoque',
   'Entrada de peças no estoque a partir do XML da NF-e de compra.',
   'funcao', 'diferencial', 'ausente'),
  ('oficina', 31, 'Consulta técnica — Peças', '—',
   'Consulta de catálogo de peças por veículo.',
   'funcao', 'diferencial', 'ausente')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito b
  WHERE b.vertical = v.vertical AND b.tela_num = v.tela_num AND b.requisito = v.requisito
);
