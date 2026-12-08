-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — cluster HB6 Orcamento/Custos/Portfolio
-- Telas Ref. mercado 190, 191, 192, 193, 194 (1 requisito essencial cada, nunca auditado). Esta migration
-- SO grava blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO
-- VIVOS (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  src/app/dashboard/projetos/obras/resultado/page.tsx: previsto x realizado, saldo orcado - realizado,
--    drilldown por item de escopo (fn_obra_escopo): orcamento -> contrato (valor_contratado = comprometido)
--    -> medicao -> custo; caixa mes a mes (fn_obra_caixa_mensal). Custo realizado = 4 fontes alocadas
--    (material, viagens, mao de obra apontada, custo fixo rateado) via v_obra_resultado_alocado.
--  src/app/dashboard/projetos/obras/[id]/custos/page.tsx: fn_obra_custo_listar/_lancar/_editar/_excluir;
--    ainda permite lancamento manual (nao so apropriacao automatica da GE).
--  src/app/dashboard/projetos/page.tsx: portfolio das obras com saude (obras_ativas, obras_atrasadas =
--    prazo, obras_estouro = custo, margem_prevista_pct = margem, obras_por_status, obras_andamento) de
--    v_obra_resultado e fn_obras_kpis. NAO ha mapa geografico.
--  src/app/dashboard/projetos/obras/[id]/cockpit: cockpit da obra.
--  NAO ha tabela/rotina de fotografia mensal (snapshot) do orcamento/previsao das obras.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- 190 HB6 Budget
  ('ad5cc3b0-c283-44e9-9d2c-87361d073930', 'parcial',
   'obras/resultado traz orcado (original) x comprometido (valor_contratado) x realizado (4 fontes alocadas) com saldo e drilldown por item de escopo (fn_obra_escopo). FALTA a PREVISAO ATE O FIM por metodos (EAC) e a FOTOGRAFIA MENSAL do orcamento (snapshot) — nao ha tabela/rotina de retrato mensal.'),
  -- 191 HB6 Direct Costs
  ('a0e37264-fca4-4102-b452-7ec567c3355b', 'parcial',
   'O custo realizado da obra vem alocado das 4 fontes (material, viagens, mao de obra apontada, custo fixo rateado) via v_obra_resultado_alocado, sem redigitar. FALTA a apropriacao automatica INTEGRAL do custo direto a partir da GE (titulos a pagar por obra): a tela de custos ainda permite lancamento manual (fn_obra_custo_lancar).'),
  -- 192 HB6 Home / Portfolio
  ('92357c12-1fba-4fbd-9e93-43e77f43d3a0', 'parcial',
   'src/app/dashboard/projetos/page.tsx mostra o portfolio das obras com saude: prazo (obras_atrasadas), custo (obras_estouro), margem (margem_prevista_pct), status e obras_andamento, de v_obra_resultado e fn_obras_kpis. FALTA o MAPA geografico das obras.'),
  -- 193 HB6 Project Overview
  ('71b8d150-cc69-48b9-a7ed-c0314a0c287b', 'parcial',
   'Existe o cockpit da obra (src/app/dashboard/projetos/obras/[id]/cockpit). FALTA o consolidado de ITENS EM ABERTO de todas as ferramentas com responsavel ("com quem esta a bola"), os riscos e o clima no cockpit.'),
  -- 194 HB6 Project Status Snapshots
  ('682d7114-2c20-4789-9cc0-a466b1e88e4b', 'ausente',
   'NAO existe fotografia mensal (snapshot) do orcamento e da previsao das obras: nao ha tabela nem rotina que congele o estado mensal para comparacao historica; obras/resultado mostra sempre o estado atual.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
