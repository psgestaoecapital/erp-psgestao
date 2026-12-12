-- Hub de Projetos · tela 321 (Diário de obra / RDO) · Relatório consolidado por período — FRONT (ajuda RD-95)
-- Requisito blueprint 676771d5 (ausente): "Relatório por visita e diário consolidado por período em PDF com a
-- marca da empresa..." Esta fatia entrega o diário CONSOLIDADO por período (só leitura, imprime/PDF pelo navegador)
-- na rota /dashboard/projetos/obras/[id]/rdo/consolidado. Nenhuma escrita nova; lê projetos_obra_rdo (RLS por empresa).
-- Esta migration entrega apenas a ajuda "?" (RD-95) do filtro de período e dos 3 indicadores do relatório.
-- ADITIVA e idempotente: só INSERT ... ON CONFLICT (chave) DO NOTHING em erp_ajuda_campo.
-- Nada alterado/removido; nenhum dado de cliente real é tocado.
-- Plano de volta:
--   DELETE FROM public.erp_ajuda_campo WHERE chave IN
--     ('projetos.obra_rdo.consolidado_periodo','projetos.obra_rdo.consolidado_dias',
--      'projetos.obra_rdo.consolidado_praticaveis','projetos.obra_rdo.consolidado_homem_dia');

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.obra_rdo.consolidado_periodo', '/dashboard/projetos/obras/[id]/rdo/consolidado', 'Diário consolidado', 'Período do relatório',
  'As datas inicial e final que o relatório vai cobrir. Começa mostrando todo o intervalo com diário; estreite para um período (ex.: a semana) usando as datas ou os atalhos Semana / 30 dias / Tudo.',
  'Montar o diário consolidado de um período para imprimir ou salvar em PDF e enviar ao cliente — só os dias dentro do período entram no relatório e nos indicadores.',
  '01/10/2026 a 24/10/2026', 'Inverter as datas (final antes da inicial): o relatório fica vazio. O campo final já não deixa escolher um dia anterior ao inicial.', 'hub_projetos', 1, 1, 'publicado'),
 ('projetos.obra_rdo.consolidado_dias', '/dashboard/projetos/obras/[id]/rdo/consolidado', 'Diário consolidado', 'Dias com registro',
  'Indicador de leitura: quantos dias de diário (RDO) existem dentro do período escolhido.',
  'Ver de relance quantos dias foram efetivamente registrados no período — sem contar dia a dia na lista.',
  '5', 'Confundir com dias corridos do período: aqui conta só os dias que têm diário lançado, não o calendário inteiro.', 'hub_projetos', 2, 1, 'publicado'),
 ('projetos.obra_rdo.consolidado_praticaveis', '/dashboard/projetos/obras/[id]/rdo/consolidado', 'Diário consolidado', 'Dias praticáveis',
  'Indicador de leitura: dos dias com registro no período, em quantos o diário marcou a obra como praticável (clima/condições permitiram trabalhar).',
  'Enxergar o quanto o período foi produtivo e justificar paradas por clima ao cliente, direto do diário.',
  '4 de 5', 'Achar que o restante foi feriado: "não praticável" é o dia registrado como improdutivo (ex.: chuva), não um dia sem diário.', 'hub_projetos', 3, 1, 'publicado'),
 ('projetos.obra_rdo.consolidado_homem_dia', '/dashboard/projetos/obras/[id]/rdo/consolidado', 'Diário consolidado', 'Homem-dia (efetivo)',
  'Indicador de leitura: a soma do efetivo (nº de trabalhadores) de todos os dias do período — a mão de obra total aplicada, em homem-dia.',
  'Dimensionar o esforço de mão de obra do período (homem-dia) para medição, produtividade e relatório ao cliente.',
  '18', 'Confundir com o número de pessoas: é a SOMA do efetivo de cada dia (um dia com 4 pessoas + outro com 5 = 9 homem-dia), não o total de trabalhadores distintos.', 'hub_projetos', 4, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
