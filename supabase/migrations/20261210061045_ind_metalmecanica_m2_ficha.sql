-- Indústria · METAL-MECÂNICA · M2 — FICHA DO PRODUTO no sentido MONTAGEM (telas 201 Modelos e opcionais, 202 Ficha técnica).
-- Code: code-desenvolvedor-3. Depende de: 20261210060045_ind_metalmecanica_m1_base_demo (PR #8125).
--
-- Modelo → opcionais (somam ou trocam itens) → CONJUNTOS. Em cada conjunto:
--   * MATERIAIS: item do estoque da GE (erp_produtos; busca, e cria o item no estoque quando não existe — nunca item
--     solto), quantidade, unidade, perda %, método de coeficiente e memória de cálculo, no vocabulário do motor do
--     catálogo do Hub (metodo_coeficiente, calculo_params, memoria_calculo). Conversões:
--       chapa  kg = m² × espessura (mm) × 7,85        (se o item do estoque é controlado em M2, a quantidade fica em m²)
--       perfil kg = metros × kg/m                      (kg/m do parâmetro ou do peso por metro do cadastro; item em M = metros)
--   * PASSOS: corte, dobra, solda, montagem, pintura, elétrica, inspeção, com tempo (min), setor, cargo e pessoas.
--   * SERVIÇOS DE TERCEIROS: galvanização, jateamento etc. (valor por unidade do modelo).
-- REVISÃO: cada alteração fica em ficha_alteracao (o que, quem, quando); "Publicar revisão" fecha a versão (versão +1,
-- resumo, retrato do custo de cada item) — base do aviso "custo subiu desde a última revisão" (M3).
-- Duplicar modelo (com conjuntos, itens, passos e opcionais) e copiar conjunto de outro modelo.
--
-- ADITIVA: só funções NOVAS (SECURITY DEFINER + fn__guarda_empresa; REVOKE anon/PUBLIC; internas fn__mm_* sem EXECUTE
-- para usuário), 2 telas no menu, system_screens e "?" (RD-95). Nenhuma tabela/função existente é alterada.
-- Escrita só na empresa do usuário (guarda) — as provas foram na DEMO b0700000-…-00d.

-- ============================================================================================================
-- 1) Internas
-- ============================================================================================================

-- 1.1) Confere que a ficha é de montagem (modelo/opcional) e da empresa; devolve o tipo.
CREATE OR REPLACE FUNCTION public.fn__mm_ficha_assert(p_company_id uuid, p_ficha_id uuid)
 RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_tipo text;
BEGIN
  SELECT f.tipo_ficha INTO v_tipo FROM fichas_tecnicas f
   WHERE f.id = p_ficha_id AND f.company_id = p_company_id AND f.excluido_em IS NULL;
  IF v_tipo IS NULL OR v_tipo NOT IN ('modelo','opcional') THEN RAISE EXCEPTION 'Ficha não encontrada nesta empresa.'; END IF;
  RETURN v_tipo;
END $fn$;
REVOKE ALL ON FUNCTION public.fn__mm_ficha_assert(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 1.2) Registra uma alteração da ficha (trilha da revisão).
CREATE OR REPLACE FUNCTION public.fn__mm_log(p_company_id uuid, p_ficha_id uuid, p_o_que text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  INSERT INTO ficha_alteracao (company_id, ficha_id, o_que, por) VALUES (p_company_id, p_ficha_id, left(p_o_que, 500), auth.uid());
  UPDATE fichas_tecnicas SET updated_at = now() WHERE id = p_ficha_id AND company_id = p_company_id;
END $fn$;
REVOKE ALL ON FUNCTION public.fn__mm_log(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- 1.3) Quantidade + memória de cálculo pelo método (chapa/perfil/direto). p_params: {quantidade | m2, espessura_mm | metros, kg_m}
-- 1.2b) Números em pt-BR para memória de cálculo e histórico (sem depender do locale do banco).
CREATE OR REPLACE FUNCTION public.fn__mm_num(p numeric)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $fn$
  SELECT replace(trim_scale(round(p, 3))::text, '.', ',');
$fn$;
REVOKE ALL ON FUNCTION public.fn__mm_num(numeric) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.fn__mm_brl(p numeric)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $fn$
  SELECT 'R$ ' || replace(replace(replace(to_char(round(p, 2), 'FM999,999,999,990.00'), ',', '~'), '.', ','), '~', '.');
$fn$;
REVOKE ALL ON FUNCTION public.fn__mm_brl(numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn__mm_item_calcular(p_metodo text, p_params jsonb, p_unidade_item text, p_kg_m_cadastro numeric)
 RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public' AS $fn$
DECLARE v_un text := upper(COALESCE(NULLIF(btrim(p_unidade_item), ''), 'UN')); v_q numeric; v_m2 numeric; v_esp numeric; v_m numeric; v_kgm numeric;
BEGIN
  IF p_metodo = 'chapa_m2' THEN
    v_m2 := NULLIF(p_params->>'m2', '')::numeric; v_esp := NULLIF(p_params->>'espessura_mm', '')::numeric;
    IF v_m2 IS NULL OR v_m2 <= 0 THEN RAISE EXCEPTION 'Informe a área da chapa em m².'; END IF;
    IF v_un = 'M2' THEN
      RETURN jsonb_build_object('quantidade', round(v_m2, 3), 'unidade', 'M2', 'memoria', public.fn__mm_num(v_m2) || ' m²');
    END IF;
    IF v_esp IS NULL OR v_esp <= 0 THEN RAISE EXCEPTION 'Informe a espessura da chapa em mm.'; END IF;
    v_q := round(v_m2 * v_esp * 7.85, 3);
    RETURN jsonb_build_object('quantidade', v_q, 'unidade', 'KG',
      'memoria', public.fn__mm_num(v_m2) || ' m² × ' || public.fn__mm_num(v_esp) || ' mm × 7,85 = ' || public.fn__mm_num(v_q) || ' kg');
  ELSIF p_metodo = 'perfil_m' THEN
    v_m := NULLIF(p_params->>'metros', '')::numeric; v_kgm := COALESCE(NULLIF(p_params->>'kg_m', '')::numeric, p_kg_m_cadastro);
    IF v_m IS NULL OR v_m <= 0 THEN RAISE EXCEPTION 'Informe o comprimento do perfil em metros.'; END IF;
    IF v_un = 'M' THEN
      RETURN jsonb_build_object('quantidade', round(v_m, 3), 'unidade', 'M', 'memoria', public.fn__mm_num(v_m) || ' m');
    END IF;
    IF v_kgm IS NULL OR v_kgm <= 0 THEN RAISE EXCEPTION 'Informe o peso do perfil em kg por metro.'; END IF;
    v_q := round(v_m * v_kgm, 3);
    RETURN jsonb_build_object('quantidade', v_q, 'unidade', 'KG', 'kg_m', v_kgm,
      'memoria', public.fn__mm_num(v_m) || ' m × ' || public.fn__mm_num(v_kgm) || ' kg/m = ' || public.fn__mm_num(v_q) || ' kg');
  ELSE
    v_q := NULLIF(p_params->>'quantidade', '')::numeric;
    IF v_q IS NULL OR v_q <= 0 THEN RAISE EXCEPTION 'Informe a quantidade (maior que zero).'; END IF;
    RETURN jsonb_build_object('quantidade', round(v_q, 4), 'unidade', v_un, 'memoria', NULL);
  END IF;
END $fn$;
REVOKE ALL ON FUNCTION public.fn__mm_item_calcular(text, jsonb, text, numeric) FROM PUBLIC, anon, authenticated;

-- 1.4) Copia um conjunto (itens e passos) para outra ficha. Devolve o id do conjunto novo.
CREATE OR REPLACE FUNCTION public.fn__mm_conjunto_copiar(p_company_id uuid, p_conjunto_id uuid, p_para_ficha_id uuid, p_nome text DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_de record; v_novo uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT EXISTS (SELECT 1 FROM fichas_tecnicas WHERE id = p_para_ficha_id AND company_id = p_company_id) THEN
    RAISE EXCEPTION 'Ficha de destino não encontrada.';
  END IF;
  SELECT k.* INTO v_de FROM ficha_conjunto k WHERE k.id = p_conjunto_id AND k.company_id = p_company_id AND k.excluido_em IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conjunto de origem não encontrado.'; END IF;
  INSERT INTO ficha_conjunto (company_id, ficha_id, nome, ordem, criado_por)
  VALUES (p_company_id, p_para_ficha_id, COALESCE(NULLIF(btrim(p_nome), ''), v_de.nome),
          (SELECT COALESCE(max(ordem), 0) + 1 FROM ficha_conjunto WHERE ficha_id = p_para_ficha_id AND excluido_em IS NULL), auth.uid())
  RETURNING id INTO v_novo;
  INSERT INTO ficha_itens (ficha_id, conjunto_id, produto_id, ordem, codigo, nome, unidade, quantidade, preco_unitario, fornecedor, obs, perda_pct, tipo_item,
                           metodo_coeficiente, calculo_params, memoria_calculo, acao_opcional, substitui_produto_id)
  SELECT p_para_ficha_id, v_novo, i.produto_id, i.ordem, i.codigo, i.nome, i.unidade, i.quantidade, i.preco_unitario, i.fornecedor, i.obs, i.perda_pct, i.tipo_item,
         i.metodo_coeficiente, i.calculo_params, i.memoria_calculo, i.acao_opcional, i.substitui_produto_id
    FROM ficha_itens i WHERE i.conjunto_id = p_conjunto_id AND i.excluido_em IS NULL;
  INSERT INTO ficha_passo (company_id, ficha_id, conjunto_id, ordem, nome, tipo, setor_id, cargo_id, pessoas, tempo_min, custo_hora_manual, criado_por)
  SELECT p_company_id, p_para_ficha_id, v_novo, p.ordem, p.nome, p.tipo, p.setor_id, p.cargo_id, p.pessoas, p.tempo_min, p.custo_hora_manual, auth.uid()
    FROM ficha_passo p WHERE p.conjunto_id = p_conjunto_id AND p.excluido_em IS NULL;
  RETURN v_novo;
END $fn$;
REVOKE ALL ON FUNCTION public.fn__mm_conjunto_copiar(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- 1.5) Itens e passos SEM conjunto (os do opcional) — cópia para outra ficha.
CREATE OR REPLACE FUNCTION public.fn__mm_soltos_copiar(p_company_id uuid, p_de uuid, p_para uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT EXISTS (SELECT 1 FROM fichas_tecnicas WHERE id = p_de AND company_id = p_company_id)
     OR NOT EXISTS (SELECT 1 FROM fichas_tecnicas WHERE id = p_para AND company_id = p_company_id) THEN
    RAISE EXCEPTION 'Ficha não encontrada.';
  END IF;
  INSERT INTO ficha_itens (ficha_id, conjunto_id, produto_id, ordem, codigo, nome, unidade, quantidade, preco_unitario, fornecedor, obs, perda_pct, tipo_item,
                           metodo_coeficiente, calculo_params, memoria_calculo, acao_opcional, substitui_produto_id)
  SELECT p_para, NULL, i.produto_id, i.ordem, i.codigo, i.nome, i.unidade, i.quantidade, i.preco_unitario, i.fornecedor, i.obs, i.perda_pct, i.tipo_item,
         i.metodo_coeficiente, i.calculo_params, i.memoria_calculo, i.acao_opcional, i.substitui_produto_id
    FROM ficha_itens i WHERE i.ficha_id = p_de AND i.conjunto_id IS NULL AND i.excluido_em IS NULL;
  INSERT INTO ficha_passo (company_id, ficha_id, conjunto_id, ordem, nome, tipo, setor_id, cargo_id, pessoas, tempo_min, custo_hora_manual, criado_por)
  SELECT p_company_id, p_para, NULL, p.ordem, p.nome, p.tipo, p.setor_id, p.cargo_id, p.pessoas, p.tempo_min, p.custo_hora_manual, auth.uid()
    FROM ficha_passo p WHERE p.ficha_id = p_de AND p.conjunto_id IS NULL AND p.excluido_em IS NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.fn__mm_soltos_copiar(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================================================
-- 2) RPCs
-- ============================================================================================================

-- 2.1) Modelos (com opcionais) da empresa
CREATE OR REPLACE FUNCTION public.fn_mm_modelos(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', f.id, 'codigo', f.codigo, 'nome', f.nome, 'descricao', f.descricao, 'revisao', f.revisao,
      'preco_praticado', f.preco_praticado, 'plant_id', f.plant_id, 'dado_exemplo', f.dado_exemplo, 'atualizado_em', f.updated_at,
      'conjuntos', (SELECT count(*) FROM ficha_conjunto k WHERE k.ficha_id = f.id AND k.excluido_em IS NULL),
      'itens', (SELECT count(*) FROM ficha_itens i WHERE i.ficha_id = f.id AND i.excluido_em IS NULL),
      'passos', (SELECT count(*) FROM ficha_passo p WHERE p.ficha_id = f.id AND p.excluido_em IS NULL),
      'pendentes', (SELECT count(*) FROM ficha_alteracao a WHERE a.ficha_id = f.id AND a.revisao_id IS NULL),
      'opcionais', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', o.id, 'codigo', o.codigo, 'nome', o.nome, 'descricao', o.descricao,
                      'preco_praticado', o.preco_praticado, 'revisao', o.revisao,
                      'acoes', (SELECT COALESCE(jsonb_agg(DISTINCT i.acao_opcional) FILTER (WHERE i.acao_opcional IS NOT NULL), '[]'::jsonb)
                                  FROM ficha_itens i WHERE i.ficha_id = o.id AND i.excluido_em IS NULL)) ORDER BY o.codigo, o.nome), '[]'::jsonb)
                      FROM fichas_tecnicas o WHERE o.modelo_id = f.id AND o.excluido_em IS NULL AND o.tipo_ficha = 'opcional'))
      ORDER BY f.codigo, f.nome)
      FROM fichas_tecnicas f WHERE f.company_id = p_company_id AND f.tipo_ficha = 'modelo' AND f.excluido_em IS NULL), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_modelos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_modelos(uuid) TO authenticated, service_role;

-- 2.2) Ficha completa: cabeçalho, conjuntos (materiais, terceiros, passos), itens soltos (opcional), opcionais,
--      trilha (alterações e revisões) e as listas da planta (setores, cargos).
CREATE OR REPLACE FUNCTION public.fn_mm_ficha_obter(p_company_id uuid, p_ficha_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_f record; v_plant uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mm_ficha_assert(p_company_id, p_ficha_id);
  SELECT f.*, m.nome AS modelo_nome, m.plant_id AS modelo_plant INTO v_f
    FROM fichas_tecnicas f LEFT JOIN fichas_tecnicas m ON m.id = f.modelo_id WHERE f.id = p_ficha_id;
  v_plant := COALESCE(v_f.plant_id, v_f.modelo_plant,
                      (SELECT p.id FROM industrial_plants p WHERE p.company_id = p_company_id AND COALESCE(p.is_active, true) ORDER BY p.created_at LIMIT 1));
  RETURN jsonb_build_object('ok', true,
    'ficha', jsonb_build_object('id', v_f.id, 'codigo', v_f.codigo, 'nome', v_f.nome, 'descricao', v_f.descricao, 'tipo', v_f.tipo_ficha,
       'modelo_id', v_f.modelo_id, 'modelo_nome', v_f.modelo_nome, 'revisao', v_f.revisao, 'preco_praticado', v_f.preco_praticado,
       'plant_id', v_plant, 'dado_exemplo', v_f.dado_exemplo, 'atualizado_em', v_f.updated_at),
    'conjuntos', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'nome', k.nome, 'ordem', k.ordem,
        'itens', (SELECT COALESCE(jsonb_agg(x.j ORDER BY x.tipo_item, x.ordem), '[]'::jsonb) FROM (
                    SELECT i.tipo_item, i.ordem, jsonb_build_object('id', i.id, 'tipo_item', i.tipo_item, 'produto_id', i.produto_id,
                      'codigo', COALESCE(e.codigo, i.codigo), 'nome', COALESCE(e.nome, i.nome), 'unidade', i.unidade, 'quantidade', i.quantidade,
                      'perda_pct', i.perda_pct, 'metodo', i.metodo_coeficiente, 'params', i.calculo_params, 'memoria', i.memoria_calculo,
                      'custo_unit', CASE WHEN i.tipo_item = 'terceiro' THEN i.preco_unitario ELSE COALESCE(NULLIF(e.preco_custo_medio, 0), e.preco_custo) END,
                      'custo_estimado', i.tipo_item = 'material' AND COALESCE(e.preco_custo_medio, 0) = 0,
                      'fornecedor', i.fornecedor, 'obs', i.obs) AS j
                      FROM ficha_itens i LEFT JOIN erp_produtos e ON e.id = i.produto_id
                     WHERE i.conjunto_id = k.id AND i.excluido_em IS NULL) x),
        'passos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'ordem', p.ordem, 'nome', p.nome, 'tipo', p.tipo, 'setor_id', p.setor_id,
                      'cargo_id', p.cargo_id, 'pessoas', p.pessoas, 'tempo_min', p.tempo_min, 'custo_hora_manual', p.custo_hora_manual) ORDER BY p.ordem), '[]'::jsonb)
                     FROM ficha_passo p WHERE p.conjunto_id = k.id AND p.excluido_em IS NULL)) ORDER BY k.ordem)
      FROM ficha_conjunto k WHERE k.ficha_id = p_ficha_id AND k.excluido_em IS NULL), '[]'::jsonb),
    'soltos', jsonb_build_object(
        'itens', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', i.id, 'tipo_item', i.tipo_item, 'produto_id', i.produto_id,
                    'codigo', COALESCE(e.codigo, i.codigo), 'nome', COALESCE(e.nome, i.nome), 'unidade', i.unidade, 'quantidade', i.quantidade,
                    'perda_pct', i.perda_pct, 'metodo', i.metodo_coeficiente, 'params', i.calculo_params, 'memoria', i.memoria_calculo,
                    'custo_unit', CASE WHEN i.tipo_item = 'terceiro' THEN i.preco_unitario ELSE COALESCE(NULLIF(e.preco_custo_medio, 0), e.preco_custo) END,
                    'custo_estimado', i.tipo_item = 'material' AND COALESCE(e.preco_custo_medio, 0) = 0, 'acao_opcional', i.acao_opcional,
                    'substitui_produto_id', i.substitui_produto_id, 'substitui_nome', s.nome, 'fornecedor', i.fornecedor, 'obs', i.obs) ORDER BY i.ordem), '[]'::jsonb)
                   FROM ficha_itens i LEFT JOIN erp_produtos e ON e.id = i.produto_id LEFT JOIN erp_produtos s ON s.id = i.substitui_produto_id
                  WHERE i.ficha_id = p_ficha_id AND i.conjunto_id IS NULL AND i.excluido_em IS NULL),
        'passos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'ordem', p.ordem, 'nome', p.nome, 'tipo', p.tipo, 'setor_id', p.setor_id,
                    'cargo_id', p.cargo_id, 'pessoas', p.pessoas, 'tempo_min', p.tempo_min, 'custo_hora_manual', p.custo_hora_manual) ORDER BY p.ordem), '[]'::jsonb)
                   FROM ficha_passo p WHERE p.ficha_id = p_ficha_id AND p.conjunto_id IS NULL AND p.excluido_em IS NULL)),
    'opcionais', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', o.id, 'codigo', o.codigo, 'nome', o.nome) ORDER BY o.codigo), '[]'::jsonb)
                    FROM fichas_tecnicas o WHERE o.modelo_id = COALESCE(v_f.modelo_id, v_f.id) AND o.excluido_em IS NULL),
    'alteracoes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('o_que', a.o_que, 'em', a.em, 'por', COALESCE(u.full_name, u.email, 'sistema'),
                     'revisao', r.versao) ORDER BY a.em DESC), '[]'::jsonb)
                     FROM (SELECT * FROM ficha_alteracao WHERE ficha_id = p_ficha_id ORDER BY em DESC LIMIT 50) a
                     LEFT JOIN users u ON u.id = a.por LEFT JOIN ficha_revisao r ON r.id = a.revisao_id),
    'revisoes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('versao', r.versao, 'resumo', r.resumo, 'em', r.em, 'custo_total', r.custo_total,
                   'por', COALESCE(u.full_name, u.email, 'sistema')) ORDER BY r.versao DESC), '[]'::jsonb)
                   FROM ficha_revisao r LEFT JOIN users u ON u.id = r.por WHERE r.ficha_id = p_ficha_id),
    'pendentes', (SELECT count(*) FROM ficha_alteracao a WHERE a.ficha_id = p_ficha_id AND a.revisao_id IS NULL),
    'setores', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'nome', s.nome) ORDER BY s.ordem, s.nome), '[]'::jsonb)
                  FROM prod_setor s WHERE s.company_id = p_company_id AND s.plant_id = v_plant AND COALESCE(s.ativo, true)),
    'cargos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.nome) ORDER BY c.nome), '[]'::jsonb)
                  FROM prod_cargo c WHERE c.company_id = p_company_id AND c.plant_id = v_plant AND COALESCE(c.ativo, true)));
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_ficha_obter(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_ficha_obter(uuid, uuid) TO authenticated, service_role;

-- 2.3) Modelo ou opcional: cria/altera. p_dados {id?, tipo ('modelo'|'opcional'), modelo_id (opcional), codigo, nome, descricao, preco_praticado, plant_id}
--      Modelo novo nasce com os conjuntos do preset do ramo.
CREATE OR REPLACE FUNCTION public.fn_mm_ficha_salvar(p_company_id uuid, p_dados jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_id uuid := NULLIF(p_dados->>'id', '')::uuid;
  v_tipo text := COALESCE(NULLIF(p_dados->>'tipo', ''), 'modelo');
  v_modelo uuid := NULLIF(p_dados->>'modelo_id', '')::uuid;
  v_cod text := NULLIF(btrim(COALESCE(p_dados->>'codigo', '')), '');
  v_nome text := NULLIF(btrim(COALESCE(p_dados->>'nome', '')), '');
  v_desc text := NULLIF(btrim(COALESCE(p_dados->>'descricao', '')), '');
  v_preco numeric := NULLIF(p_dados->>'preco_praticado', '')::numeric;
  v_plant uuid := NULLIF(p_dados->>'plant_id', '')::uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF v_nome IS NULL THEN RAISE EXCEPTION 'Dê um nome ao %.', CASE WHEN v_tipo = 'opcional' THEN 'opcional' ELSE 'modelo' END; END IF;
  IF v_preco IS NOT NULL AND v_preco < 0 THEN RAISE EXCEPTION 'O preço praticado não pode ser negativo.'; END IF;
  IF v_tipo NOT IN ('modelo','opcional') THEN RAISE EXCEPTION 'Tipo de ficha inválido.'; END IF;
  IF v_plant IS NOT NULL THEN PERFORM public.fn_prod_assert_planta(p_company_id, v_plant); END IF;
  IF v_id IS NOT NULL THEN
    PERFORM public.fn__mm_ficha_assert(p_company_id, v_id);
    UPDATE fichas_tecnicas SET codigo = v_cod, nome = v_nome, descricao = v_desc, preco_praticado = v_preco,
           plant_id = COALESCE(v_plant, plant_id), updated_at = now() WHERE id = v_id;
    PERFORM public.fn__mm_log(p_company_id, v_id, 'Cabeçalho alterado: ' || COALESCE(v_cod || ' · ', '') || v_nome ||
      CASE WHEN v_preco IS NOT NULL THEN ' · preço praticado ' || public.fn__mm_brl(v_preco) ELSE '' END);
    RETURN v_id;
  END IF;
  IF v_tipo = 'opcional' THEN
    IF v_modelo IS NULL OR public.fn__mm_ficha_assert(p_company_id, v_modelo) <> 'modelo' THEN RAISE EXCEPTION 'Escolha o modelo do opcional.'; END IF;
    SELECT plant_id INTO v_plant FROM fichas_tecnicas WHERE id = v_modelo;
  END IF;
  IF v_plant IS NULL THEN
    SELECT p.id INTO v_plant FROM industrial_plants p WHERE p.company_id = p_company_id AND COALESCE(p.is_active, true) ORDER BY p.created_at LIMIT 1;
  END IF;
  INSERT INTO fichas_tecnicas (company_id, codigo, nome, categoria, descricao, unidade, tipo_ficha, modelo_id, plant_id, revisao, preco_praticado, ativo)
  VALUES (p_company_id, v_cod, v_nome, CASE WHEN v_tipo = 'opcional' THEN 'Opcional' ELSE 'Implementos rodoviários' END, v_desc, 'UN', v_tipo,
          CASE WHEN v_tipo = 'opcional' THEN v_modelo END, v_plant, 0, v_preco, true)
  RETURNING id INTO v_id;
  IF v_tipo = 'modelo' THEN
    INSERT INTO ficha_conjunto (company_id, ficha_id, nome, ordem, criado_por)
    SELECT p_company_id, v_id, r.nome, r.ordem, auth.uid() FROM ind_ramo_preset r WHERE r.ramo = 'metalmecanica' AND r.tipo = 'conjunto';
  END IF;
  PERFORM public.fn__mm_log(p_company_id, v_id, CASE WHEN v_tipo = 'opcional' THEN 'Opcional criado: ' ELSE 'Modelo criado: ' END || v_nome);
  IF v_tipo = 'opcional' THEN PERFORM public.fn__mm_log(p_company_id, v_modelo, 'Opcional incluído: ' || v_nome); END IF;
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_ficha_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_ficha_salvar(uuid, jsonb) TO authenticated, service_role;

-- 2.4) Exclui (rastreável) um modelo ou opcional: marca excluido_em/por (os opcionais do modelo vão junto).
CREATE OR REPLACE FUNCTION public.fn_mm_ficha_excluir(p_company_id uuid, p_ficha_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_tipo text; v_modelo uuid; v_nome text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_tipo := public.fn__mm_ficha_assert(p_company_id, p_ficha_id);
  SELECT modelo_id, nome INTO v_modelo, v_nome FROM fichas_tecnicas WHERE id = p_ficha_id;
  UPDATE fichas_tecnicas SET excluido_em = now(), excluido_por = auth.uid(), ativo = false
   WHERE company_id = p_company_id AND excluido_em IS NULL AND (id = p_ficha_id OR modelo_id = p_ficha_id);
  IF v_modelo IS NOT NULL THEN PERFORM public.fn__mm_log(p_company_id, v_modelo, 'Opcional excluído: ' || v_nome); END IF;
  RETURN jsonb_build_object('ok', true, 'tipo', v_tipo);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_ficha_excluir(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_ficha_excluir(uuid, uuid) TO authenticated, service_role;

-- 2.5) Conjunto: cria/renomeia/exclui
CREATE OR REPLACE FUNCTION public.fn_mm_conjunto_salvar(p_company_id uuid, p_ficha_id uuid, p_id uuid, p_nome text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_nome text := NULLIF(btrim(COALESCE(p_nome, '')), ''); v_id uuid := p_id; v_antigo text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mm_ficha_assert(p_company_id, p_ficha_id);
  IF v_nome IS NULL THEN RAISE EXCEPTION 'Dê um nome ao conjunto.'; END IF;
  IF v_id IS NULL THEN
    INSERT INTO ficha_conjunto (company_id, ficha_id, nome, ordem, criado_por)
    VALUES (p_company_id, p_ficha_id, v_nome, (SELECT COALESCE(max(ordem), 0) + 1 FROM ficha_conjunto WHERE ficha_id = p_ficha_id AND excluido_em IS NULL), auth.uid())
    RETURNING id INTO v_id;
    PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Conjunto incluído: ' || v_nome);
  ELSE
    SELECT nome INTO v_antigo FROM ficha_conjunto WHERE id = v_id AND ficha_id = p_ficha_id AND excluido_em IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Conjunto não encontrado.'; END IF;
    UPDATE ficha_conjunto SET nome = v_nome, updated_at = now() WHERE id = v_id;
    PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Conjunto renomeado: ' || v_antigo || ' → ' || v_nome);
  END IF;
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_conjunto_salvar(uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_conjunto_salvar(uuid, uuid, uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_mm_conjunto_excluir(p_company_id uuid, p_conjunto_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_k record;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT * INTO v_k FROM ficha_conjunto WHERE id = p_conjunto_id AND company_id = p_company_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conjunto não encontrado.'; END IF;
  UPDATE ficha_conjunto SET excluido_em = now(), excluido_por = auth.uid() WHERE id = p_conjunto_id;
  UPDATE ficha_itens SET excluido_em = now(), excluido_por = auth.uid() WHERE conjunto_id = p_conjunto_id AND excluido_em IS NULL;
  UPDATE ficha_passo SET excluido_em = now(), excluido_por = auth.uid() WHERE conjunto_id = p_conjunto_id AND excluido_em IS NULL;
  PERFORM public.fn__mm_log(p_company_id, v_k.ficha_id, 'Conjunto excluído: ' || v_k.nome);
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_conjunto_excluir(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_conjunto_excluir(uuid, uuid) TO authenticated, service_role;

-- 2.6) Busca no estoque da GE (itens ativos da empresa; até 30)
CREATE OR REPLACE FUNCTION public.fn_mm_estoque_buscar(p_company_id uuid, p_termo text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_t text := NULLIF(btrim(COALESCE(p_termo, '')), '');
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'codigo', e.codigo, 'nome', e.nome, 'unidade', e.unidade,
            'custo', COALESCE(NULLIF(e.preco_custo_medio, 0), e.preco_custo), 'estimado', COALESCE(e.preco_custo_medio, 0) = 0, 'kg_m', e.peso_liquido,
            'categoria', e.categoria) ORDER BY e.codigo)
    FROM (SELECT * FROM erp_produtos e WHERE e.company_id = p_company_id AND e.deleted_at IS NULL AND COALESCE(e.ativo, true)
            AND (v_t IS NULL OR e.codigo ILIKE '%' || v_t || '%' OR e.nome ILIKE '%' || v_t || '%')
          ORDER BY (e.codigo ILIKE v_t || '%') DESC NULLS LAST, e.codigo LIMIT 30) e), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_estoque_buscar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_estoque_buscar(uuid, text) TO authenticated, service_role;

-- 2.7) Item (material ou terceiro). p_dados:
--   {id?, conjunto_id?, tipo_item, produto_id? | novo_item {codigo, nome, unidade, custo, kg_m?},
--    metodo ('direto'|'chapa_m2'|'perfil_m'), params {...}, perda_pct, acao_opcional?, substitui_produto_id?,
--    (terceiro) nome, valor, fornecedor, obs}
CREATE OR REPLACE FUNCTION public.fn_mm_item_salvar(p_company_id uuid, p_ficha_id uuid, p_dados jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_tipo_ficha text; v_id uuid := NULLIF(p_dados->>'id', '')::uuid;
  v_conj uuid := NULLIF(p_dados->>'conjunto_id', '')::uuid;
  v_tipo text := COALESCE(NULLIF(p_dados->>'tipo_item', ''), 'material');
  v_prod uuid := NULLIF(p_dados->>'produto_id', '')::uuid;
  v_novo jsonb := p_dados->'novo_item';
  v_metodo text := COALESCE(NULLIF(p_dados->>'metodo', ''), 'direto');
  v_params jsonb := COALESCE(p_dados->'params', '{}'::jsonb);
  v_perda numeric := COALESCE(NULLIF(p_dados->>'perda_pct', '')::numeric, 0);
  v_acao text := NULLIF(p_dados->>'acao_opcional', '');
  v_subst uuid := NULLIF(p_dados->>'substitui_produto_id', '')::uuid;
  v_e record; v_calc jsonb; v_nome text; v_valor numeric; v_ordem int; v_cod text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_tipo_ficha := public.fn__mm_ficha_assert(p_company_id, p_ficha_id);
  IF v_conj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ficha_conjunto k WHERE k.id = v_conj AND k.ficha_id = p_ficha_id AND k.excluido_em IS NULL) THEN
    RAISE EXCEPTION 'Conjunto não encontrado nesta ficha.'; END IF;
  IF v_tipo_ficha = 'modelo' AND v_conj IS NULL AND v_id IS NULL THEN RAISE EXCEPTION 'Escolha o conjunto do item.'; END IF;
  IF v_perda < 0 OR v_perda >= 100 THEN RAISE EXCEPTION 'A perda precisa ficar entre 0 e 99%%.'; END IF;
  IF v_tipo_ficha = 'opcional' THEN
    v_acao := COALESCE(v_acao, 'soma');
    IF v_acao = 'troca' AND v_subst IS NULL THEN RAISE EXCEPTION 'Escolha o item do modelo que este opcional troca.'; END IF;
  ELSE
    v_acao := NULL; v_subst := NULL;
  END IF;
  v_ordem := COALESCE(NULLIF(p_dados->>'ordem', '')::int,
                      (SELECT COALESCE(max(ordem), 0) + 1 FROM ficha_itens WHERE ficha_id = p_ficha_id AND conjunto_id IS NOT DISTINCT FROM v_conj));

  IF v_tipo = 'terceiro' THEN
    v_nome := NULLIF(btrim(COALESCE(p_dados->>'nome', '')), '');
    v_valor := NULLIF(p_dados->>'valor', '')::numeric;
    IF v_nome IS NULL THEN RAISE EXCEPTION 'Descreva o serviço de terceiro.'; END IF;
    IF v_valor IS NULL OR v_valor < 0 THEN RAISE EXCEPTION 'Informe o valor do serviço por unidade do modelo.'; END IF;
    IF v_id IS NULL THEN
      INSERT INTO ficha_itens (ficha_id, conjunto_id, ordem, nome, unidade, quantidade, preco_unitario, fornecedor, obs, tipo_item, perda_pct, acao_opcional)
      VALUES (p_ficha_id, v_conj, v_ordem, v_nome, 'SV', 1, v_valor, NULLIF(btrim(COALESCE(p_dados->>'fornecedor', '')), ''),
              NULLIF(btrim(COALESCE(p_dados->>'obs', '')), ''), 'terceiro', 0, v_acao)
      RETURNING id INTO v_id;
      PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Terceiro incluído: ' || v_nome || ' · ' || public.fn__mm_brl(v_valor));
    ELSE
      UPDATE ficha_itens SET nome = v_nome, preco_unitario = v_valor, fornecedor = NULLIF(btrim(COALESCE(p_dados->>'fornecedor', '')), ''),
             obs = NULLIF(btrim(COALESCE(p_dados->>'obs', '')), ''), updated_at = now()
       WHERE id = v_id AND ficha_id = p_ficha_id AND excluido_em IS NULL AND tipo_item = 'terceiro';
      IF NOT FOUND THEN RAISE EXCEPTION 'Serviço não encontrado nesta ficha.'; END IF;
      PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Terceiro alterado: ' || v_nome || ' · ' || public.fn__mm_brl(v_valor));
    END IF;
    RETURN v_id;
  END IF;

  -- material: item do estoque (cria no estoque da GE quando não existe)
  IF v_prod IS NULL AND v_novo IS NOT NULL THEN
    v_cod := NULLIF(btrim(COALESCE(v_novo->>'codigo', '')), '');
    IF v_cod IS NULL OR NULLIF(btrim(COALESCE(v_novo->>'nome', '')), '') IS NULL THEN RAISE EXCEPTION 'Para criar o item no estoque, informe código e descrição.'; END IF;
    SELECT id INTO v_prod FROM erp_produtos WHERE company_id = p_company_id AND codigo = v_cod AND deleted_at IS NULL LIMIT 1;
    IF v_prod IS NULL THEN
      INSERT INTO erp_produtos (company_id, codigo, nome, tipo, unidade, unidade_compra, unidade_inventario, fator_conversao, preco_custo, peso_liquido,
                                uso_venda, uso_compra, uso_producao, ativo, classificacao_bom)
      VALUES (p_company_id, v_cod, btrim(v_novo->>'nome'), 'produto', upper(COALESCE(NULLIF(btrim(v_novo->>'unidade'), ''), 'UN')),
              upper(COALESCE(NULLIF(btrim(v_novo->>'unidade'), ''), 'UN')), upper(COALESCE(NULLIF(btrim(v_novo->>'unidade'), ''), 'UN')), 1,
              NULLIF(v_novo->>'custo', '')::numeric, NULLIF(v_novo->>'kg_m', '')::numeric, false, true, true, true, 'material')
      RETURNING id INTO v_prod;
      PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Item criado no estoque: ' || v_cod || ' ' || btrim(v_novo->>'nome'));
    END IF;
  END IF;
  IF v_prod IS NULL THEN RAISE EXCEPTION 'Escolha o item do estoque (ou crie um novo).'; END IF;
  SELECT * INTO v_e FROM erp_produtos WHERE id = v_prod AND company_id = p_company_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item do estoque não encontrado nesta empresa.'; END IF;
  IF v_metodo NOT IN ('direto','chapa_m2','perfil_m') THEN v_metodo := 'direto'; END IF;
  IF v_metodo = 'direto' AND NOT (v_params ? 'quantidade') THEN v_params := jsonb_build_object('quantidade', p_dados->>'quantidade'); END IF;
  v_calc := public.fn__mm_item_calcular(v_metodo, v_params, v_e.unidade, v_e.peso_liquido);
  IF v_subst IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_produtos x WHERE x.id = v_subst AND x.company_id = p_company_id) THEN
    RAISE EXCEPTION 'Item trocado não encontrado.'; END IF;

  IF v_id IS NULL THEN
    INSERT INTO ficha_itens (ficha_id, conjunto_id, produto_id, ordem, codigo, nome, unidade, quantidade, perda_pct, tipo_item,
                             metodo_coeficiente, calculo_params, memoria_calculo, acao_opcional, substitui_produto_id)
    VALUES (p_ficha_id, v_conj, v_prod, v_ordem, v_e.codigo, v_e.nome, v_calc->>'unidade', (v_calc->>'quantidade')::numeric, v_perda, 'material',
            v_metodo, v_params, v_calc->>'memoria', v_acao, v_subst)
    RETURNING id INTO v_id;
    PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Material incluído: ' || v_e.codigo || ' ' || v_e.nome || ' · ' ||
      public.fn__mm_num((v_calc->>'quantidade')::numeric) || ' ' || (v_calc->>'unidade') ||
      CASE WHEN v_perda > 0 THEN ' · perda ' || v_perda || '%' ELSE '' END);
  ELSE
    UPDATE ficha_itens SET produto_id = v_prod, codigo = v_e.codigo, nome = v_e.nome, unidade = v_calc->>'unidade',
           quantidade = (v_calc->>'quantidade')::numeric, perda_pct = v_perda, metodo_coeficiente = v_metodo, calculo_params = v_params,
           memoria_calculo = v_calc->>'memoria', acao_opcional = v_acao, substitui_produto_id = v_subst, updated_at = now()
     WHERE id = v_id AND ficha_id = p_ficha_id AND excluido_em IS NULL AND tipo_item = 'material';
    IF NOT FOUND THEN RAISE EXCEPTION 'Material não encontrado nesta ficha.'; END IF;
    PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Material alterado: ' || v_e.codigo || ' ' || v_e.nome || ' · ' ||
      public.fn__mm_num((v_calc->>'quantidade')::numeric) || ' ' || (v_calc->>'unidade') ||
      CASE WHEN v_perda > 0 THEN ' · perda ' || v_perda || '%' ELSE '' END);
  END IF;
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_item_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_item_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_mm_item_excluir(p_company_id uuid, p_item_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_i record;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT i.* INTO v_i FROM ficha_itens i JOIN fichas_tecnicas f ON f.id = i.ficha_id
   WHERE i.id = p_item_id AND f.company_id = p_company_id AND i.excluido_em IS NULL AND f.tipo_ficha IN ('modelo','opcional');
  IF NOT FOUND THEN RAISE EXCEPTION 'Item não encontrado.'; END IF;
  UPDATE ficha_itens SET excluido_em = now(), excluido_por = auth.uid() WHERE id = p_item_id;
  PERFORM public.fn__mm_log(p_company_id, v_i.ficha_id, CASE WHEN v_i.tipo_item = 'terceiro' THEN 'Terceiro excluído: ' ELSE 'Material excluído: ' END ||
    COALESCE(v_i.codigo || ' ', '') || v_i.nome);
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_item_excluir(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_item_excluir(uuid, uuid) TO authenticated, service_role;

-- 2.8) Passo. p_dados {id?, conjunto_id?, nome, tipo, setor_id, cargo_id, pessoas, tempo_min, custo_hora_manual, ordem?}
CREATE OR REPLACE FUNCTION public.fn_mm_passo_salvar(p_company_id uuid, p_ficha_id uuid, p_dados jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_tipo_ficha text; v_id uuid := NULLIF(p_dados->>'id', '')::uuid;
  v_conj uuid := NULLIF(p_dados->>'conjunto_id', '')::uuid;
  v_nome text := NULLIF(btrim(COALESCE(p_dados->>'nome', '')), '');
  v_tipo text := COALESCE(NULLIF(p_dados->>'tipo', ''), 'montagem');
  v_setor uuid := NULLIF(p_dados->>'setor_id', '')::uuid;
  v_cargo uuid := NULLIF(p_dados->>'cargo_id', '')::uuid;
  v_pes numeric := COALESCE(NULLIF(p_dados->>'pessoas', '')::numeric, 1);
  v_tempo numeric := NULLIF(p_dados->>'tempo_min', '')::numeric;
  v_ch numeric := NULLIF(p_dados->>'custo_hora_manual', '')::numeric;
  v_ordem int := NULLIF(p_dados->>'ordem', '')::int;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_tipo_ficha := public.fn__mm_ficha_assert(p_company_id, p_ficha_id);
  IF v_nome IS NULL THEN RAISE EXCEPTION 'Dê um nome ao passo.'; END IF;
  IF v_tipo NOT IN ('corte','dobra','solda','montagem','pintura','eletrica','inspecao','expedicao','outro') THEN v_tipo := 'outro'; END IF;
  IF v_pes < 0 THEN RAISE EXCEPTION 'O número de pessoas não pode ser negativo.'; END IF;
  IF v_tempo IS NOT NULL AND v_tempo <= 0 THEN RAISE EXCEPTION 'O tempo precisa ser maior que zero (ou deixe em branco: "a medir").'; END IF;
  IF v_ch IS NOT NULL AND v_ch <= 0 THEN RAISE EXCEPTION 'O custo/hora estimado precisa ser maior que zero.'; END IF;
  IF v_tipo_ficha = 'modelo' AND v_conj IS NULL AND v_id IS NULL THEN RAISE EXCEPTION 'Escolha o conjunto do passo.'; END IF;
  IF v_conj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ficha_conjunto k WHERE k.id = v_conj AND k.ficha_id = p_ficha_id AND k.excluido_em IS NULL) THEN
    RAISE EXCEPTION 'Conjunto não encontrado nesta ficha.'; END IF;
  IF v_setor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM prod_setor s WHERE s.id = v_setor AND s.company_id = p_company_id) THEN RAISE EXCEPTION 'Setor não encontrado.'; END IF;
  IF v_cargo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM prod_cargo c WHERE c.id = v_cargo AND c.company_id = p_company_id) THEN RAISE EXCEPTION 'Cargo não encontrado.'; END IF;
  IF v_id IS NULL THEN
    INSERT INTO ficha_passo (company_id, ficha_id, conjunto_id, ordem, nome, tipo, setor_id, cargo_id, pessoas, tempo_min, custo_hora_manual, criado_por)
    VALUES (p_company_id, p_ficha_id, v_conj,
            COALESCE(v_ordem, (SELECT COALESCE(max(ordem), 0) + 1 FROM ficha_passo WHERE ficha_id = p_ficha_id AND conjunto_id IS NOT DISTINCT FROM v_conj AND excluido_em IS NULL)),
            v_nome, v_tipo, v_setor, v_cargo, v_pes, v_tempo, v_ch, auth.uid())
    RETURNING id INTO v_id;
    PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Passo incluído: ' || v_nome || COALESCE(' · ' || v_tempo || ' min', ' · a medir') || ' × ' || v_pes || ' pessoa(s)');
  ELSE
    UPDATE ficha_passo SET nome = v_nome, tipo = v_tipo, setor_id = v_setor, cargo_id = v_cargo, pessoas = v_pes, tempo_min = v_tempo,
           custo_hora_manual = v_ch, ordem = COALESCE(v_ordem, ordem), updated_at = now()
     WHERE id = v_id AND ficha_id = p_ficha_id AND excluido_em IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Passo não encontrado nesta ficha.'; END IF;
    PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Passo alterado: ' || v_nome || COALESCE(' · ' || v_tempo || ' min', ' · a medir') || ' × ' || v_pes || ' pessoa(s)');
  END IF;
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_passo_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_passo_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_mm_passo_excluir(p_company_id uuid, p_passo_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_p record;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT * INTO v_p FROM ficha_passo WHERE id = p_passo_id AND company_id = p_company_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Passo não encontrado.'; END IF;
  UPDATE ficha_passo SET excluido_em = now(), excluido_por = auth.uid() WHERE id = p_passo_id;
  PERFORM public.fn__mm_log(p_company_id, v_p.ficha_id, 'Passo excluído: ' || v_p.nome);
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_passo_excluir(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_passo_excluir(uuid, uuid) TO authenticated, service_role;

-- 2.9) Duplicar modelo (conjuntos, itens, passos e opcionais). Nasce na revisão 0, com a trilha "duplicado de".
CREATE OR REPLACE FUNCTION public.fn_mm_modelo_duplicar(p_company_id uuid, p_ficha_id uuid, p_codigo text, p_nome text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_de record; v_novo uuid; k record; o record; v_op uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF public.fn__mm_ficha_assert(p_company_id, p_ficha_id) <> 'modelo' THEN RAISE EXCEPTION 'Só um modelo pode ser duplicado.'; END IF;
  IF NULLIF(btrim(COALESCE(p_nome, '')), '') IS NULL THEN RAISE EXCEPTION 'Dê um nome ao modelo novo.'; END IF;
  SELECT * INTO v_de FROM fichas_tecnicas WHERE id = p_ficha_id;
  INSERT INTO fichas_tecnicas (company_id, codigo, nome, categoria, descricao, unidade, tipo_ficha, plant_id, revisao, preco_praticado, ativo)
  VALUES (p_company_id, NULLIF(btrim(COALESCE(p_codigo, '')), ''), btrim(p_nome), v_de.categoria, v_de.descricao, v_de.unidade, 'modelo', v_de.plant_id, 0, NULL, true)
  RETURNING id INTO v_novo;
  FOR k IN SELECT id, nome FROM ficha_conjunto WHERE ficha_id = p_ficha_id AND excluido_em IS NULL ORDER BY ordem LOOP
    PERFORM public.fn__mm_conjunto_copiar(p_company_id, k.id, v_novo, k.nome);
  END LOOP;
  FOR o IN SELECT * FROM fichas_tecnicas WHERE modelo_id = p_ficha_id AND excluido_em IS NULL ORDER BY codigo LOOP
    INSERT INTO fichas_tecnicas (company_id, codigo, nome, categoria, descricao, unidade, tipo_ficha, modelo_id, plant_id, revisao, preco_praticado, ativo)
    VALUES (p_company_id, o.codigo, o.nome, o.categoria, o.descricao, o.unidade, 'opcional', v_novo, o.plant_id, 0, o.preco_praticado, true)
    RETURNING id INTO v_op;
    PERFORM public.fn__mm_soltos_copiar(p_company_id, o.id, v_op);
  END LOOP;
  PERFORM public.fn__mm_log(p_company_id, v_novo, 'Modelo duplicado de ' || COALESCE(v_de.codigo || ' ', '') || v_de.nome || ' (rev. ' || v_de.revisao || ')');
  RETURN v_novo;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_modelo_duplicar(uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_modelo_duplicar(uuid, uuid, text, text) TO authenticated, service_role;

-- 2.10) Copiar um conjunto de outro modelo para esta ficha
CREATE OR REPLACE FUNCTION public.fn_mm_conjunto_copiar(p_company_id uuid, p_conjunto_id uuid, p_para_ficha_id uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_novo uuid; v_nome text; v_de text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF public.fn__mm_ficha_assert(p_company_id, p_para_ficha_id) <> 'modelo' THEN RAISE EXCEPTION 'Conjuntos só existem no modelo.'; END IF;
  SELECT k.nome, f.nome INTO v_nome, v_de FROM ficha_conjunto k JOIN fichas_tecnicas f ON f.id = k.ficha_id
   WHERE k.id = p_conjunto_id AND k.company_id = p_company_id AND k.excluido_em IS NULL;
  IF v_nome IS NULL THEN RAISE EXCEPTION 'Conjunto de origem não encontrado.'; END IF;
  IF EXISTS (SELECT 1 FROM ficha_conjunto WHERE ficha_id = p_para_ficha_id AND excluido_em IS NULL AND lower(nome) = lower(v_nome)) THEN
    v_nome := v_nome || ' (de ' || v_de || ')';
  END IF;
  v_novo := public.fn__mm_conjunto_copiar(p_company_id, p_conjunto_id, p_para_ficha_id, v_nome);
  PERFORM public.fn__mm_log(p_company_id, p_para_ficha_id, 'Conjunto copiado de ' || v_de || ': ' || v_nome);
  RETURN v_novo;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_conjunto_copiar(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_conjunto_copiar(uuid, uuid, uuid) TO authenticated, service_role;

-- 2.11) Lista de conjuntos de outros modelos (para "Copiar conjunto")
CREATE OR REPLACE FUNCTION public.fn_mm_conjuntos_outros(p_company_id uuid, p_ficha_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'nome', k.nome, 'modelo', COALESCE(f.codigo || ' · ', '') || f.nome,
            'itens', (SELECT count(*) FROM ficha_itens i WHERE i.conjunto_id = k.id AND i.excluido_em IS NULL),
            'passos', (SELECT count(*) FROM ficha_passo p WHERE p.conjunto_id = k.id AND p.excluido_em IS NULL)) ORDER BY f.codigo, f.nome, k.ordem)
    FROM ficha_conjunto k JOIN fichas_tecnicas f ON f.id = k.ficha_id
   WHERE k.company_id = p_company_id AND k.excluido_em IS NULL AND f.excluido_em IS NULL AND f.tipo_ficha = 'modelo' AND f.id <> p_ficha_id), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_conjuntos_outros(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_conjuntos_outros(uuid, uuid) TO authenticated, service_role;

-- 2.12) Publicar revisão: versão +1, resumo (as alterações pendentes) e o retrato do custo de cada item
CREATE OR REPLACE FUNCTION public.fn_mm_revisao_publicar(p_company_id uuid, p_ficha_id uuid, p_resumo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_versao int; v_rev uuid; v_resumo text; v_n int;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mm_ficha_assert(p_company_id, p_ficha_id);
  SELECT count(*) INTO v_n FROM ficha_alteracao WHERE ficha_id = p_ficha_id AND revisao_id IS NULL;
  IF v_n = 0 THEN RAISE EXCEPTION 'Não há alterações desde a última revisão.'; END IF;
  SELECT COALESCE(max(versao), 0) + 1 INTO v_versao FROM ficha_revisao WHERE ficha_id = p_ficha_id;
  v_resumo := COALESCE(NULLIF(btrim(COALESCE(p_resumo, '')), ''),
                       (SELECT string_agg(a.o_que, '; ' ORDER BY a.em) FROM (SELECT o_que, em FROM ficha_alteracao WHERE ficha_id = p_ficha_id AND revisao_id IS NULL ORDER BY em LIMIT 20) a));
  INSERT INTO ficha_revisao (company_id, ficha_id, versao, resumo, custos, por)
  SELECT p_company_id, p_ficha_id, v_versao, left(v_resumo, 2000),
         COALESCE(jsonb_object_agg(e.id, COALESCE(NULLIF(e.preco_custo_medio, 0), e.preco_custo)) FILTER (WHERE e.id IS NOT NULL), '{}'::jsonb), auth.uid()
    FROM (SELECT DISTINCT i.produto_id FROM ficha_itens i WHERE i.ficha_id = p_ficha_id AND i.excluido_em IS NULL AND i.produto_id IS NOT NULL) x
    LEFT JOIN erp_produtos e ON e.id = x.produto_id
  RETURNING id INTO v_rev;
  UPDATE ficha_alteracao SET revisao_id = v_rev WHERE ficha_id = p_ficha_id AND revisao_id IS NULL;
  UPDATE fichas_tecnicas SET revisao = v_versao, updated_at = now() WHERE id = p_ficha_id;
  RETURN jsonb_build_object('ok', true, 'versao', v_versao, 'alteracoes', v_n);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_revisao_publicar(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_revisao_publicar(uuid, uuid, text) TO authenticated, service_role;

-- ============================================================================================================
-- 3) Menu (Modelos e opcionais · Ficha do produto), system_screens e "?" (RD-95)
-- ============================================================================================================
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups, descricao) VALUES
  ('metalmecanica_modelos', 'Modelos e opcionais', '/dashboard/industrial/metalmecanica/modelos', 'industrial', 'metalmecanica', 'Truck', 301, true, true,
   ARRAY['metalmecanica']::text[], ARRAY[]::text[], 'Modelos de reboque e os opcionais que somam ou trocam itens; duplicar modelo.'),
  ('metalmecanica_ficha', 'Ficha do produto', '/dashboard/industrial/metalmecanica/ficha', 'industrial', 'metalmecanica', 'ClipboardList', 302, true, true,
   ARRAY['metalmecanica']::text[], ARRAY[]::text[], 'Conjuntos com materiais do estoque, passos e terceiros; revisão com histórico.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.plan_modules (id, plan_id, module_id)
SELECT gen_random_uuid(), pm.plan_id, m.id FROM (SELECT DISTINCT plan_id FROM public.plan_modules WHERE module_id = 'producao_montar_produto') pm
 CROSS JOIN (VALUES ('metalmecanica_modelos'), ('metalmecanica_ficha')) AS m(id)
 WHERE NOT EXISTS (SELECT 1 FROM public.plan_modules x WHERE x.plan_id = pm.plan_id AND x.module_id = m.id);

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('mm_modelos_opcionais', '/dashboard/industrial/metalmecanica/modelos', 'industria', 'Metal-mecânica · Modelos e opcionais',
   'Tela 201: modelos de reboque com conjuntos, itens, passos e revisão; opcionais que somam ou trocam itens; criar, editar, duplicar e excluir (rastreável).',
   'metalmecanica', 'pronto', 'alta', ARRAY['fn_mm_modelos','fn_mm_ficha_salvar','fn_mm_ficha_excluir','fn_mm_modelo_duplicar']::text[], true, NULL),
  ('mm_ficha_produto', '/dashboard/industrial/metalmecanica/ficha', 'industria', 'Metal-mecânica · Ficha do produto',
   'Tela 202: ficha de montagem por conjunto. Materiais do estoque da GE (busca e cria item), quantidade, perda, chapa kg = m² × mm × 7,85, perfil kg = m × kg/m, memória de cálculo; passos com setor, cargo, pessoas e tempo; serviços de terceiros; copiar conjunto de outro modelo; trilha de alterações e publicar revisão.',
   'metalmecanica', 'pronto', 'alta',
   ARRAY['fn_mm_ficha_obter','fn_mm_ficha_salvar','fn_mm_conjunto_salvar','fn_mm_conjunto_excluir','fn_mm_estoque_buscar','fn_mm_item_salvar','fn_mm_item_excluir','fn_mm_passo_salvar','fn_mm_passo_excluir','fn_mm_conjuntos_outros','fn_mm_conjunto_copiar','fn_mm_revisao_publicar']::text[], true, NULL)
ON CONFLICT (id) DO UPDATE SET rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional,
  modulo = EXCLUDED.modulo, estado_real = EXCLUDED.estado_real, rpcs_chamadas = EXCLUDED.rpcs_chamadas, atualizado_em = now();

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Metal-mecânica · Modelos', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/industrial/metalmecanica/modelos', 'industria', 'publicado'
FROM (VALUES
  ('mm.modelos.tela', 'Modelos e opcionais', 'Cadastre cada modelo de reboque e os opcionais que o cliente pode escolher.', 'O modelo é a base da ficha, do custo e do preço.', 'Reboque boiadeiro 3 eixos + suspensão pneumática', 'Cadastrar cada pedido como um modelo novo.', 1),
  ('mm.modelos.novo', 'Novo modelo', 'Cria o modelo já com os 6 conjuntos do ramo (chassi, carroceria, eixos e suspensão, elétrica, pintura e acabamento, montagem final).', 'Começar a ficha sem montar a estrutura à mão.', 'Reboque boiadeiro 2 eixos', 'Criar sem código e depois não achar na busca.', 2),
  ('mm.modelos.codigo', 'Código', 'Código interno do modelo ou do opcional.', 'Aparece na ficha, no custo e na importação de planilha.', 'RB-3E', 'Repetir o código de outro modelo.', 3),
  ('mm.modelos.nome', 'Nome', 'Nome do modelo como o comercial vende.', 'Identifica o modelo em todas as telas.', 'Reboque boiadeiro 3 eixos', 'Pôr o nome do cliente no lugar do modelo.', 4),
  ('mm.modelos.descricao', 'Descrição', 'Detalhes que diferenciam o modelo (medidas, material).', 'Ajuda vendas e produção a escolher o modelo certo.', 'Carroceria em tubo, piso xadrez 3 mm', 'Deixar vazio em modelos parecidos.', 5),
  ('mm.modelos.preco_praticado', 'Preço praticado', 'O preço que a empresa cobra hoje por este modelo (ou opcional).', 'Comparado com o preço sugerido na tela de custo.', 'R$ 215.000,00', 'Informar o preço com desconto de um pedido específico.', 6),
  ('mm.modelos.opcionais', 'Opcionais', 'Itens que o cliente escolhe a mais. Somam materiais e passos, ou trocam um item do modelo por outro.', 'O custo e o preço do opcional saem separados.', 'Suspensão pneumática troca o feixe de molas', 'Criar um modelo novo para cada opcional.', 7),
  ('mm.modelos.novo_opcional', 'Novo opcional', 'Cria um opcional deste modelo. Depois inclua os itens (soma ou troca) e os passos na ficha.', 'Oferecer variações sem duplicar o modelo.', 'Caixa de ferramentas', 'Esquecer de dizer qual item é trocado.', 8),
  ('mm.modelos.duplicar', 'Duplicar modelo', 'Copia o modelo inteiro (conjuntos, materiais, passos, terceiros e opcionais) com novo código e nome.', 'Criar uma variação em segundos e ajustar só o que muda.', 'Duplicar 2 eixos para criar o 3 eixos', 'Duplicar e não revisar as quantidades.', 9),
  ('mm.modelos.excluir', 'Excluir', 'Tira o modelo (e os opcionais dele) da lista. Fica registrado quem excluiu e quando.', 'Limpar modelos que não são mais vendidos.', 'Modelo descontinuado', 'Excluir em vez de duplicar e ajustar.', 10),
  ('mm.modelos.revisao', 'Revisão', 'A versão publicada da ficha e quantas alterações estão pendentes.', 'Mostra se a ficha mudou desde a última revisão.', 'rev. 2 · 3 alterações pendentes', 'Mudar a ficha e não publicar a revisão.', 11),
  ('mm.modelos.abrir_ficha', 'Abrir ficha', 'Abre a ficha do modelo ou opcional para editar materiais, passos e terceiros.', 'Montar a ficha de cada conjunto.', 'Abrir RB-3E', 'Editar o modelo errado.', 12)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Metal-mecânica · Ficha', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/industrial/metalmecanica/ficha', 'industria', 'publicado'
FROM (VALUES
  ('mm.ficha.tela', 'Ficha do produto', 'Monte o reboque por conjunto: materiais do estoque, passos e serviços de terceiros.', 'É a base do custo, do preço e da produtividade.', 'Chassi: viga I, perfil U, chapa 6,3 mm, solda', 'Lançar material fora do conjunto certo.', 1),
  ('mm.ficha.escolher', 'Ficha', 'Escolha o modelo ou o opcional que vai editar.', 'Cada um tem a sua ficha e a sua revisão.', 'RB-3E · Reboque boiadeiro 3 eixos', 'Editar o opcional achando que é o modelo.', 2),
  ('mm.ficha.conjunto', 'Conjunto', 'Parte do reboque montada por um grupo de passos (chassi, carroceria, eixos e suspensão, elétrica, pintura e acabamento, montagem final).', 'Mostra o custo e as horas por parte do reboque.', 'Chassi', 'Juntar tudo num conjunto só.', 3),
  ('mm.ficha.conjunto_nome', 'Nome do conjunto', 'Nome do conjunto (pode renomear ou incluir outro).', 'Organiza a ficha como a fábrica trabalha.', 'Cabeçalho e lança', 'Nomes genéricos como "Diversos".', 4),
  ('mm.ficha.copiar_conjunto', 'Copiar conjunto de outro modelo', 'Escolha um conjunto pronto de outro modelo; ele entra com materiais, passos e terceiros.', 'Reaproveitar a elétrica ou a pintura entre modelos.', 'Copiar Elétrica do RB-2E', 'Copiar e não ajustar quantidades.', 5),
  ('mm.ficha.materiais', 'Materiais', 'Os itens do estoque usados neste conjunto, com quantidade, perda e custo médio.', 'Somam o custo de materiais do reboque.', 'Viga I 8" · 270 kg · perda 5%', 'Lançar o material com o custo digitado em vez do estoque.', 6),
  ('mm.ficha.item', 'Item do estoque', 'Busque pelo código ou nome. Se não existir, crie o item no estoque aqui mesmo.', 'O custo vem do custo médio do estoque da Gestão Empresarial.', 'MM-011 Viga I 8"', 'Criar item repetido com outro código.', 7),
  ('mm.ficha.novo_item', 'Criar item no estoque', 'Código, descrição, unidade e custo do item novo. Ele entra no estoque da empresa com uso na produção.', 'Nunca deixar material solto, fora do estoque.', 'MM-061 · Chapa 5,00 mm · KG · 7,20', 'Unidade diferente da usada na compra.', 8),
  ('mm.ficha.metodo', 'Como calcular', 'Quantidade direta; chapa por m² e espessura (kg = m² × mm × 7,85); perfil por metros e kg/m (kg = m × kg/m).', 'Converte o desenho em kg para o custo do aço.', 'Chapa 2 m² × 6,3 mm = 98,9 kg', 'Informar kg já calculado e escolher "chapa" de novo.', 9),
  ('mm.ficha.quantidade', 'Quantidade', 'Quanto do item vai em um reboque, na unidade do estoque.', 'Multiplica o custo médio.', '8 pneus', 'Informar a quantidade de um lote de reboques.', 10),
  ('mm.ficha.m2', 'Área (m²)', 'Área de chapa usada no conjunto.', 'Com a espessura, vira kg de aço.', '22 m²', 'Somar a área de chapas de espessuras diferentes.', 11),
  ('mm.ficha.espessura', 'Espessura (mm)', 'Espessura da chapa em milímetros.', 'kg = m² × mm × 7,85 (densidade do aço).', '3,00', 'Digitar em polegadas.', 12),
  ('mm.ficha.metros', 'Metros', 'Comprimento total do perfil no conjunto.', 'Com o kg/m, vira kg de aço.', '18 m de viga I', 'Informar o número de barras em vez de metros.', 13),
  ('mm.ficha.kg_m', 'kg por metro', 'Peso do perfil por metro (tabela do fornecedor). Em branco, usa o peso por metro do cadastro do item.', 'kg = metros × kg/m.', '15,00', 'Usar o peso de outro perfil.', 14),
  ('mm.ficha.perda', 'Perda %', 'Quanto se perde no corte e na montagem.', 'Custo = quantidade × (1 + perda) × custo médio.', '5', 'Colocar a perda dentro da quantidade e de novo aqui.', 15),
  ('mm.ficha.memoria', 'Memória de cálculo', 'A conta que gerou a quantidade.', 'Conferir e explicar a quantidade.', '18 m × 15 kg/m = 270 kg', 'Ignorar quando o valor parece estranho.', 16),
  ('mm.ficha.custo_unit', 'Custo unitário', 'Custo médio do estoque; sem custo médio, o último custo, marcado "estimado".', 'Base do custo do material.', 'R$ 8,90/kg', 'Achar que "estimado" é o custo real.', 17),
  ('mm.ficha.acao_opcional', 'Soma ou troca', 'Soma: o item entra a mais. Troca: o item entra no lugar de um item do modelo.', 'Calcula a diferença de custo do opcional.', 'Troca feixe de molas por suspensão pneumática', 'Marcar soma quando o item substitui outro.', 18),
  ('mm.ficha.substitui', 'Item trocado', 'O item do modelo que sai quando o opcional é escolhido.', 'O custo dele é descontado do opcional.', 'MM-031 Feixe de molas', 'Escolher um item que não está no modelo.', 19),
  ('mm.ficha.passos', 'Passos', 'O trabalho feito no conjunto: corte, dobra, solda, montagem, pintura, elétrica, inspeção.', 'Viram horas de mão de obra no custo e entram no Medir.', 'Soldar o chassi · 960 min · 2 soldadores', 'Juntar trabalhos diferentes num passo só.', 20),
  ('mm.ficha.passo_nome', 'Nome do passo', 'O nome do trabalho, como a equipe chama.', 'Aparece no custo e na medição.', 'Montar e soldar o chassi', 'Nomes como "Passo 1".', 21),
  ('mm.ficha.passo_tipo', 'Tipo', 'Corte, dobra, solda, montagem, pintura, elétrica, inspeção, expedição ou outro.', 'Agrupa as horas por tipo de trabalho.', 'Solda', 'Marcar tudo como montagem.', 22),
  ('mm.ficha.setor', 'Setor', 'Onde o passo acontece.', 'Soma as horas por setor.', 'Solda/Chassi', 'Deixar sem setor.', 23),
  ('mm.ficha.cargo', 'Cargo', 'Quem faz o passo. O custo/hora vem da folha (3 pessoas ou mais no cargo).', 'Transforma tempo em reais.', 'Soldador', 'Deixar sem cargo: o passo fica sem custo.', 24),
  ('mm.ficha.pessoas', 'Pessoas', 'Quantas pessoas fazem o passo ao mesmo tempo.', 'Horas de mão de obra = tempo × pessoas.', '2', 'Contar o setor inteiro.', 25),
  ('mm.ficha.tempo', 'Tempo (min)', 'Minutos do passo para um reboque. Em branco = "a medir".', 'Base do custo de mão de obra e do tempo padrão.', '960', 'Informar horas no campo de minutos.', 26),
  ('mm.ficha.custo_hora_manual', 'Custo/hora estimado', 'Use só quando o cargo ainda não tem folha: o valor fica marcado "estimado".', 'Ter custo antes da folha.', '30,00', 'Deixar o estimado depois que a folha existe.', 27),
  ('mm.ficha.terceiros', 'Serviços de terceiros', 'Serviços feitos fora: jateamento, galvanização, alinhamento.', 'Somam no custo do conjunto.', 'Jateamento · R$ 3.500', 'Lançar o serviço como material.', 28),
  ('mm.ficha.terceiro_nome', 'Serviço', 'Descrição do serviço contratado.', 'Identifica o serviço no custo.', 'Galvanização de peças pequenas', 'Descrição vaga como "serviço".', 29),
  ('mm.ficha.terceiro_valor', 'Valor por reboque', 'Quanto o serviço custa por reboque.', 'Entra direto no custo do conjunto.', '2.400,00', 'Informar o valor de um lote.', 30),
  ('mm.ficha.fornecedor', 'Fornecedor', 'Quem faz o serviço (opcional).', 'Referência para compras.', 'Galvanizadora Exemplo', 'Deixar o fornecedor no campo do serviço.', 31),
  ('mm.ficha.salvar', 'Salvar', 'Grava a linha e registra a alteração na trilha da ficha.', 'Toda mudança fica com quem fez e quando.', 'Salvar material', 'Fechar sem salvar.', 32),
  ('mm.ficha.excluir', 'Excluir', 'Tira a linha da ficha. Fica registrado na trilha.', 'Corrigir lançamento errado.', 'Excluir disco flap', 'Excluir em vez de editar a quantidade.', 33),
  ('mm.ficha.revisao', 'Revisão', 'Versão publicada da ficha e as alterações ainda não publicadas.', 'Saber o que mudou e quando.', 'rev. 1 · 4 alterações pendentes', 'Mudar e não publicar.', 34),
  ('mm.ficha.publicar', 'Publicar revisão', 'Fecha uma nova versão da ficha com o resumo das mudanças e o retrato do custo de cada item.', 'Base do aviso "custo subiu desde a última revisão".', 'rev. 2 · troca de chapa 3,00 por 2,65 mm', 'Publicar sem resumo do que mudou.', 35),
  ('mm.ficha.resumo', 'Resumo da revisão', 'O que mudou nesta versão. Em branco, o sistema junta as alterações pendentes.', 'Histórico claro para engenharia e custos.', 'Chapa do piso trocada para 2,65 mm', 'Escrever só "ajustes".', 36),
  ('mm.ficha.historico', 'Histórico', 'Todas as alterações (o que, quem, quando) e as revisões publicadas.', 'Rastreabilidade da ficha.', 'Material alterado: MM-011 · 23 m', 'Procurar mudança fora da ficha.', 37)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
