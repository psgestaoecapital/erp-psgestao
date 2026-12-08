-- Hub · Construção · Obras (/dashboard/projetos/obras) · tela 317 req 82bb43cd:
-- "Calendário consolidado das obras da organização" (escopo 14).
-- Esta PR acrescenta a VISTA Calendário na lista de obras (linha do tempo por mês,
-- uma obra por linha, barra do início ao término previsto colorida pela situação e
-- preenchida pelo % de conclusão, com a marca de hoje). RD-95: a troca de vista e o
-- indicador ganham "?" com texto do banco.
-- Migração ADITIVA e idempotente (só seed de ajuda; nenhuma linha existente é tocada).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('projetos.obras.vista','/dashboard/projetos/obras','Filtro','Vista das obras',
  'Troca entre o Quadro (cartões por situação) e o Calendário (linha do tempo de todas as obras, mês a mês).',
  'Ver num só lugar quando cada obra começa e termina, onde elas se sobrepõem no ano e quais estão atrasadas em relação ao previsto.',
  'Calendário → jun/2026 a dez/2026, com a barra de cada obra no seu período.',
  'Achar que o Calendário mostra tarefas: ele mostra a obra inteira, do início ao término previsto. O cronograma de tarefas fica dentro de cada obra.',
  'projetos',316,'publicado'),
 ('projetos.obras.calendario','/dashboard/projetos/obras','Obras','Calendário consolidado',
  'Linha do tempo das obras da empresa: cada linha é uma obra; a barra vai do início ao término previsto (ou à conclusão) e o preenchimento é o % concluído.',
  'Enxergar a carteira de obras no tempo — picos de obras simultâneas, folgas e o que vence no mês — sem abrir uma a uma.',
  'Sala comercial – Horizonte: jun/2026 → out/2026 (concluída, 100%).',
  'Obra sem data de início ou de término previsto não entra na linha do tempo; ela aparece à parte, para você completar as datas.',
  'projetos',317,'publicado')
ON CONFLICT (chave) DO NOTHING;
