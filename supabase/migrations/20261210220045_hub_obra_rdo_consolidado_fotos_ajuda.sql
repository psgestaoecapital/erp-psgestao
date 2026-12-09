-- Hub · Diário de Obra (RDO) · Relatório consolidado por período (blueprint tela 321, req 887660bf).
-- ADITIVA e idempotente: só cadastra a chave de ajuda "?" (RD-95) do NOVO indicador "Fotos no período" da tela
-- /dashboard/projetos/obras/[id]/rdo/consolidado. As fotos de cada dia reusam a chave já existente
-- projetos.os_obra.rdo_fotos (tela de OS). Nenhuma escrita em dado de cliente; nenhuma estrutura alterada.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.obra_rdo.consolidado_fotos', '/dashboard/projetos/obras/[id]/rdo/consolidado', 'Diário consolidado', 'Fotos no período',
  'Quantas fotos os diários do período somam; cada dia abaixo mostra as fotos daquele registro, em ordem de data (galeria cronológica).',
  'Ter, de relance, o registro visual da obra no período para o relatório ao cliente — a evolução dia a dia por serviço (OS).',
  '3 fotos no período (2 no dia 05/11 e 1 no dia 07/11)',
  'Achar que não há fotos porque o período escolhido não cobre os dias em que elas foram lançadas — use "Tudo" para ver todas.',
  'hub_projetos', 6, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, atualizado_em = now();
