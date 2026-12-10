-- SÓ-DEMO · Indústria Modelo - DEMO (b0700000-…0005) · req 73f94585 (tela 83 Apontamento hora a hora)
-- A tela /dashboard/produtividade/apontamento confronta o PRODUZIDO por posto e hora com a
-- CAPACIDADE do posto e mostra produtividade % e ociosidade % com semáforo. A DEMO 005 estava
-- com 0 apontamentos e nenhum posto com capacidade_hora, então a tela caía no estado vazio e o
-- confronto (o valor da tela) não era provável para a Frioeste.
--
-- Este seed, 100% fictício (sem nada real — LGPD), faz duas coisas, as duas guardadas SÓ-DEMO
-- (só escreve no id da DEMO 005 e só se companies.is_demo = true):
--   1) define capacidade_hora (cb/h) em 6 postos da Linha de Abate — SÓ onde está em branco,
--      para nunca sobrescrever um valor já informado;
--   2) semeia o produzido hora a hora (7h–16h) dos últimos dias úteis, com variação que cobre
--      os três estados do semáforo (verde ≥90%, âmbar 70–89%, vermelho <70%).
-- Aditiva e idempotente: a capacidade só entra em posto sem valor; o apontamento usa ON CONFLICT
-- na chave viva (company, fluxo, posto, produto, data, hora). fn_demo_reset não toca estas
-- tabelas, logo o seed persiste ao reset da DEMO.

DO $$
DECLARE
  v_cid    uuid := 'b0700000-0000-4000-a000-000000000005';
  v_plant  uuid := '49a0d5ae-c5f8-4969-a40e-46f800f1a2a1';
  v_fluxo  uuid := '400b6e95-236d-46d4-ac58-58f2237f3292'; -- Linha de Abate
  v_prod   uuid := '9e21e809-b8cd-40be-aae7-90a5618224fe'; -- Boi em pé (cabeças que entram na linha)
BEGIN
  -- guarda SÓ-DEMO: só roda na empresa de demonstração
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_cid AND c.is_demo = true) THEN
    RAISE NOTICE 'DEMO 005 não é is_demo — seed de apontamento ignorado.';
    RETURN;
  END IF;

  -- 1) capacidade_hora (cb/h) nos postos da Linha de Abate, só onde está em branco
  UPDATE public.prod_posto p SET capacidade_hora = c.cap, updated_at = now()
  FROM (VALUES
    ('a9aa6501-d71e-4ee4-bfae-b8ccba0c9426'::uuid, 32::numeric), -- 01 Insensibilização
    ('9dec6753-e651-4999-8019-d67b588bf33d'::uuid, 32::numeric), -- 02 Sangria
    ('b08af49c-8c29-4ed5-98cc-0962fc09abbb'::uuid, 30::numeric), -- 03 Esfola
    ('9f1d9e5b-cb9d-4d6e-a9e5-b4ad5ae729f9'::uuid, 30::numeric), -- 04 Evisceração
    ('31f58e7c-a643-4961-a71e-fb716e2155d6'::uuid, 30::numeric), -- 05 Inspeção oficial (SIF)
    ('43297728-54a6-4534-a1b6-039577021361'::uuid, 28::numeric)  -- 06 Tipificação e pesagem
  ) AS c(posto_id, cap)
  WHERE p.id = c.posto_id AND p.company_id = v_cid AND p.capacidade_hora IS NULL;

  -- 2) apontamento hora a hora dos últimos dias úteis (produzido fictício com variação)
  INSERT INTO public.prod_apontamento_hora
    (company_id, plant_id, fluxo_id, posto_id, produto_id, data, hora, qtd_produzida, unidade, pessoas_presentes, fonte)
  SELECT
    v_cid, v_plant, v_fluxo, ps.posto_id, v_prod, dias.dia, h,
    -- produzido = capacidade × fator 0,60–1,09 (cobre vermelho/âmbar/verde), determinístico
    round(ps.cap * (0.60 + ((h * 7 + ps.seq * 11 + extract(day FROM dias.dia)::int * 3) % 50) / 100.0), 0),
    'cb',
    2 + ((h + ps.seq) % 3),  -- 2 a 4 pessoas presentes (só contagem, sem nomes)
    'manual'
  FROM (VALUES
    ('a9aa6501-d71e-4ee4-bfae-b8ccba0c9426'::uuid, 32::numeric, 1),
    ('9dec6753-e651-4999-8019-d67b588bf33d'::uuid, 32::numeric, 2),
    ('b08af49c-8c29-4ed5-98cc-0962fc09abbb'::uuid, 30::numeric, 3),
    ('9f1d9e5b-cb9d-4d6e-a9e5-b4ad5ae729f9'::uuid, 30::numeric, 4),
    ('31f58e7c-a643-4961-a71e-fb716e2155d6'::uuid, 30::numeric, 5),
    ('43297728-54a6-4534-a1b6-039577021361'::uuid, 28::numeric, 6)
  ) AS ps(posto_id, cap, seq)
  CROSS JOIN (
    SELECT (CURRENT_DATE - d) AS dia
    FROM generate_series(0, 4) d
    WHERE extract(dow FROM (CURRENT_DATE - d)) <> 0  -- pula domingo (não abate)
  ) dias
  CROSS JOIN generate_series(7, 16) AS h  -- turno 7h–16h
  ON CONFLICT (company_id, fluxo_id, posto_id, produto_id, data, hora) WHERE excluido_em IS NULL
  DO NOTHING;
END $$;
