-- Gestão Empresarial · Fiscal · radar RTC item 4 (nota de adiantamento) — fatia 2: o AVISO no financeiro.
-- Decreto 13.194/2026 art. 11 (vigente 02/12/2026) + Res. CGIBS 23/2026. O cálculo das pendências já existe em
-- fn_fiscal_nota_adiantamento_pendencias (fatia 1, #7705); esta migration é ADITIVA e IDEMPOTENTE e só:
--   1) registra a tela /dashboard/fiscal/notas-adiantamento em system_screens (para o usuário enxergá-la);
--   2) semeia os textos de ajuda "?" (RD-95) de cada indicador/coluna/filtro da tela.
-- Sem DDL de estrutura, sem alterar função/view/policy, sem tocar em dado de cliente. Só seed em tabelas de catálogo.

-- 1) Tela em system_screens (idempotente por rota)
INSERT INTO public.system_screens (rota, area, titulo, descricao_funcional, modulo, estado_real, auditavel_robo, prioridade_monitoramento)
SELECT '/dashboard/fiscal/notas-adiantamento', 'gestao_empresarial', 'Notas de adiantamento',
       'Aviso fiscal: recebimentos de sinal/entrada vinculados a pedido/contrato, recebidos antes do faturamento, que exigem a emissão da nota de adiantamento em até 5 dias (Decreto 13.194/2026 art. 11). Lista por empresa com prazo e situação (vencida/no prazo) e caminho para o recebível.',
       'fiscal', 'pronto', true, 'media'
WHERE NOT EXISTS (SELECT 1 FROM public.system_screens s WHERE s.rota = '/dashboard/fiscal/notas-adiantamento');

-- 2) Ajuda de campo "?" (RD-95) — idempotente por chave
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('fiscal.nota_adiantamento.tela','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento','Notas de adiantamento',
  'Tela de leitura: lista os recebimentos de sinal/entrada (baixados) que estão vinculados a um pedido ou contrato mas ainda não têm nota fiscal emitida.',
  'Quando o dinheiro entra antes do faturamento, a lei exige emitir a nota de adiantamento em até 5 dias. Aqui você vê quais estão pendentes e o prazo de cada uma, para não perder a data.',
  '1 pendência vencida · R$ 3.500,00 recebidos · prazo era 15/10.',
  'Ignorar o aviso: emitir a nota fora do prazo (Decreto 13.194/2026, art. 11) gera risco fiscal.',
  'gestao_empresarial',1,'publicado'),
 ('fiscal.nota_adiantamento.kpi_total','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Indicadores','Pendências',
  'Quantidade total de recebimentos que exigem nota de adiantamento nesta empresa.',
  'Dá o tamanho do que falta resolver: some vencidas + no prazo.',
  '1', 'Confundir com o nº de notas já emitidas — aqui são só as PENDENTES.','gestao_empresarial',2,'publicado'),
 ('fiscal.nota_adiantamento.kpi_vencidas','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Indicadores','Vencidas',
  'Pendências cujo prazo de emissão da nota já passou.',
  'É o que precisa de ação imediata — o prazo legal já expirou.',
  '1', 'Deixar vencer: a nota de adiantamento tem prazo de até 5 dias do recebimento.','gestao_empresarial',3,'publicado'),
 ('fiscal.nota_adiantamento.kpi_no_prazo','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Indicadores','No prazo',
  'Pendências que ainda estão dentro do prazo para emitir a nota.',
  'Mostra o que dá para resolver sem atraso.',
  '0', 'Adiar até virar vencida.','gestao_empresarial',4,'publicado'),
 ('fiscal.nota_adiantamento.kpi_valor','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Indicadores','Valor recebido',
  'Soma dos valores recebidos de todas as pendências listadas.',
  'Dimensiona o montante de adiantamentos que ainda não viraram nota.',
  'R$ 3.500,00', 'Comparar com o faturamento do mês — aqui é só o que foi recebido como sinal/entrada.','gestao_empresarial',5,'publicado'),
 ('fiscal.nota_adiantamento.filtro_situacao','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Filtro','Mostrar',
  'Escolha quais pendências ver: todas, só as vencidas ou só as que estão no prazo.',
  'Ajuda a focar primeiro nas vencidas (ação imediata).',
  'Só vencidas', 'Esquecer o filtro em "Só no prazo" e achar que não há vencidas.','gestao_empresarial',6,'publicado'),
 ('fiscal.nota_adiantamento.col_cliente','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Colunas','Cliente',
  'Cliente de quem o adiantamento foi recebido.',
  'Identifica para quem a nota de adiantamento deve ser emitida.',
  'Cliente do contrato', 'Confundir com o emitente (a nota é emitida pela sua empresa).','gestao_empresarial',7,'publicado'),
 ('fiscal.nota_adiantamento.col_descricao','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Colunas','Recebimento',
  'Descrição do recebível que gerou a pendência (o que foi recebido).',
  'Liga a pendência ao lançamento no contas a receber.',
  'Fee mensal — Ref. 10/2026', 'Procurar a nota por aqui: a emissão é no fluxo fiscal.','gestao_empresarial',8,'publicado'),
 ('fiscal.nota_adiantamento.col_valor','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Colunas','Valor recebido',
  'Valor efetivamente recebido (baixado) do sinal/entrada.',
  'É a base do adiantamento que precisa de nota.',
  'R$ 3.500,00', 'Usar o valor total do pedido em vez do valor recebido.','gestao_empresarial',9,'publicado'),
 ('fiscal.nota_adiantamento.col_recebido_em','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Colunas','Recebido em',
  'Data em que o recebimento foi baixado.',
  'A partir dela conta-se o prazo de 5 dias para emitir a nota.',
  '10/10/2026', 'Confundir com a data de competência do título.','gestao_empresarial',10,'publicado'),
 ('fiscal.nota_adiantamento.col_vinculo','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Colunas','Vínculo',
  'Origem do recebível: pedido ou contrato.',
  'Mostra por que o recebimento é um adiantamento (há um compromisso a faturar depois).',
  'Contrato', 'Achar que recebimento avulso (sem pedido/contrato) entra aqui — não entra.','gestao_empresarial',11,'publicado'),
 ('fiscal.nota_adiantamento.col_prazo','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Colunas','Emitir a nota até',
  'Data-limite para emitir a nota de adiantamento (recebimento + 5 dias, limitado ao 3º dia do período seguinte).',
  'É o prazo legal; depois dela a pendência fica vencida.',
  '15/10/2026', 'Ignorar o limite do 3º dia do mês seguinte quando o recebimento é no fim do mês.','gestao_empresarial',12,'publicado'),
 ('fiscal.nota_adiantamento.col_situacao','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Colunas','Situação',
  'Se a nota ainda está no prazo ou já venceu, com quantos dias faltam ou já passaram.',
  'Prioriza a ação: vencidas primeiro.',
  'Vencida há 51 dias', 'Tratar "no prazo" como resolvido — ainda falta emitir.','gestao_empresarial',13,'publicado'),
 ('fiscal.nota_adiantamento.col_link','/dashboard/fiscal/notas-adiantamento','Notas de adiantamento · Colunas','Recebível',
  'Atalho para o lançamento no contas a receber que originou a pendência.',
  'Leva direto ao recebível para conferir a baixa e seguir para a emissão.',
  'Ver no receber', 'Esperar emitir a nota por este link — ele só abre o recebível.','gestao_empresarial',14,'publicado')
ON CONFLICT (chave) DO NOTHING;
