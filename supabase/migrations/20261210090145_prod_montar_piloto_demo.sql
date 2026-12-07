-- Produção · P1 · PILOTO na Indústria Modelo DEMO (b0700000-…-005, is_demo): coxão mole (47) com as origens
-- 283 (bola sem alcatra) e 284 (bola com alcatra), montado com os tempos da cronometragem de chão de fábrica (12/2026).
-- Fica pronto para o CEO repetir na planta real pela tela "Montar produto".
--   Comuns da origem 283: tirar da câmara 275 s / 15 peças · aranha 6 s · osso da anqueta 15 s
--   Comuns da origem 284: tirar da câmara 275 s / 15 peças · aranha 6 s · riscar 25 s · pistão 45 s · limpar 35 s
--   Próprios do coxão mole: tirar o coxão mole 12 s · refile 10 s · embalar 12 s · esteira 67 s (passagem, 0 pessoa)
--                           seladora, encolhimento, embalagem secundária e armazenamento: "a medir"
--   Mignon 10 s é passo do FILÉ MIGNON (53), não do coxão mole.
-- Rendimentos, pesos e custo/hora são FICTÍCIOS (DEMO), marcados "estimado". Toda escrita é guardada por is_demo.
-- Idempotente: se o coxão mole da DEMO já tem passos, não faz nada.

DO $piloto$
DECLARE
  c uuid := 'b0700000-0000-4000-a000-000000000005';
  v_plant uuid; v_setor uuid; v_desossador uuid; v_camara uuid;
  v_47 uuid; v_283 uuid; v_284 uuid; v_53 uuid; v_id uuid; r record;
  v_f283 uuid; v_f284 uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = c AND is_demo IS TRUE) THEN RAISE NOTICE 'DEMO Indústria ausente: piloto não carregado'; RETURN; END IF;
  SELECT id INTO v_plant FROM industrial_plants WHERE company_id = c ORDER BY created_at LIMIT 1;
  IF v_plant IS NULL THEN RAISE NOTICE 'DEMO sem planta'; RETURN; END IF;

  -- produtos (código do sistema de produção como chave), sem duplicar
  FOR r IN SELECT * FROM (VALUES
      ('283', 'Bola sem alcatra', 'intermediario', 26.0::numeric),
      ('284', 'Bola com alcatra', 'intermediario', 40.0),
      ('47',  'Coxão mole', 'acabado', 7.6),
      ('46',  'Coxão duro', 'acabado', 5.7),
      ('61',  'Patinho', 'acabado', 4.4),
      ('90',  'Lagarto', 'acabado', 2.3),
      ('58',  'Músculo sem osso', 'acabado', 2.1),
      ('80',  'Miolo da alcatra', 'acabado', 3.6),
      ('66',  'Picanha', 'acabado', 1.4),
      ('57',  'Maminha', 'acabado', 1.2),
      ('53',  'Filé mignon', 'acabado', 1.9)) AS t(codigo, nome, papel, peso) LOOP
    INSERT INTO prod_produto (company_id, plant_id, codigo, nome, papel, chave_externa, peso_aprox_kg, ativo)
    VALUES (c, v_plant, r.codigo, r.nome, r.papel, r.codigo, r.peso, true)
    ON CONFLICT (company_id, plant_id, codigo) DO NOTHING;
  END LOOP;
  SELECT id INTO v_47 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '47';
  SELECT id INTO v_283 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '283';
  SELECT id INTO v_284 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '284';
  SELECT id INTO v_53 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '53';

  IF EXISTS (SELECT 1 FROM prod_passo WHERE company_id = c AND produto_id = v_47 AND excluido_em IS NULL) THEN
    RAISE NOTICE 'piloto já carregado'; RETURN;
  END IF;

  -- sala Desossa e cargos (cria só se faltar)
  SELECT id INTO v_setor FROM prod_setor WHERE company_id = c AND plant_id = v_plant AND fn_prod_norm(nome) LIKE '%desoss%' ORDER BY ordem NULLS LAST LIMIT 1;
  IF v_setor IS NULL THEN
    INSERT INTO prod_setor (company_id, plant_id, nome, ordem, ativo) VALUES (c, v_plant, 'Desossa', 2, true) RETURNING id INTO v_setor;
  END IF;
  INSERT INTO prod_cargo (company_id, plant_id, nome, ativo) VALUES (c, v_plant, 'Desossador', true), (c, v_plant, 'Operador de câmara fria', true)
  ON CONFLICT (company_id, plant_id, nome) DO NOTHING;
  SELECT id INTO v_desossador FROM prod_cargo WHERE company_id = c AND plant_id = v_plant AND nome = 'Desossador';
  SELECT id INTO v_camara FROM prod_cargo WHERE company_id = c AND plant_id = v_plant AND nome = 'Operador de câmara fria';
  -- custo/hora estimado (fictício) até a folha do mês existir: Desossa R$ 26,78/h; câmara R$ 22,55/h
  INSERT INTO prod_cargo_custo_hora (company_id, plant_id, cargo_id, competencia, fonte, valor)
  VALUES (c, v_plant, v_desossador, NULL, 'manual', 26.78), (c, v_plant, v_camara, NULL, 'manual', 22.55)
  ON CONFLICT (cargo_id, fonte, COALESCE(competencia, '1900-01-01'::date)) DO NOTHING;

  -- raias das origens (por trás) e ligações com rendimento estimado
  v_f283 := fn__prod_montar_origem_garantir(c, v_plant, v_283, v_setor, NULL);
  v_f284 := fn__prod_montar_origem_garantir(c, v_plant, v_284, v_setor, NULL);
  FOR r IN SELECT * FROM (VALUES
      ('283', '47', 29.0::numeric), ('283', '46', 22.0), ('283', '61', 17.0), ('283', '90', 9.0), ('283', '58', 8.0),
      ('284', '47', 19.0), ('284', '46', 14.0), ('284', '61', 11.0), ('284', '90', 6.0), ('284', '58', 5.0),
      ('284', '80', 9.0), ('284', '66', 4.0), ('284', '57', 3.0), ('284', '53', 5.0)) AS t(origem, corte, pct) LOOP
    PERFORM fn__prod_montar_ligar(c, v_plant,
      (SELECT id FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = r.corte),
      (SELECT id FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = r.origem),
      r.pct, 'estimado', CASE r.origem WHEN '283' THEN v_f283 ELSE v_f284 END, NULL);
  END LOOP;

  -- passos comuns de cada origem
  FOR r IN SELECT * FROM (VALUES
      (v_283, 1, 'Tirar da câmara', 275::numeric, 15::numeric, 'camara', 'Câmara de resfriamento'),
      (v_283, 2, 'Aranha', 6, 1, 'desossa', NULL),
      (v_283, 3, 'Osso da anqueta', 15, 1, 'desossa', NULL),
      (v_284, 1, 'Tirar da câmara', 275, 15, 'camara', 'Câmara de resfriamento'),
      (v_284, 2, 'Aranha', 6, 1, 'desossa', NULL),
      (v_284, 3, 'Riscar', 25, 1, 'desossa', NULL),
      (v_284, 4, 'Pistão', 45, 1, 'desossa', NULL),
      (v_284, 5, 'Limpar', 35, 1, 'desossa', NULL)) AS t(origem, ordem, nome, tempo, qtd, cargo, recurso) LOOP
    PERFORM fn__prod_montar_passo_gravar(c, v_plant, jsonb_build_object('origem_produto_id', r.origem, 'nome', r.nome, 'ordem', r.ordem,
      'cargo_id', CASE r.cargo WHEN 'camara' THEN v_camara ELSE v_desossador END, 'pessoas', 1,
      'tempo_seg', r.tempo, 'qtd_pecas', r.qtd, 'recurso', r.recurso), NULL);
  END LOOP;

  -- passos próprios do coxão mole nas duas origens (mesma sequência)
  FOR v_id IN SELECT unnest(ARRAY[v_283, v_284]) LOOP
    FOR r IN SELECT * FROM (VALUES
        (1, 'Tirar o coxão mole', 12::numeric, 1::numeric, false, NULL::text),
        (2, 'Refile', 10, 1, false, NULL),
        (3, 'Esteira', 67, 0, true, 'Esteira'),
        (4, 'Embalar', 12, 1, false, NULL),
        (5, 'Seladora', NULL, 1, false, 'Seladora'),
        (6, 'Encolhimento', NULL, 1, false, 'Túnel de encolhimento'),
        (7, 'Embalagem secundária', NULL, 1, false, NULL),
        (8, 'Armazenamento', NULL, 1, false, 'Câmara de estocagem')) AS t(ordem, nome, tempo, pessoas, passagem, recurso) LOOP
      PERFORM fn__prod_montar_passo_gravar(c, v_plant, jsonb_build_object('origem_produto_id', v_id, 'produto_id', v_47, 'nome', r.nome, 'ordem', r.ordem,
        'cargo_id', CASE WHEN r.passagem THEN NULL ELSE v_desossador END, 'pessoas', r.pessoas, 'tempo_seg', r.tempo, 'qtd_pecas', 1,
        'passagem', r.passagem, 'recurso', r.recurso), NULL);
    END LOOP;
  END LOOP;

  -- mignon 10 s é do filé mignon (origem 284)
  PERFORM fn__prod_montar_passo_gravar(c, v_plant, jsonb_build_object('origem_produto_id', v_284, 'produto_id', v_53, 'nome', 'Tirar o mignon', 'ordem', 1,
    'cargo_id', v_desossador, 'pessoas', 1, 'tempo_seg', 10, 'qtd_pecas', 1), NULL);
END $piloto$;
