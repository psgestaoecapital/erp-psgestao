-- P&M · Tela 1 · Metas/OKRs da agência (req 57ada1ce) — MENU + system_screens + ajuda "?" + prova SÓ-DEMO
--
-- A fatia BANCO entregou na #8293 as tabelas agency_okr/agency_okr_kr e as 5 RPCs com guarda
-- (fn_pm_okr_listar/salvar/kr_salvar/excluir/kr_excluir). Esta migration acompanha a fatia TELA
-- (src/app/dashboard/pm/metas/page.tsx) e fecha o que falta para o usuário ENXERGAR e usar a tela:
--   1) MENU (module_catalog, RD-98) — a rota aparece no P&M, subgrupo "Painel da agência" (pm_bi).
--   2) system_screens (RD-98.3) — a tela fica auditável/selável.
--   3) ajuda "?" (erp_ajuda_campo, RD-95) — texto de cada campo/ação da tela.
--   4) PROVA na DEMO P&M (RD-38) — 1 objetivo com 3 resultados-chave (manual + jobs + horas),
--      para a barra de progresso nascer com número de verdade (jobs_concluidos=11, horas=94,07 em 2026-12).
--
-- 100% ADITIVA e IDEMPOTENTE: só INSERT ... ON CONFLICT; nenhuma rota/tabela/RPC renomeada. A semente
-- escreve APENAS na empresa DEMO (companies.is_demo = true, id b0700000-…-0002) — nada de cliente real.
-- RLS/escrita das tabelas já vêm da #8293; aqui só se insere linha de prova na própria DEMO.

-- ============================================================================
-- 1) MENU (module_catalog) — RD-98: a tela aparece no menu do P&M (Painel da agência).
-- ============================================================================
INSERT INTO module_catalog (id, nome, rota, grupo, subgrupo, icone, layer, ordem, ativo, is_shared, so_ps, so_demo, legacy, diferencial, rbac_isento, vertical_specific, descricao)
VALUES
  (
    'pm_metas',
    'Metas e OKRs',
    '/dashboard/pm/metas',
    'pm',
    'pm_bi',
    'Target',
    NULL,
    36,
    true, false, false, false, false, false, false,
    ARRAY['pm']::text[],
    'Metas da agência (OKRs): objetivos num período com resultados-chave mensuráveis. Cada resultado-chave tem um alvo e uma fonte de progresso — valor digitado, jobs concluídos ou horas apontadas no período —, então a meta atualiza sozinha com o trabalho.'
  )
ON CONFLICT (id) DO UPDATE SET
  nome = EXCLUDED.nome,
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  subgrupo = EXCLUDED.subgrupo,
  icone = EXCLUDED.icone,
  layer = EXCLUDED.layer,
  ordem = EXCLUDED.ordem,
  ativo = EXCLUDED.ativo,
  is_shared = EXCLUDED.is_shared,
  vertical_specific = EXCLUDED.vertical_specific,
  descricao = EXCLUDED.descricao;

-- ============================================================================
-- 2) system_screens (RD-98.3) — a tela fica auditável/selável.
-- ============================================================================
INSERT INTO system_screens (id, rota, area, titulo, estado_real, auditavel_robo, auditada_ok, prioridade_monitoramento, descricao_funcional, rpcs_chamadas)
VALUES
  (
    'pm_metas',
    '/dashboard/pm/metas',
    'pm',
    'P&M · Metas e OKRs',
    'pronto',
    true, false, 'media',
    'Metas/OKRs da agência (tela 1, req 57ada1ce): lista de objetivos por período; criar/editar/excluir objetivo e seus resultados-chave; cada resultado-chave mostra o progresso vivo (manual, jobs concluídos no período ou horas apontadas no período), com barra e percentual. Escrita só via RPCs com guarda de empresa; exclusão rastreável (soft-delete).',
    ARRAY['fn_pm_okr_listar','fn_pm_okr_salvar','fn_pm_okr_kr_salvar','fn_pm_okr_excluir','fn_pm_okr_kr_excluir']::text[]
  )
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota,
  area = EXCLUDED.area,
  titulo = EXCLUDED.titulo,
  estado_real = EXCLUDED.estado_real,
  auditavel_robo = EXCLUDED.auditavel_robo,
  descricao_funcional = EXCLUDED.descricao_funcional,
  rpcs_chamadas = EXCLUDED.rpcs_chamadas;

-- ============================================================================
-- 3) AJUDA "?" (erp_ajuda_campo, RD-95) — um texto por campo/ação da tela.
-- ============================================================================
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/pm/metas', 'pm', 'publicado'
FROM (VALUES
 ('pm.metas.titulo','Metas e OKRs','Metas e OKRs',
  'Nada a preencher aqui: esta é a tela de metas da agência. Crie objetivos e, dentro de cada um, os resultados-chave que medem o avanço.',
  'Reúne as metas do período num lugar só e mostra o progresso real, puxado do trabalho (jobs e horas) sem ninguém redigitar.',
  'Objetivo "Crescer a base recorrente" com 3 resultados-chave.',
  'Tratar como relatório fixo — aqui as metas são editáveis e o progresso é vivo.',1),
 ('pm.metas.objetivo','Metas e OKRs','Objetivo',
  'Dê um nome curto ao objetivo da agência para o período (o "O" do OKR).',
  'É o alvo maior que orienta os resultados-chave. Aparece como título do bloco.',
  'Crescer a base de clientes recorrentes',
  'Escrever uma tarefa do dia a dia em vez de uma meta do período.',2),
 ('pm.metas.descricao','Metas e OKRs','Descrição',
  'Opcional: explique por que esta meta importa agora.',
  'Dá contexto para o time entender a meta sem perguntar.',
  'Prioridade do trimestre para estabilizar o faturamento.',
  'Repetir o título em vez de explicar o porquê.',3),
 ('pm.metas.periodo_inicio','Metas e OKRs','Início do período',
  'A data em que a meta começa a valer.',
  'As fontes automáticas (jobs e horas) só contam o que acontece entre o início e o fim do período.',
  '01/12/2026',
  'Deixar em branco — sem período as fontes automáticas não têm o que somar.',4),
 ('pm.metas.periodo_fim','Metas e OKRs','Fim do período',
  'A data em que a meta termina. Não pode ser antes do início.',
  'Fecha a janela que as fontes automáticas usam para contar jobs e horas.',
  '31/12/2026',
  'Pôr um fim anterior ao início — o sistema recusa e explica.',5),
 ('pm.metas.responsavel','Metas e OKRs','Responsável',
  'Opcional: escolha quem conduz esta meta, entre os membros ativos da equipe.',
  'Deixa claro quem acompanha o objetivo. Não muda o cálculo do progresso.',
  'Ana (gestora de contas)',
  'Achar que escolher o responsável filtra os jobs — quem filtra é o cliente no resultado-chave.',6),
 ('pm.metas.kr','Metas e OKRs','Resultado-chave',
  'Dê um nome à medida que prova o avanço do objetivo (o "KR" do OKR).',
  'Cada resultado-chave vira uma barra de progresso dentro do objetivo.',
  'Fechar 15 jobs no mês',
  'Misturar duas medidas num só resultado-chave — crie um para cada.',7),
 ('pm.metas.fonte','Metas e OKRs','Como medir o progresso',
  'Escolha a fonte do avanço: "valor digitado" (você atualiza à mão) ou automática — "jobs concluídos" ou "horas apontadas" no período.',
  'Nas fontes automáticas o sistema lê o trabalho da própria agência dentro do período e atualiza o progresso sozinho.',
  'Jobs concluídos no período',
  'Escolher automática esperando um número que o sistema não registra — use "valor digitado" nesses casos.',8),
 ('pm.metas.alvo','Metas e OKRs','Meta (alvo)',
  'O número a atingir no período. Precisa ser maior que zero.',
  'É o 100% da barra de progresso: o avanço é o atual dividido pelo alvo.',
  '15',
  'Deixar zero ou vazio — sem alvo não dá para medir o avanço.',9),
 ('pm.metas.unidade','Metas e OKRs','Unidade',
  'Opcional: a unidade do alvo, para o número ficar claro na tela.',
  'Só rotula o valor exibido (ex.: 11 / 15 jobs). Não muda o cálculo.',
  'jobs, horas, R$',
  'Pôr uma unidade que não bate com a fonte (ex.: "R$" com "jobs concluídos").',10),
 ('pm.metas.valor_manual','Metas e OKRs','Valor atual',
  'Quanto já foi alcançado. Aparece só quando a fonte é "valor digitado"; você atualiza quando mudar.',
  'É o progresso atual do resultado-chave manual, comparado ao alvo.',
  '7',
  'Digitar o alvo aqui em vez do que já foi alcançado.',11),
 ('pm.metas.cliente','Metas e OKRs','Cliente (filtro do progresso)',
  'Opcional, só nas fontes automáticas: limite a contagem a um cliente. Em branco, conta todos.',
  'Permite uma meta por cliente (ex.: horas entregues só para a Marca X) usando o mesmo trabalho já registrado.',
  'Marca X',
  'Esperar que o filtro valha para a fonte "valor digitado" — ali não há cliente a filtrar.',12)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO UPDATE SET
  grupo = EXCLUDED.grupo,
  rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo,
  erro_comum = EXCLUDED.erro_comum,
  ordem = EXCLUDED.ordem,
  rota = EXCLUDED.rota,
  vertical = EXCLUDED.vertical,
  status = EXCLUDED.status;

-- ============================================================================
-- 4) PROVA NA DEMO P&M (RD-38) — 1 objetivo + 3 resultados-chave (manual, jobs, horas).
--    Escreve SÓ na empresa DEMO (is_demo = true). Ids fixos => ON CONFLICT reaplica sem duplicar.
--    Em 2026-12 a DEMO tem 11 jobs concluídos e 94,07 h apontadas => o progresso nasce vivo.
-- ============================================================================
INSERT INTO public.agency_okr (id, company_id, titulo, descricao, periodo_inicio, periodo_fim, criado_em, atualizado_em)
SELECT '57ada1ce-0000-4000-a000-000000000001'::uuid,
       'b0700000-0000-4000-a000-000000000002'::uuid,
       'Dezembro forte: entregar mais e crescer a base',
       'Meta de exemplo da DEMO para mostrar como o progresso dos resultados-chave atualiza com o trabalho.',
       DATE '2026-12-01', DATE '2026-12-31', now(), now()
WHERE EXISTS (SELECT 1 FROM public.companies c WHERE c.id = 'b0700000-0000-4000-a000-000000000002'::uuid AND c.is_demo = true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.agency_okr_kr (id, okr_id, company_id, titulo, fonte, alvo, valor_manual, unidade, ordem, criado_em)
SELECT v.id, '57ada1ce-0000-4000-a000-000000000001'::uuid, 'b0700000-0000-4000-a000-000000000002'::uuid,
       v.titulo, v.fonte, v.alvo, v.valor_manual, v.unidade, v.ordem, now()
FROM (VALUES
  ('57ada1ce-0000-4000-a000-0000000000a1'::uuid, 'Novos clientes recorrentes', 'manual',            12::numeric,  7::numeric, 'clientes', 1),
  ('57ada1ce-0000-4000-a000-0000000000a2'::uuid, 'Jobs concluídos no mês',      'jobs_concluidos',   15::numeric,  0::numeric, 'jobs',     2),
  ('57ada1ce-0000-4000-a000-0000000000a3'::uuid, 'Horas entregues no mês',      'horas_apontadas',  120::numeric,  0::numeric, 'h',        3)
) AS v(id, titulo, fonte, alvo, valor_manual, unidade, ordem)
WHERE EXISTS (
  SELECT 1 FROM public.agency_okr o
   WHERE o.id = '57ada1ce-0000-4000-a000-000000000001'::uuid
     AND o.company_id = 'b0700000-0000-4000-a000-000000000002'::uuid
)
ON CONFLICT (id) DO NOTHING;
