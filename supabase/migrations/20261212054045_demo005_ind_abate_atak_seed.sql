-- SÓ-DEMO · Indústria Modelo - DEMO (b0700000-…0005) · req 18293682 (tela 88 Painel de produção)
-- Semeia abate FICTÍCIO na camada neutra ind_abate_atak para o BI de Produção ter volume
-- demonstrável (Visão geral: cabeças, carcaça total, peso médio, rastreabilidade) com a
-- origem do número visível (fonte: v_ind_producao_abate). A DEMO 005 estava com 0 linhas,
-- então o Painel de produção caía no estado vazio e o indicador de volume não era provável.
--
-- Guarda SÓ-DEMO: toda escrita é no id da DEMO 005 e só roda se a empresa for is_demo.
-- Aditiva e idempotente (ON CONFLICT na chave natural uq_ind_abate_atak). Dado 100% fictício
-- (sem nada real — LGPD). peso_carcaca_total e arrobas são colunas GERADAS (não inseridas).
-- fn_demo_reset NÃO toca esta tabela, logo o seed persiste ao reset da DEMO.

INSERT INTO public.ind_abate_atak (
  company_id, cod_filial, chave_fato, seq_cabeca, num_lote, data_abate, datahora_registro,
  cod_produto, cod_camara, peso_carcaca1, peso_carcaca2, valor_arroba_pec, id_sisbov,
  rastreabilidade, imported_at)
SELECT
  'b0700000-0000-4000-a000-000000000005'::uuid,
  'DEMO-SST',
  'DEMO005-' || to_char(dia, 'YYYYMMDD') || '-' || s,
  s,
  1000 + d,
  dia,
  dia + time '07:30' + (s || ' minutes')::interval,
  'CARC-BOV',
  'C' || (1 + (s % 3)),
  round((115 + ((s * 7 + d * 3) % 30))::numeric, 1),   -- meia-carcaça 1 (kg)
  round((115 + ((s * 5 + d * 2) % 30))::numeric, 1),   -- meia-carcaça 2 (kg)
  305.00,                                              -- valor da arroba (R$)
  CASE WHEN s % 5 <> 0 THEN (76000000000000 + d * 1000 + s)::bigint ELSE NULL END,
  CASE WHEN s % 5 <> 0 THEN 'SISBOV' ELSE NULL END,
  now()
FROM (
  SELECT d, (CURRENT_DATE - d) AS dia
  FROM generate_series(0, 24) d
  WHERE extract(dow FROM (CURRENT_DATE - d)) <> 0       -- pula domingo (não abate)
) dias
CROSS JOIN LATERAL generate_series(1, 18 + (d % 7)) s   -- ~18–24 cabeças/dia
WHERE EXISTS (
  SELECT 1 FROM public.companies c
  WHERE c.id = 'b0700000-0000-4000-a000-000000000005' AND c.is_demo = true
)
ON CONFLICT (company_id, cod_filial, chave_fato, seq_cabeca) DO NOTHING;
