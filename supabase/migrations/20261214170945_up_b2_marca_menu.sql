-- UP-B2 (CEO 07/12, RD-106) — item de menu da tela "Configurações › Marca" (fatia 4).
-- A tela /dashboard/configuracoes/marca já existe (PRs #8938/#8939, merged) e é só da equipe PS
-- (fn_dev_painel_pode_ver). Faltava o acesso pelo menu: sem item, a entrega não conta (RD-96 item 3 —
-- "a tela aparece no menu do banco e em system_screens; entrega só conta se o usuário a enxerga").
-- Aditiva e idempotente: só acrescenta o módulo no catálogo e a tela em system_screens. Não toca dado
-- de cliente, não altera estrutura nem RLS. so_ps = true → só a equipe PS vê (mesma régua de
-- admin_ibpt_tabela / admin_conformidade_legal). Sem emoji como ícone (RD-106).

-- 1) module_catalog — item de menu, grupo Administração, logo após a Tabela IBPT (64) e antes do
--    Cumprimento legal (66). Visível só para a equipe PS (so_ps = true) em todas as verticais.
insert into public.module_catalog
  (id, nome, rota, grupo, subgrupo, icone, layer, ordem, ativo, is_shared, so_ps, so_demo,
   rbac_isento, vertical_specific, surface_in_groups, descricao)
values
  ('admin_marca_produto','Marca do produto','/dashboard/configuracoes/marca','admin','administracao','Image',
   null, 65, true, true, true, false, false, '{}'::text[],
   array['bpo','commerce','gestao_empresarial','hub','industrial','services','custeio_a','custeio_b']::text[],
   'Logo padrão do produto (equipe PS): enviar, pré-visualizar e remover o logo da marca usado no menu lateral e nas abas. Só equipe PS.')
on conflict (id) do update set
  nome = excluded.nome, rota = excluded.rota, grupo = excluded.grupo, subgrupo = excluded.subgrupo,
  icone = excluded.icone, ordem = excluded.ordem, ativo = excluded.ativo, is_shared = excluded.is_shared,
  so_ps = excluded.so_ps, surface_in_groups = excluded.surface_in_groups, descricao = excluded.descricao;

-- 2) system_screens — a entrega só conta se o usuário enxerga (RD-96).
insert into public.system_screens
  (id, rota, area, titulo, estado_real, auditavel_robo, auditada_ok, prioridade_monitoramento,
   descricao_funcional, rpcs_chamadas)
values
  ('admin_marca_produto','/dashboard/configuracoes/marca','admin','Marca do produto','pronto',
   true, false, 'media',
   'UP-B2: a equipe PS sobe o logo padrão do PRODUTO (bucket público global ''marca'', caminho fixo ''logo-ps''; escrita só da equipe PS por fn_dev_painel_pode_ver, leitura pública). A tela faz envio, prévia com cache-buster e remoção. Sem logo → logo PS padrão do repo. É aplicado no SidebarHeader e no favicon de todas as abas.',
   array['fn_dev_painel_pode_ver']::text[])
on conflict (id) do update set
  rota = excluded.rota, area = excluded.area, titulo = excluded.titulo, estado_real = excluded.estado_real,
  auditavel_robo = excluded.auditavel_robo, prioridade_monitoramento = excluded.prioridade_monitoramento,
  descricao_funcional = excluded.descricao_funcional, rpcs_chamadas = excluded.rpcs_chamadas;
