-- Produção · P5 · DEMO Indústria (b0700000-…-005, is_demo): 2 linhas (origens 283 e 284) e 3 produtos (coxão mole 47,
-- filé mignon 53 e patinho 61) com volumes FICTÍCIOS de 12 meses (dez/2025 a nov/2026), para o BI de Produtividade
-- ter o que mostrar e ser conferido à mão. Toda escrita é guardada por is_demo. Idempotente.
--   Patinho: tirar o patinho 14 s · refile 12 s · embalar 12 s, nas duas origens (1 pessoa, desossador).
--   Entrada de bolas: 283 = 14.000 e 284 = 16.000 em nov/2026; meses anteriores = nov × (0,78 + 0,02 × n), n = 0 (dez/2025) … 11.
--   Saída: coxão mole e patinho = 283 + 284 (uma peça por bola); filé mignon = 284.
-- Conta à mão de nov/2026 (no PR): 21 passos com gente e tempo × 220 h = 4.620 h; carga 1.372,2 h; gargalo da 284 = pistão
-- (45 s, 91%), da 283 = tirar da câmara (18,3 s).
DO $demo$
DECLARE
  c uuid := 'b0700000-0000-4000-a000-000000000005';
  v_plant uuid; v_desossador uuid; v_283 uuid; v_284 uuid; v_47 uuid; v_53 uuid; v_61 uuid; v_o uuid; r record; n int; f numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = c AND is_demo IS TRUE) THEN RAISE NOTICE 'DEMO Indústria ausente'; RETURN; END IF;
  SELECT id INTO v_plant FROM industrial_plants WHERE company_id = c ORDER BY created_at LIMIT 1;
  IF v_plant IS NULL THEN RETURN; END IF;
  SELECT id INTO v_283 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '283';
  SELECT id INTO v_284 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '284';
  SELECT id INTO v_47 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '47';
  SELECT id INTO v_53 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '53';
  SELECT id INTO v_61 FROM prod_produto WHERE company_id = c AND plant_id = v_plant AND codigo = '61';
  SELECT id INTO v_desossador FROM prod_cargo WHERE company_id = c AND plant_id = v_plant AND nome = 'Desossador';
  IF v_283 IS NULL OR v_284 IS NULL OR v_61 IS NULL THEN RAISE NOTICE 'Piloto do P1 ausente na DEMO'; RETURN; END IF;

  -- passos próprios do patinho nas duas origens (só se ainda não tem)
  IF NOT EXISTS (SELECT 1 FROM prod_passo WHERE produto_id = v_61 AND excluido_em IS NULL) THEN
    FOREACH v_o IN ARRAY ARRAY[v_283, v_284] LOOP
      FOR r IN SELECT * FROM (VALUES (1, 'Tirar o patinho', 14::numeric), (2, 'Refile', 12), (3, 'Embalar', 12)) AS t(ordem, nome, tempo) LOOP
        PERFORM fn__prod_montar_passo_gravar(c, v_plant, jsonb_build_object('origem_produto_id', v_o, 'produto_id', v_61, 'nome', r.nome,
          'ordem', r.ordem, 'cargo_id', v_desossador, 'pessoas', 1, 'tempo_seg', r.tempo, 'qtd_pecas', 1));
      END LOOP;
    END LOOP;
  END IF;

  -- volumes de 12 meses (não sobrescreve o que já foi informado)
  FOR n IN 0..11 LOOP
    f := 0.78 + 0.02 * n;
    INSERT INTO prod_volume_mes (company_id, plant_id, produto_id, competencia, tipo, pecas, fonte)
    SELECT c, v_plant, x.pid, (date '2025-12-01' + make_interval(months => n))::date, x.tipo, x.pc, 'manual'
      FROM (VALUES (v_283, 'entrada', round(14000 * f)), (v_284, 'entrada', round(16000 * f)),
                   (v_47, 'saida', round(14000 * f) + round(16000 * f)), (v_61, 'saida', round(14000 * f) + round(16000 * f)),
                   (v_53, 'saida', round(16000 * f))) AS x(pid, tipo, pc)
    ON CONFLICT (company_id, plant_id, produto_id, competencia, tipo) DO NOTHING;
  END LOOP;
END $demo$;
