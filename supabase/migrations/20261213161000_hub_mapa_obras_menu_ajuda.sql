-- Hub de Projetos · MAPA DE OBRAS (Comercial) — pedido do CEO em 11/12/2026, na Tryo Gessos: uma tela com todas as
-- obras da empresa no mapa e a fase de cada uma, para ver a expansão na região. Tela: /dashboard/projetos/mapa (lê
-- projetos_obras, erp_orcamentos e erp_crm_oportunidade pela RLS da empresa; nenhuma escrita).
-- ADITIVO e idempotente: (1) entrada no menu do Hub, subgrupo Comercial, logo depois de Oportunidades; (2) planos
-- iguais aos de Oportunidades; (3) registro em system_screens; (4) textos do "?" (RD-95). Sem tabela, função, policy
-- ou dado de cliente. Sem nome de sistema de terceiros (RD-100).

INSERT INTO public.module_catalog
  (id, nome, grupo, subgrupo, rota, ordem, ativo, legacy, icone, layer, is_shared,
   surface_in_groups, ramos_aplicaveis, so_ps, so_demo, dependencies, descricao)
VALUES
  ('projetos_mapa_obras', 'Mapa de obras', 'hub', 'projetos_comercial',
   '/dashboard/projetos/mapa', 109, true, false, 'Map', '2_svc', true,
   ARRAY['hub']::text[],
   ARRAY['hub_construtora','hub_prestadora','hub_escritorio']::text[],
   false, false, ARRAY[]::text[],
   'Mapa de todas as obras, orçamentos e oportunidades da empresa, com a fase de cada um (expansão na região).')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.plan_modules (plan_id, module_id)
SELECT p.plan_id, 'projetos_mapa_obras'
FROM (VALUES ('v15_hub_t1'), ('v15_hub_t2'), ('v15_hub_t3'), ('v15_hub_t4')) AS p(plan_id)
WHERE NOT EXISTS (SELECT 1 FROM public.plan_modules pm WHERE pm.plan_id = p.plan_id AND pm.module_id = 'projetos_mapa_obras');

INSERT INTO public.system_screens (area, rota, titulo, estado_real, auditavel_robo, rpcs_chamadas, views_consumidas, descricao_funcional, prioridade_monitoramento)
SELECT 'hub_projetos', '/dashboard/projetos/mapa', 'Hub de Projetos · Mapa de obras', 'pronto', true,
       ARRAY['fn_ajuda_campo_listar']::text[], ARRAY['projetos_obras','erp_orcamentos','erp_crm_oportunidade']::text[],
       'Mapa de todas as obras, orçamentos e oportunidades da empresa com a fase de cada um; posição pelo GPS gravado na obra, no orçamento ou na oportunidade; lista com filtro por fase, busca e pendências sem localização.',
       'alta'
WHERE NOT EXISTS (SELECT 1 FROM public.system_screens s WHERE s.rota = '/dashboard/projetos/mapa');

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/projetos/mapa', 'Mapa de obras', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('projetos.mapa.tela', 1, 'Mapa de obras', 'Não se preenche: a tela mostra no mapa todas as obras, orçamentos e oportunidades da empresa, cada um com a cor da fase.', 'Ver de relance onde a empresa atua, como está a carteira em cada fase e para onde está crescendo na região.', 'Na reunião comercial: filtre "Em orçamento" e veja em quais cidades estão as propostas abertas.', 'Obra sem GPS gravado não aparece no mapa (só na lista): grave a localização na oportunidade, no orçamento ou na obra.'),
  ('projetos.mapa.filtro_fase', 2, 'Fases', 'Toque nas fases para ligar ou desligar no mapa e na lista. O número ao lado é quantos existem em cada fase.', 'Separa o que ainda é negócio (oportunidade, orçamento) do que já é obra (aprovado, em execução, concluída).', 'Deixe só "Em execução" para ver onde as equipes estão hoje.', 'Desligar todas as fases deixa o mapa vazio — ligue ao menos uma.'),
  ('projetos.mapa.busca', 3, 'Buscar', 'Digite parte do nome da obra, do cliente ou da cidade.', 'Encontra rápido uma obra no mapa e na lista.', '"Chapecó" mostra só o que é de Chapecó.', 'A busca respeita as fases ligadas: se a fase da obra estiver desligada, ela não aparece.'),
  ('projetos.mapa.so_sem_local', 4, 'Só os sem localização', 'Marque para listar só o que ainda não tem GPS gravado.', 'Mostra a lista de trabalho para a equipe gravar a localização das obras que faltam.', 'Marque, abra cada item pelo "Abrir" e, na obra, toque em "Capturar localização da obra".', 'Gravar o GPS fora da obra (no escritório) coloca o ponto no lugar errado.'),
  ('projetos.mapa.kpi_total', 5, 'Obras e negócios ativos', 'Não se preenche: total de obras, orçamentos e oportunidades que não foram perdidos ou cancelados, e em quantas cidades.', 'Mostra o tamanho da carteira e o alcance regional da empresa.', '42 ativos em 9 cidades.', 'Cada empreendimento conta uma vez: a obra substitui o orçamento e a oportunidade que a geraram.'),
  ('projetos.mapa.kpi_em_orcamento', 6, 'Em oportunidade / orçamento', 'Não se preenche: soma do valor estimado das oportunidades e do total dos orçamentos ainda não aprovados.', 'Mostra quanto está em negociação.', 'R$ 380 mil em orçamentos abertos.', 'Orçamento sem valor (só PDF sem total) não soma.'),
  ('projetos.mapa.kpi_fechado', 7, 'Aprovado / em execução', 'Não se preenche: soma do total dos orçamentos aprovados e das obras em execução.', 'Mostra o volume já fechado e em andamento.', 'R$ 1,2 milhão aprovado ou em obra.', 'Obra sem orçamento de origem não tem valor para somar.'),
  ('projetos.mapa.kpi_sem_local', 8, 'Sem localização', 'Não se preenche: quantos ativos ainda não têm GPS gravado.', 'É a pendência para o mapa ficar completo.', '12 sem localização → marque "Só os sem localização" e grave o GPS de cada um.', 'Contar com o mapa completo enquanto este número não for zero.'),
  ('projetos.mapa.col_fase', 9, 'Fase', 'Não se preenche: oportunidade, em orçamento, aprovado, em execução, concluída ou perdida/cancelada.', 'Mesma cor do ponto no mapa.', 'Verde = em execução.', '—'),
  ('projetos.mapa.col_obra', 10, 'Obra / cliente', 'Não se preenche: nome da obra (ou número do orçamento, ou título da oportunidade) e o cliente.', 'Identifica o empreendimento.', 'ORC-2026-0049 · MARIA SILVA (cliente).', '—'),
  ('projetos.mapa.col_cidade', 11, 'Cidade', 'Não se preenche: cidade da obra informada no cadastro.', 'Agrupa a atuação por cidade.', 'CHAPECÓ/SC.', 'Cidade em branco: preencha o endereço da obra na oportunidade ou no orçamento.'),
  ('projetos.mapa.col_valor', 12, 'Valor', 'Não se preenche: total do orçamento (ou o estimado da oportunidade).', 'Dá o peso de cada ponto na carteira.', 'R$ 18.500.', '—'),
  ('projetos.mapa.col_local', 13, 'No mapa', 'Não se preenche: "Sim" quando há GPS gravado; "sem GPS" quando falta.', 'Mostra o que ainda não aparece no mapa.', 'sem GPS → abra e grave a localização.', '—'),
  ('projetos.mapa.col_abrir', 14, 'Abrir', 'Toque para abrir a obra, o orçamento ou a oportunidade.', 'Vai direto ao detalhe para agir.', 'Abrir → ficha da obra.', '—')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
