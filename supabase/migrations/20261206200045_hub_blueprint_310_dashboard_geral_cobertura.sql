-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 310 "Dashboard geral (abertura do Hub)".
-- O placar estava SEM NENHUMA cobertura (11 requisitos essenciais com status NULL). Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar
-- requisito e sem tocar em dado de cliente. Apenas os 11 requisitos ESSENCIAIS da rota /dashboard/projetos.
--
-- Evidencia lida ao vivo (12/2026) em src/app/dashboard/projetos/page.tsx (rota /dashboard/projetos):
--  Fontes: v_projetos_resumo_empresa (pagar/receber abertos, reuso da GE), fn_obras_kpis (obras por situacao),
--  v_obra_resultado (receita/custo previsto x realizado, margem), projetos_obras (avanco fisico pct_conclusao,
--  obras atrasadas por data_prevista_fim, estouro de custo), erp_crm_oportunidade (funil/valor),
--  erp_orcamentos (propostas e orcamentos parados >7d), projetos_obra_revisao (aprovacoes pendentes),
--  erp_agendamento origem_modulo='comercial' (compromissos 7d e atrasados, RD-26).
--  Prova RD-38 na DEMO Construtora Modelo (b0700000-...0006): obras em andamento = 5 (projetos_obras) e
--  funil em aberto = R$ 956.000,00 (sum valor_estimado de erp_crm_oportunidade), mesmos numeros da tela.
--  Blocos presentes: Ferramentas de Gestao (sem numeracao), Indicadores, PARA HOJE (bloco do dia),
--  Obras por situacao, Obras em andamento com Cockpit (drill-down tela 329), Novidades e Config de BDI ao fim.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDOS =====
  ('c8da1f90-24d2-4782-a945-76ce68ab12a2', 'atendido',
   'Secao "Ferramentas de Gestao" (SectionLabel) com o array PASSOS SEM numeracao 1-2-3: atalhos para Funil de oportunidades (/projetos/oportunidades), Obras (/projetos/obras) e Resultado por obra (/projetos/obras/resultado), mais Agenda e Plano de acao; o grid comporta novos atalhos. page.tsx linhas 63-68 e 519-528.'),
  ('b6d79134-f049-4414-ae85-1ec8878a49b7', 'atendido',
   'Bloco "PARA HOJE" com compromissos dos proximos 7 dias e compromissos atrasados (erp_agendamento origem_modulo=comercial, RD-26), aprovacoes pendentes (projetos_obra_revisao status=solicitada) e orcamentos enviados sem retorno ha >7 dias (erp_orcamentos status=enviado). Cada card acionavel com "?" (RD-95) e estado calmo (RD-98). page.tsx linhas 300-356.'),
  ('d4f358fd-a8bf-433b-abbd-d24b43d11d48', 'atendido',
   'Secao "Novidades do Hub" com mt-16 (curta e no FIM da pagina) e secao "Configuracao da empresa" ao fim com o botao "Configurar BDI" — o BDI saiu do topo. page.tsx linhas 532-562.'),
  -- ===== PARCIAIS (capacidade existe; falta completar o escopo) =====
  ('9d709332-b984-4178-a128-177b7d42ed0f', 'parcial',
   'Bloco "Obras por situacao" (em_andamento/pausada/concluida/cancelada via fn_obras_kpis), alerta de obras atrasadas (projetos_obras.data_prevista_fim vencida) e de obras com gasto acima do previsto (custo realizado > custo previsto, v_obra_resultado), e lista "Obras em andamento" com avanco fisico (pct_conclusao) e financeiro (margem realizada). FALTA a situacao "pos-obra" como categoria propria no bloco.'),
  ('476e4b6e-ed67-48b2-a618-4da0515f24cf', 'parcial',
   'Bloco financeiro reaproveita a consulta da GE sem painel paralelo: "Contas a pagar abertas" e "Contas a receber abertas" de v_projetos_resumo_empresa, com links para /dashboard/financeiro/pagar e /receber. FALTAM os demais recortes pedidos: caixa e bancos, vencidos, receitas x despesas e fluxo de caixa (todos devem vir das mesmas consultas da GE).'),
  ('639092cc-477d-42de-9df3-5120fdef2524', 'parcial',
   'O Hub abre nesta rota /dashboard/projetos (dashboard geral) com os indicadores ja na primeira dobra. FALTA renomear o titulo/ item lateral do topo para "Dashboard geral" (hoje o H1 e "Projetos - <empresa>"; o nome do item de menu e governado pelo banco/menu, fora desta tela).'),
  ('7e148b97-6ff8-48a9-b94c-49b14454363d', 'parcial',
   'A lista "Obras em andamento" tem acesso direto ao painel individual de cada obra (link Cockpit -> /dashboard/projetos/obras/[id]/cockpit, tela 329). FALTA o bloco consolidado de pendencias documentais, financeiras e operacionais das obras no proprio Dashboard geral.'),
  ('40768547-51f2-429e-9043-ccd5be121783', 'parcial',
   'Todo indicador e clicavel e abre a tela/lista correspondente (KpiPrincipal/KpiSecundario com href de drill-down; funil e obras por situacao tambem) e o que aparece respeita empresa/permissoes (todas as consultas filtram company_id, RLS por empresa). FALTA o filtro por periodo e por obra no proprio Dashboard geral.'),
  -- ===== AUSENTES =====
  ('0de9c1e1-7a93-449e-8e5d-9ab45fb4f6d7', 'ausente',
   'Nao ha filtros do Dashboard geral por cliente, responsavel, localizacao, situacao e periodo, e a lista de obras nao expoe orcamento, despesas e valor comprometido por obra (hoje mostra receita/custo previsto, realizado e margem). Nenhum controle de filtro na page.tsx.'),
  ('b76c5b51-8ceb-4707-b5f3-459250595900', 'ausente',
   'Nao ha selecao/adaptacao por MODO de uso (Construtora / Prestadora / Escritorio / Pessoa fisica). A tela mostra o mesmo conteudo para todos, sem a versao reduzida de Pessoa fisica. Nenhuma logica de modo/perfil na page.tsx (depende da tela governadora 328).'),
  ('2e163b3b-ad41-4d52-b45b-d2b70209f21c', 'ausente',
   'Nao existe o painel gerencial do dia com compras em andamento por situacao (solicitada, cotando, aprovada, entregue) nem contas a pagar e a receber de hoje e da semana recortadas por obra. O bloco financeiro atual traz so o total de pagar/receber abertos da empresa, sem recorte diario nem por obra.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
