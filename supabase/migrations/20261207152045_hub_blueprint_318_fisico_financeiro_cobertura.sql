-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 318
-- "Fisico-financeiro, desembolso e caixa por obra" (rota /dashboard/projetos/obras/resultado).
-- Placar sem cobertura para 12 requisitos essenciais (status NULL). Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem
-- alterar requisito e sem tocar em dado de cliente. Apenas os 12 requisitos ESSENCIAIS sem cobertura.
--
-- Evidencia lida ao vivo (12/2026):
--  Tela: src/app/dashboard/projetos/obras/resultado/page.tsx (so leitura, escopo por empresa).
--  Fontes: v_obra_resultado (orcado/realizado/margem por obra), fn_obra_escopo (drilldown por item de EAP:
--    orcado x contratado x medido, pct_fisico) e fn_obra_caixa_mensal (SECURITY DEFINER, escopo por empresa
--    via get_user_company_ids): entrada = medicoes aprovadas + vendas; saida = 5 fontes de custo
--    (mao de obra, rateio, viagens, contas a pagar, material/CMV); saldo do mes e saldo acumulado.
--  NOVO desde a ultima auditoria (23-24/11): componente HistogramaDesembolso (desembolso mensal em R$),
--    lendo a MESMA fonte (fn_obra_caixa_mensal.saida) — por isso o requisito do histograma vira ATENDIDO.
--
--  Prova RD-38 na DEMO Construtora Modelo (company b0700000-0000-4000-a000-000000000006),
--    obra DEMO-FC-001 (5a016907-af97-4736-bea4-8057380f3966), via v_obra_resultado:
--      custo_previsto (orcado) = 304465,60 ; receita_material = 253940,40 ;
--      custo_material = 139667,22 ; custo_viagens = 2460,35 ; margem_realizada = 111812,83.
--    Caixa mensal (fontes diretas): mao de obra apontada 2026-10 = 46811,52 (confere com o baseline).
--
--  LACUNAS (ficam parcial/ausente): coluna PREVISTO no caixa (desembolso do cronograma); curva S temporal
--    (planejado/replanejado/realizado/medido/pago); desembolso previsto distribuido pelos meses da tarefa;
--    fisico-financeiro mensal por etapa; equipamentos e servicos como categoria propria de custo; pago
--    explicito, saldo nao comprometido e custo previsto final por obra; projetado/apropriado/ja pedido/a
--    pedir por item de EAP; emprestimo de dinheiro entre obras; versoes adaptadas dos MODOS.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO =====
  ('9ad0743a-3c94-49bd-89b9-2d1457908806', 'atendido',
   'Histograma de desembolso mensal em R$ (nao so em %): componente HistogramaDesembolso em /obras/resultado, uma barra por mes = saida (desembolso) do caixa da obra, lendo a MESMA fonte ja carregada (fn_obra_caixa_mensal.saida), sem consulta nova. Prova RD-38 DEMO-FC-001: saida material 2026-09 = 139667,22; mao de obra 2026-10 = 46811,52.'),
  -- ===== PARCIAIS =====
  ('d22f45f9-1e76-44cf-a7a7-e1a21098bf7a', 'parcial',
   'Caixa da obra mes a mes (fn_obra_caixa_mensal, SECURITY DEFINER por empresa): entrada = medicoes aprovadas + vendas; saida = 5 fontes (mao de obra, rateio, viagens, contas a pagar, material/CMV); saldo do mes e saldo acumulado. FALTA a coluna PREVISTO (desembolso do cronograma) — o codigo marca que chega numa fatia seguinte (onda D).'),
  ('d64c674c-f0cf-4372-987b-9cda45fd4862', 'parcial',
   'Previsto x realizado por obra (v_obra_resultado) e avanco fisico (pct_fisico de fn_obra_escopo). FALTA a curva S TEMPORAL (planejado x real ao longo dos meses) — hoje ha o fisico/financeiro acumulado, nao a serie no tempo.'),
  ('e8b0d994-46b8-48cf-889c-b975843a761d', 'parcial',
   'Custos separados por fonte no caixa mensal (fn_obra_caixa_mensal): custo_material, custo_mao_obra, custo_rateio, custo_viagens, custo_contas_pagar (material e MO separados; DEMO-FC-001 material 139667,22). FALTAM equipamentos e servicos como categoria PROPRIA em todos os totais e graficos.'),
  ('5be75e37-16bf-419d-9a2e-eecff843551c', 'parcial',
   'A tela e so leitura e serve o modo Construtora lendo a mesma fonte para qualquer perfil. FALTAM as versoes adaptadas dos MODOS Prestadora, Escritorio e Pessoa fisica (depende da governadora 328); nao ha logica de modo em /obras/resultado.'),
  ('39a551e4-a2c7-446f-91f4-396789c52628', 'parcial',
   'Drilldown por item de EAP (fn_obra_escopo): orcado (custo_unitario_previsto/valor_contratado) x contratado x medido (valor_medido, pct_fisico), item a item. FALTAM, por item: custo projetado (final), apropriado, ja pedido e ainda a pedir — para ver o estouro antes de comprar.'),
  ('37e6ca0d-0d04-4eee-a64f-354e28f2a385', 'parcial',
   'Por obra (v_obra_resultado, prova RD-38 DEMO-FC-001): orcado 304465,60 x realizado (material 139667,22 + viagens 2460,35 + MO/rateio/contas-a-pagar) x margem 111812,83; saldo de custo = orcado - realizado; a pagar = custo_contas_pagar; contratado no drilldown de escopo. FALTAM pago explicito, saldo nao comprometido e custo previsto final.'),
  ('fd902a27-e0c8-466e-ad2f-0347a84c675f', 'parcial',
   'Avanco financeiro (realizado x orcado, margem) e avanco fisico (pct_fisico de fn_obra_escopo) sao CALCULADOS e exibidos na tela de resultado da obra a partir de dado real. FALTA garantir o avanco fisico e o avanco financeiro SEMPRE preenchidos como indicador fixo no cabecalho da propria obra (onde a reuniao 20/11 relatou aparecerem em branco).'),
  -- ===== AUSENTES =====
  ('b1c3738a-68f5-44f1-8152-6872e5928724', 'ausente',
   'Nao ha curva S na tela: hoje existe apenas o histograma de desembolso mensal (R$) do caixa. FALTA a curva S com cinco linhas (planejado, replanejado, realizado fisico, medido e pago) ao longo do tempo.'),
  ('749f133c-222e-4df5-ab48-4b7b6b9b3270', 'ausente',
   'Nao ha calculo de desembolso PREVISTO por mes: nenhuma funcao distribui o custo de cada tarefa pelos meses da tarefa (proporcional aos dias uteis) somando por etapa e pela obra. O caixa mensal so tem o realizado; o previsto do cronograma ainda nao entra.'),
  ('0f582b57-684b-4182-a019-15ec989d2aef', 'ausente',
   'Nao ha registro de dinheiro de uma obra usado em outra (emprestimo/transferencia entre obras, com origem, destino, valor e data) nem o reflexo no caixa das duas: sem tabela nem fluxo proprio no Hub (busca no codigo/banco sem resultado para obra->obra).'),
  ('21d91c13-69ab-4d1e-92b6-cf93ea762d45', 'ausente',
   'Nao ha visao fisico-financeira mensal POR ETAPA em valor e em % (previsto, medido e realizado por etapa): o caixa mensal e por mes da obra inteira e o fisico/financeiro por item de EAP e acumulado, nao mes a mes por etapa.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
