-- SÓ-DEMO · Indústria/frigorífico (tela 91 Painel CEO — Bovinos)
-- Carga de KPIs diários na empresa DEMO (b0700000-…0005) para o painel mostrar
-- números reais em Hoje/7 dias/Mês. Sem a carga o painel fica zerado mesmo com o
-- fix do company_id (PR do painel). Aditiva, idempotente e guardada por is_demo:
-- NUNCA escreve em empresa de cliente real.
--
-- Prova RD-38 (antes): 0 linhas de KPI na DEMO.
--   SELECT count(*) FROM ind_kpis_diarios k JOIN ind_unidades u ON u.id=k.unidade_id
--    WHERE u.company_id='b0700000-0000-4000-a000-000000000005'; -> 0

INSERT INTO ind_kpis_diarios (
  unidade_id, data, cabecas_dia, toneladas_dia, peso_medio_kg, rendimento_pct,
  oee_pct, custo_arroba, custo_kg_total, custo_mo_kg, cmv_pct, condenacao_pct,
  ph_medio, temp_camara, custo_condenacao, receita_dia, ebitda_dia, margem_pct
)
SELECT
  u.id,
  (CURRENT_DATE - g.d)::date                                    AS data,
  cab.cabecas                                                   AS cabecas_dia,
  ROUND((cab.cabecas * 280.0 / 1000.0)::numeric, 2)             AS toneladas_dia, -- carcaça ~280 kg/cab
  280.0                                                         AS peso_medio_kg,
  ROUND((53.5 + (g.d % 5) * 0.2)::numeric, 2)                   AS rendimento_pct,
  ROUND((80.0 + (g.d % 7) * 0.8)::numeric, 1)                   AS oee_pct,
  ROUND((298.0 + (g.d % 6) * 1.5)::numeric, 2)                  AS custo_arroba,
  ROUND((18.20 + (g.d % 4) * 0.12)::numeric, 2)                 AS custo_kg_total,
  ROUND((1.15 + (g.d % 3) * 0.03)::numeric, 2)                  AS custo_mo_kg,
  ROUND((77.0 + (g.d % 5) * 0.4)::numeric, 2)                   AS cmv_pct,
  ROUND((1.2 + (g.d % 4) * 0.15)::numeric, 2)                   AS condenacao_pct,
  ROUND((5.6 + (g.d % 3) * 0.05)::numeric, 2)                   AS ph_medio,
  ROUND((1.8 + (g.d % 3) * 0.2)::numeric, 1)                    AS temp_camara,
  ROUND((cab.cabecas * 280.0 * 22.0 * (1.2 + (g.d % 4) * 0.15) / 100.0)::numeric, 2) AS custo_condenacao,
  ROUND((cab.cabecas * 280.0 * 22.0)::numeric, 2)               AS receita_dia,     -- preço ~R$ 22/kg
  ROUND((cab.cabecas * 280.0 * 22.0 * (7.5 + (g.d % 5) * 0.4) / 100.0)::numeric, 2) AS ebitda_dia,
  ROUND((7.5 + (g.d % 5) * 0.4)::numeric, 2)                    AS margem_pct
FROM ind_unidades u
JOIN companies c ON c.id = u.company_id AND c.is_demo = true
CROSS JOIN generate_series(0, 29) AS g(d)
CROSS JOIN LATERAL (SELECT (460 + (g.d % 9) * 22)::int AS cabecas) cab
WHERE u.id = 'dede0005-0000-4000-a000-000000000001'  -- Planta Matriz — Abate (DEMO Indústria)
ON CONFLICT (unidade_id, data) DO NOTHING;
