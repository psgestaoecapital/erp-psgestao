-- Revenda de veículos — RENAVE (Res. CONTRAN 1.026/2026) e consignação.
-- (1) Registra a norma na trilha de conformidade legal (RD-107) — a RPC fn_conformidade_registrar
--     é guardada para equipe PS (auth.uid), então a semeadura reproduzível entra pela migration.
-- (2) Acrescenta os requisitos novos no blueprint vivo da vertical (RD-107 item 2).
-- Tudo aditivo e idempotente (WHERE NOT EXISTS). Nenhum dado de cliente é tocado.

-- (1) Norma na trilha de conformidade legal ------------------------------------------------
INSERT INTO public.erp_conformidade_legal
  (codigo, titulo, orgao, tipo, tema, publicado_em, vigencia, prazo_erp, fonte_url,
   resumo, o_que_o_erp_faz, verticais, modulos, prioridade, situacao)
SELECT
  'Res. CONTRAN 1.026/2026',
  'RENAVE obrigatório para escrituração eletrônica de entrada e saída de veículo na revenda',
  'CONTRAN / SENATRAN',
  'resolucao',
  'setorial',
  DATE '2026-07-01',
  DATE '2026-09-29',
  DATE '2026-12-20',
  'https://www.gov.br/transportes/pt-br/assuntos/transito',
  'RENAVE passa a ser o único meio eletrônico para escriturar a entrada e a saída de veículo novo ou usado na revenda (prazo de 90 dias a partir da publicação no DOU de 01/07/2026, já vencido; cronograma na Circular SENATRAN 2/2026). Exige entrada RENAVE por veículo (própria ou consignada) com protocolo, data e situação, saída RENAVE na venda e bloqueio da entrega sem a saída registrada.',
  'Hoje o ERP só tem o botão liga/desliga de RENAVE no perfil fiscal, o que induz a erro. Será substituído por RENAVE sempre obrigatório, com registro de entrada e saída por veículo, bloqueio da venda sem saída RENAVE e contrato de consignação conforme a Resolução.',
  ARRAY['revenda_veiculos']::text[],
  ARRAY['fiscal','estoque','vendas']::text[],
  'critica',
  'em_desenvolvimento'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_conformidade_legal e WHERE e.codigo = 'Res. CONTRAN 1.026/2026'
);

-- (2) Requisitos novos no blueprint da Revenda ---------------------------------------------
INSERT INTO public.blueprint_tela_requisito
  (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, v.status_baseline
FROM (VALUES
  ('revenda_veiculos', 11, 'Fiscal do usado', '/dashboard/revenda/fiscal',
   'RENAVE é sempre obrigatório para escriturar a entrada e a saída de veículo na revenda: no lugar do botão liga/desliga de RENAVE no perfil fiscal, a tela mostra a base legal (Res. CONTRAN 1.026/2026) e explica a obrigatoriedade.',
   'regra', 'essencial', 'ausente'),
  ('revenda_veiculos', 4, 'Ficha do veículo', '/dashboard/revenda/veiculo/[id]',
   'Entrada RENAVE por veículo (aquisição própria ou consignada) registra protocolo, data e situação do e-RENAVE.',
   'campo', 'essencial', 'ausente'),
  ('revenda_veiculos', 10, 'Venda e entrega', '/dashboard/revenda/vendas',
   'Saída RENAVE é registrada na venda do veículo, com protocolo, data e situação.',
   'campo', 'essencial', 'ausente'),
  ('revenda_veiculos', 10, 'Venda e entrega', '/dashboard/revenda/vendas',
   'A venda não avança para a situação entregue sem a saída RENAVE registrada; o bloqueio traz o ? explicando a exigência legal e como regularizar.',
   'guard', 'essencial', 'ausente'),
  ('revenda_veiculos', 4, 'Ficha do veículo', '/dashboard/revenda/veiculo/[id]',
   'Contrato de consignação com as partes, o veículo, as condições, o valor pretendido, o prazo, a remuneração da loja e as regras de cancelamento; o veículo consignado fica fora do patrimônio da loja.',
   'bloco', 'essencial', 'ausente'),
  ('revenda_veiculos', 15, 'CRM / O que comprar', '/dashboard/revenda/demanda',
   'Lead recebido pelo WhatsApp mostra o tempo de resposta e permite o resgate de lead frio.',
   'bloco', 'diferencial', 'ausente'),
  ('revenda_veiculos', 8, 'Precificação', '/dashboard/revenda/veiculo/[id]/precificacao',
   'Preço sugerido a partir dos dias em estoque, com giro alvo de 45 a 60 dias.',
   'funcao', 'diferencial', 'ausente'),
  ('revenda_veiculos', 14, 'Fotos e anúncio', '/dashboard/revenda/veiculo/[id]',
   'Exportar o estoque com fotos para os portais de anúncio.',
   'funcao', 'diferencial', 'ausente')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito b
  WHERE b.vertical = v.vertical AND b.tela_num = v.tela_num AND b.requisito = v.requisito
);
