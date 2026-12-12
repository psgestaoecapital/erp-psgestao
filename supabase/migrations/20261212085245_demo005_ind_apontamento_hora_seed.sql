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
--
-- RESOLVE POR CHAVE ESTÁVEL (conserto-main gilberto-esteira 10/12): os UUID de fluxo e posto da
-- DEMO 005 são regerados pelo fn_demo_reset, então NUNCA se hardcoda id de fluxo/posto aqui — o
-- seed resolve o fluxo pelo nome ('Linha de Abate'), os postos pela atividade dentro do setor do
-- fluxo e o produto pelo nome ('Boi em pé'). Qualquer referência ausente → no-op seguro (RETURN),
-- jamais FK (a versão anterior hardcodava ids já rotacionados e quebrou o deploy-migrations).

DO $$
DECLARE
  v_cid   uuid := 'b0700000-0000-4000-a000-000000000005';
  v_fluxo uuid; v_setor uuid; v_plant uuid; v_prod uuid;
BEGIN
  -- guarda SÓ-DEMO: só roda na empresa de demonstração
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_cid AND c.is_demo = true) THEN
    RAISE NOTICE 'DEMO 005 não é is_demo — seed de apontamento ignorado.';
    RETURN;
  END IF;

  -- resolve o fluxo da Linha de Abate (id regenerado a cada reset) e seu setor/planta
  SELECT id, setor_id, plant_id INTO v_fluxo, v_setor, v_plant
  FROM public.prod_fluxo
  WHERE company_id = v_cid AND nome = 'Linha de Abate' AND deleted_at IS NULL
  ORDER BY created_at
  LIMIT 1;

  -- resolve o produto (cabeças que entram na linha)
  SELECT id INTO v_prod
  FROM public.prod_produto
  WHERE company_id = v_cid AND nome = 'Boi em pé'
  LIMIT 1;

  IF v_fluxo IS NULL OR v_setor IS NULL OR v_plant IS NULL OR v_prod IS NULL THEN
    RAISE NOTICE 'DEMO 005: referências (fluxo/setor/planta/produto) ausentes — seed ignorado (no-op seguro).';
    RETURN;
  END IF;

  -- 1) capacidade_hora (cb/h) nos 6 postos da Linha de Abate, resolvidos pela atividade,
  --    só onde está em branco (nunca sobrescreve valor já informado)
  UPDATE public.prod_posto p SET capacidade_hora = c.cap, updated_at = now()
  FROM (VALUES
    ('Insensibilização'::text,       32::numeric), -- 01
    ('Sangria',                      32::numeric), -- 02
    ('Esfola',                       30::numeric), -- 03
    ('Evisceração',                  30::numeric), -- 04
    ('Inspeção oficial (SIF)',       30::numeric), -- 05
    ('Tipificação e pesagem',        28::numeric)  -- 06
  ) AS c(atividade, cap)
  WHERE p.company_id = v_cid AND p.setor_id = v_setor
    AND p.atividade = c.atividade AND p.capacidade_hora IS NULL;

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
  FROM (
    SELECT p.id AS posto_id, p.capacidade_hora AS cap,
           row_number() OVER (ORDER BY p.ordem_linha, p.numero) AS seq
    FROM public.prod_posto p
    WHERE p.company_id = v_cid AND p.setor_id = v_setor
      AND p.atividade IN ('Insensibilização','Sangria','Esfola','Evisceração','Inspeção oficial (SIF)','Tipificação e pesagem')
      AND p.capacidade_hora IS NOT NULL
  ) AS ps
  CROSS JOIN (
    SELECT (CURRENT_DATE - d) AS dia
    FROM generate_series(0, 4) d
    WHERE extract(dow FROM (CURRENT_DATE - d)) <> 0  -- pula domingo (não abate)
  ) dias
  CROSS JOIN generate_series(7, 16) AS h  -- turno 7h–16h
  ON CONFLICT (company_id, fluxo_id, posto_id, produto_id, data, hora) WHERE excluido_em IS NULL
  DO NOTHING;
END $$;
