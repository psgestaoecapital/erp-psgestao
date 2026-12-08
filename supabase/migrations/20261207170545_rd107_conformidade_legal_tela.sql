-- RD-107 · Tela /dashboard/conformidade-legal (só equipe PS)
-- Migration aditiva/idempotente: ajuda RD-95 (chaves "?") + menu (so_ps) + system_screens.
-- Não cria estrutura de dado de cliente; não toca RLS de cliente.

-- =====================================================================
-- 1) Ajuda RD-95 — "?" de cada campo/filtro/indicador/ação da tela
-- =====================================================================
insert into public.erp_ajuda_campo
  (chave, rota, grupo, vertical, status, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
values
  ('conformidade.pagina','/dashboard/conformidade-legal','Cumprimento legal','nucleo','publicado',1,
   'Cumprimento legal',
   'Nesta tela a equipe PS acompanha cada norma/legislação que o ERP precisa cumprir, do aviso do radar até a prova de que foi cumprida.',
   'Centraliza a prova para fiscalização: quem viu a norma, quando, o que o ERP faz e em que PR foi implantado.',
   'NT 2026.006, EC 141/2026 (fim da 6x1), LGPD.',
   'Tratar a tela como lista de tarefas comuns: aqui o que vale é a trilha e o prazo legal.'),
  ('conformidade.kpi.total','/dashboard/conformidade-legal','Cumprimento legal · Indicadores','nucleo','publicado',2,
   'Total de normas',
   'Quantidade de normas acompanhadas pelo ERP (todas as situações).',
   'Dá a dimensão do radar legislativo em aberto e concluído.',
   '22',
   'Confundir total com pendências — veja "Críticas abertas" e "Vencidas".'),
  ('conformidade.kpi.criticas','/dashboard/conformidade-legal','Cumprimento legal · Indicadores','nucleo','publicado',3,
   'Críticas abertas',
   'Normas de prioridade crítica que ainda não foram implantadas/auditadas/cumpridas.',
   'É a fila que vem antes de tudo (RD-107): resolver primeiro.',
   '3',
   'Ignorar uma crítica por achar que "ainda tem prazo".'),
  ('conformidade.kpi.vencidas','/dashboard/conformidade-legal','Cumprimento legal · Indicadores','nucleo','publicado',4,
   'Vencidas',
   'Normas cujo prazo no ERP já passou e que ainda não foram concluídas.',
   'Risco imediato de descumprimento — precisa de ação ou de registro de "não se aplica".',
   '1',
   'Deixar vencer sem registrar o motivo na trilha.'),
  ('conformidade.kpi.implantada_sem_auditoria','/dashboard/conformidade-legal','Cumprimento legal · Indicadores','nucleo','publicado',5,
   'Implantadas sem auditoria',
   'Normas já implantadas em produção mas sem auditoria gravada que comprove o cumprimento.',
   'Só vira "cumprida" com prova; esta fila mostra o que falta auditar.',
   '4',
   'Considerar cumprida só porque a PR foi publicada — falta a prova.'),
  ('conformidade.kpi.cumpridas','/dashboard/conformidade-legal','Cumprimento legal · Indicadores','nucleo','publicado',6,
   'Cumpridas',
   'Normas com prova gravada de cumprimento (consulta, resultado, print, PR).',
   'Mostra o que já está seguro para apresentar a fiscalização.',
   '7',
   'Marcar cumprida sem evidência anexada na trilha.'),
  ('conformidade.filtro.vertical','/dashboard/conformidade-legal','Cumprimento legal · Filtros','nucleo','publicado',7,
   'Vertical',
   'Filtra as normas pela vertical afetada (P&M, Hub, GE, Indústria…).',
   'Foca o acompanhamento no produto que você cuida.',
   'pm',
   'Esquecer o filtro ligado e achar que faltam normas.'),
  ('conformidade.filtro.tema','/dashboard/conformidade-legal','Cumprimento legal · Filtros','nucleo','publicado',8,
   'Tema',
   'Filtra por tema da norma: fiscal, trabalhista, eSocial, NR, LGPD, financeiro, setorial.',
   'Agrupa o que é da mesma área para tratar junto.',
   'Fiscal',
   'Misturar temas quando o prazo de cada um é diferente.'),
  ('conformidade.filtro.situacao','/dashboard/conformidade-legal','Cumprimento legal · Filtros','nucleo','publicado',9,
   'Situação',
   'Filtra pela etapa atual da norma (divulgada, em análise, em desenvolvimento, implantada, cumprida…).',
   'Permite ver, por exemplo, só o que está "implantada" aguardando auditoria.',
   'Em revisão',
   'Confundir situação com prioridade.'),
  ('conformidade.filtro.prazo','/dashboard/conformidade-legal','Cumprimento legal · Filtros','nucleo','publicado',10,
   'Prazo',
   'Filtra por urgência do prazo: vencidas ou que vencem nos próximos 15 dias.',
   'Puxa para a frente o que corre risco de descumprimento.',
   'Vencidas',
   'Deixar sem filtro e perder uma que vence amanhã.'),
  ('conformidade.col.norma','/dashboard/conformidade-legal','Cumprimento legal · Lista','nucleo','publicado',11,
   'Norma',
   'Título da norma e seu código/órgão de origem.',
   'Identifica a legislação acompanhada.',
   'NFS-e NT 009 v1.02',
   'Procurar pelo número interno em vez do título.'),
  ('conformidade.col.tema','/dashboard/conformidade-legal','Cumprimento legal · Lista','nucleo','publicado',12,
   'Tema',
   'Área da norma (fiscal, trabalhista, eSocial, NR, LGPD…).',
   'Ajuda a rotear para quem cuida da área.',
   'Fiscal',
   'Classificar errado e mandar para a vertical errada.'),
  ('conformidade.col.prioridade','/dashboard/conformidade-legal','Cumprimento legal · Lista','nucleo','publicado',13,
   'Prioridade',
   'Grau de urgência da norma (crítica, alta, média, baixa).',
   'Crítica vem antes de tudo (RD-107).',
   'Crítica',
   'Baixar a prioridade para "desafogar" a fila.'),
  ('conformidade.col.prazo','/dashboard/conformidade-legal','Cumprimento legal · Lista','nucleo','publicado',14,
   'Prazo ERP',
   'Data-limite para o ERP estar em conformidade. Vermelho = vencido; laranja = vence em até 15 dias.',
   'É o relógio do cumprimento legal.',
   '14/12/2026',
   'Olhar só a vigência da norma e ignorar o prazo do ERP.'),
  ('conformidade.col.situacao','/dashboard/conformidade-legal','Cumprimento legal · Lista','nucleo','publicado',15,
   'Situação',
   'Etapa atual da norma, derivada da última etapa da trilha (não é digitada à mão).',
   'Mostra onde cada norma está no caminho até "cumprida".',
   'Implantada',
   'Tentar editar a situação direto — ela vem da trilha.'),
  ('conformidade.ficha','/dashboard/conformidade-legal','Cumprimento legal · Ficha','nucleo','publicado',16,
   'Ficha da norma',
   'Painel com os dados da norma, o que muda, o que o ERP faz e a linha do tempo completa.',
   'É o dossiê que se apresenta a um órgão fiscalizador.',
   'Ficha da NT 009',
   'Fechar a ficha sem conferir a linha do tempo.'),
  ('conformidade.ficha.linha_do_tempo','/dashboard/conformidade-legal','Cumprimento legal · Ficha','nucleo','publicado',17,
   'Linha do tempo',
   'Todos os eventos da norma em ordem: divulgação, análise, tarefa, desenvolvimento, revisão, implantação, auditorias.',
   'Prova rastreável: quem fez, quando e com qual evidência. Nada é apagado.',
   'Divulgação 04/12 → Implantação PR #7705',
   'Esperar poder apagar um evento — a trilha é só de inclusão.'),
  ('conformidade.acao.exportar','/dashboard/conformidade-legal','Cumprimento legal · Ficha','nucleo','publicado',18,
   'Exportar dossiê (PDF)',
   'Gera um PDF da ficha com a linha do tempo e as evidências, pela impressão do navegador.',
   'Documento pronto para anexar a uma resposta à fiscalização.',
   'Dossiê da EC 141/2026',
   'Exportar com a ficha incompleta (sem evidências anexadas).')
on conflict (chave) do nothing;

-- =====================================================================
-- 2) Menu (module_catalog) — entrada só para equipe PS (so_ps = true)
-- =====================================================================
insert into public.module_catalog
  (id, nome, rota, grupo, subgrupo, icone, layer, ordem, ativo, is_shared, so_ps, so_demo,
   rbac_isento, vertical_specific, surface_in_groups, descricao)
values
  ('admin_conformidade_legal','Cumprimento legal','/dashboard/conformidade-legal','admin','administracao','ShieldCheck',
   null, 66, true, true, true, false, false, '{}'::text[],
   array['bpo','commerce','gestao_empresarial','hub','industrial','services','custeio_a','custeio_b']::text[],
   'RD-107: acompanhamento de legislação de ponta a ponta com trilha para fiscalização. Só equipe PS.')
on conflict (id) do update set
  nome = excluded.nome, rota = excluded.rota, grupo = excluded.grupo, subgrupo = excluded.subgrupo,
  icone = excluded.icone, ordem = excluded.ordem, ativo = excluded.ativo, is_shared = excluded.is_shared,
  so_ps = excluded.so_ps, surface_in_groups = excluded.surface_in_groups, descricao = excluded.descricao;

-- =====================================================================
-- 3) system_screens — a entrega só conta se o usuário enxerga
-- =====================================================================
insert into public.system_screens
  (id, rota, area, titulo, estado_real, auditavel_robo, auditada_ok, prioridade_monitoramento,
   descricao_funcional, rpcs_chamadas)
values
  ('admin_conformidade_legal','/dashboard/conformidade-legal','admin','Cumprimento legal (RD-107)','pronto',
   true, false, 'alta',
   'RD-107: lista de normas (erp_conformidade_legal) com faixa de KPIs (total, críticas abertas, vencidas, implantadas sem auditoria, cumpridas), filtros por vertical/tema/situação/prazo, e ficha com a linha do tempo completa (erp_conformidade_legal_evento) e exportação de dossiê. Só equipe PS.',
   array['fn_dev_painel_pode_ver']::text[])
on conflict (id) do update set
  rota = excluded.rota, area = excluded.area, titulo = excluded.titulo, estado_real = excluded.estado_real,
  auditavel_robo = excluded.auditavel_robo, prioridade_monitoramento = excluded.prioridade_monitoramento,
  descricao_funcional = excluded.descricao_funcional, rpcs_chamadas = excluded.rpcs_chamadas;
