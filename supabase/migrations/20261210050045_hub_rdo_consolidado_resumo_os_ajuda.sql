-- Hub de Projetos · tela 321 (Diário de obra / RDO) · Relatório consolidado por período — FRONT (ajuda RD-95)
-- Requisito blueprint 55677f26 (ausente): "Relatório ... lista as equipes e fornecedores envolvidos ...". Esta fatia
-- entrega o bloco "Resumo por serviço (OS)" no diário consolidado por período (só leitura, imprime/PDF pelo navegador)
-- na rota /dashboard/projetos/obras/[id]/rdo/consolidado: por serviço (OS) do período, dias com registro, homem-dia e
-- quantidade executada. Nenhuma escrita nova; agrega projetos_obra_rdo já carregado (RLS por empresa).
-- Esta migration entrega apenas a ajuda "?" (RD-95) do novo indicador.
-- ADITIVA e idempotente: só INSERT ... ON CONFLICT (chave) DO NOTHING em erp_ajuda_campo.
-- Nada alterado/removido; nenhum dado de cliente real é tocado.
-- Plano de volta:
--   DELETE FROM public.erp_ajuda_campo WHERE chave = 'projetos.obra_rdo.consolidado_resumo_os';

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.obra_rdo.consolidado_resumo_os', '/dashboard/projetos/obras/[id]/rdo/consolidado', 'Diário consolidado', 'Resumo por serviço (OS)',
  'Indicador de leitura: para cada serviço (OS) que teve diário no período, mostra os dias com registro, o homem-dia (soma do efetivo) e a quantidade executada somada.',
  'Ver de relance, no relatório ao cliente, quais serviços andaram no período e o esforço de cada um — sem percorrer o diário dia a dia.',
  'OSO-0002 · Montagem do forro: 3 dias · 10 homem-dia · 100 executado',
  'Somar quantidade de serviços diferentes: a quantidade executada é somada por OS (cada serviço na sua unidade, como m²), nunca entre OS distintas.',
  'hub_projetos', 5, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
