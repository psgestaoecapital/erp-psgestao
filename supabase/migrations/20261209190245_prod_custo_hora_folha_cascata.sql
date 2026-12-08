-- Produção · P3 do épico do CEO (07/12): CUSTO POR PASSO E POR PRODUTO.
-- Depende de: 20261209190045_prod_montar_produto (P1).
--   * custo/hora do CARGO = Σ custo ÷ Σ horas pagas da competência, tirado da Folha por pessoa (fn__folha_pessoas_calc,
--     a mesma conta da tela Folha por pessoa, #8058). O cargo é ligado aos SETORES e/ou FUNÇÕES da folha (texto exato).
--     Grava um retrato mensal em prod_cargo_custo_hora (fonte 'folha'); sem folha, vale o valor informado ("estimado").
--   * LGPD: retrato só com 3 pessoas ou mais (com menos, o valor revelaria o salário de alguém) e só agregados, sem nome.
--     Ligar e recalcular exige acesso à folha (fn__folha_exigir_acesso: RH e diretoria).
--   * Atualiza sozinho: todo dia 04:40 recalcula as duas últimas competências das empresas que ligaram cargos.
--   * CUSTO DO PRODUTO: cascata por origem MP → MO por passo → utilidades (P4) → R$/kg, com o passo mais caro.
--     MP do corte por kg = custo da origem por kg ÷ (Σ rendimento da origem ÷ 100)  (divisão pelo peso, como os comuns).
-- ADITIVA: 1 tabela nova (prod_cargo_folha_vinculo), 2 colunas novas em tabelas do P1 (prod_cargo_custo_hora.estimado,
-- prod_montagem_origem.custo_mp_kg), RPCs novas com guarda; CREATE OR REPLACE só de função do próprio P1
-- (fn__prod_cargo_custo_hora: passa a devolver "estimado" do retrato da folha). Nenhum dado de cliente é alterado.

-- ============================================================================================================
-- 1) Estrutura
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS public.prod_cargo_folha_vinculo (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id    uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  cargo_id    uuid NOT NULL REFERENCES public.prod_cargo(id) ON DELETE CASCADE,
  tipo        text NOT NULL CHECK (tipo IN ('setor','funcao')),
  valor       text NOT NULL CHECK (btrim(valor) <> ''),   -- texto exato do setor/função na folha
  criado_por  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_prod_cargo_folha_vinculo UNIQUE (cargo_id, tipo, valor)
);
CREATE INDEX IF NOT EXISTS ix_prod_cargo_folha_vinculo_emp ON public.prod_cargo_folha_vinculo (company_id);
ALTER TABLE public.prod_cargo_folha_vinculo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_cargo_folha_vinculo FROM PUBLIC, anon;
GRANT SELECT ON public.prod_cargo_folha_vinculo TO authenticated;
DROP POLICY IF EXISTS prod_cargo_folha_vinculo_sel ON public.prod_cargo_folha_vinculo;
CREATE POLICY prod_cargo_folha_vinculo_sel ON public.prod_cargo_folha_vinculo FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

ALTER TABLE public.prod_cargo_custo_hora ADD COLUMN IF NOT EXISTS estimado boolean NOT NULL DEFAULT false;
ALTER TABLE public.prod_cargo_custo_hora ADD COLUMN IF NOT EXISTS calculado_em timestamptz;
-- custo da matéria-prima (origem) por kg, informado; a cascata mostra "sem dado" enquanto vazio
ALTER TABLE public.prod_montagem_origem ADD COLUMN IF NOT EXISTS custo_mp_kg numeric CHECK (custo_mp_kg IS NULL OR custo_mp_kg >= 0);
ALTER TABLE public.prod_montagem_origem ADD COLUMN IF NOT EXISTS custo_mp_atualizado_em timestamptz;

-- ============================================================================================================
-- 2) Internas (sem guarda; sem EXECUTE para usuário)
-- ============================================================================================================

-- 2.1) Recalcula o retrato da folha de todos os cargos ligados de uma empresa numa competência.
--      Uma só chamada da folha do mês (CTE materializada); pessoa que casa por setor E por função conta uma vez.
CREATE OR REPLACE FUNCTION public.fn__prod_custo_hora_folha_calcular(p_company_id uuid, p_competencia date)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_comp date := date_trunc('month', p_competencia)::date; v_res jsonb := '[]'::jsonb; r record;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);  -- sem sessão (rotina diária) passa; com sessão, só a empresa do usuário
  IF NOT EXISTS (SELECT 1 FROM prod_cargo_folha_vinculo v WHERE v.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', true, 'competencia', v_comp, 'cargos', '[]'::jsonb);
  END IF;
  FOR r IN
    WITH pp AS MATERIALIZED (SELECT * FROM public.fn__folha_pessoas_calc(p_company_id, ARRAY[v_comp])),
    casa AS (
      SELECT DISTINCT v.cargo_id, pp.matricula, pp.custo_total, pp.horas_pagas, pp.estimado
        FROM prod_cargo_folha_vinculo v
        JOIN pp ON (v.tipo = 'setor' AND pp.setor = v.valor) OR (v.tipo = 'funcao' AND pp.funcao = v.valor)
       WHERE v.company_id = p_company_id)
    SELECT c.id AS cargo_id, c.plant_id, c.nome,
           count(k.matricula) AS pessoas,
           COALESCE(sum(k.custo_total) FILTER (WHERE k.horas_pagas > 0), 0) AS custo,
           COALESCE(sum(k.horas_pagas) FILTER (WHERE k.horas_pagas > 0), 0) AS horas,
           COALESCE(bool_or(k.estimado), false) AS estimado
      FROM prod_cargo c
      LEFT JOIN casa k ON k.cargo_id = c.id
     WHERE c.company_id = p_company_id AND EXISTS (SELECT 1 FROM prod_cargo_folha_vinculo v WHERE v.cargo_id = c.id)
     GROUP BY c.id, c.plant_id, c.nome
  LOOP
    IF r.pessoas < 3 OR r.horas <= 0 OR r.custo <= 0 THEN
      -- sem retrato válido: apaga o deste mês (se houver) para não ficar número velho como se fosse da folha
      DELETE FROM prod_cargo_custo_hora k WHERE k.cargo_id = r.cargo_id AND k.fonte = 'folha' AND k.competencia = v_comp;
      v_res := v_res || jsonb_build_object('cargo_id', r.cargo_id, 'nome', r.nome, 'pessoas', r.pessoas, 'gravado', false,
        'motivo', CASE WHEN r.pessoas = 0 THEN 'ninguem_na_folha' WHEN r.pessoas < 3 THEN 'menos_de_3' ELSE 'sem_horas' END);
      CONTINUE;
    END IF;
    INSERT INTO prod_cargo_custo_hora (company_id, plant_id, cargo_id, competencia, fonte, valor, pessoas, horas_pagas, custo_total,
                                       estimado, calculado_em, atualizado_por)
    VALUES (p_company_id, r.plant_id, r.cargo_id, v_comp, 'folha', round(r.custo / r.horas, 2), r.pessoas, round(r.horas, 2), round(r.custo, 2),
            r.estimado, now(), auth.uid())
    ON CONFLICT (cargo_id, fonte, COALESCE(competencia, '1900-01-01'::date)) DO UPDATE
       SET valor = EXCLUDED.valor, pessoas = EXCLUDED.pessoas, horas_pagas = EXCLUDED.horas_pagas, custo_total = EXCLUDED.custo_total,
           estimado = EXCLUDED.estimado, calculado_em = now(), atualizado_por = EXCLUDED.atualizado_por, updated_at = now();
    v_res := v_res || jsonb_build_object('cargo_id', r.cargo_id, 'nome', r.nome, 'pessoas', r.pessoas, 'gravado', true,
      'valor', round(r.custo / r.horas, 2), 'horas_pagas', round(r.horas, 2), 'estimado', r.estimado);
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'competencia', v_comp, 'cargos', v_res);
END $fn$;

-- 2.2) Rotina diária: as duas últimas competências da folha de cada empresa que ligou cargo.
CREATE OR REPLACE FUNCTION public.fn__prod_custo_hora_folha_rotina()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE e uuid; c date; n int := 0;
BEGIN
  FOR e IN SELECT DISTINCT v.company_id FROM prod_cargo_folha_vinculo v LOOP
    FOR c IN SELECT f.competencia FROM (SELECT DISTINCT competencia FROM folha_competencia WHERE company_id = e) f
              ORDER BY f.competencia DESC LIMIT 2 LOOP
      BEGIN
        PERFORM public.fn__prod_custo_hora_folha_calcular(e, c);
        n := n + 1;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'custo/hora pela folha: empresa % competência %: %', e, c, SQLERRM;
      END;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'calculos', n);
END $fn$;

-- 2.3) Custo/hora do cargo (substitui a do P1): o retrato da folha agora diz se a folha do mês está "estimada".
CREATE OR REPLACE FUNCTION public.fn__prod_cargo_custo_hora(p_company_id uuid, p_plant_id uuid, p_cargo_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE r record; v_funcao uuid; v_rh jsonb; v_comp date := date_trunc('month', COALESCE(p_competencia, current_date))::date;
BEGIN
  IF p_cargo_id IS NULL THEN RETURN jsonb_build_object('valor', NULL, 'fonte', 'sem_cargo', 'estimado', true); END IF;
  SELECT * INTO r FROM prod_cargo_custo_hora k
   WHERE k.cargo_id = p_cargo_id AND k.company_id = p_company_id AND k.fonte = 'folha' AND k.competencia <= v_comp
   ORDER BY k.competencia DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('valor', r.valor, 'fonte', 'folha', 'competencia', r.competencia, 'estimado', COALESCE(r.estimado, false),
      'pessoas', r.pessoas, 'horas_pagas', r.horas_pagas, 'atrasada', r.competencia < v_comp);
  END IF;
  SELECT c.funcao_mao_obra_id INTO v_funcao FROM prod_cargo c WHERE c.id = p_cargo_id;
  IF v_funcao IS NOT NULL THEN
    v_rh := public.fn_funcao_custo_hora(v_funcao);
    IF (v_rh->>'custo_hora') IS NOT NULL THEN
      RETURN jsonb_build_object('valor', (v_rh->>'custo_hora')::numeric, 'fonte', 'ficha_rh', 'estimado', COALESCE(v_rh->>'origem', '') = 'manual');
    END IF;
  END IF;
  SELECT * INTO r FROM prod_cargo_custo_hora k WHERE k.cargo_id = p_cargo_id AND k.company_id = p_company_id AND k.fonte = 'manual' AND k.competencia IS NULL;
  IF FOUND THEN RETURN jsonb_build_object('valor', r.valor, 'fonte', 'manual', 'estimado', true); END IF;
  RETURN jsonb_build_object('valor', NULL, 'fonte', 'sem_dado', 'estimado', true);
END $fn$;

-- 2.4) Cascata do produto: MO do P1 + MP da origem + utilidades (P4) + passo mais caro, por origem.
CREATE OR REPLACE FUNCTION public.fn__prod_custo_cascata(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_mo jsonb; v_kg numeric; o jsonb; v_out jsonb := '[]'::jsonb; v_mp_kg_origem numeric; v_mp numeric; v_mo_kg numeric;
  v_util numeric; v_total numeric; v_caro jsonb; v_pend jsonb;
BEGIN
  v_mo := public.fn__prod_custo_produto(p_company_id, p_plant_id, p_produto_id, p_competencia);
  v_kg := (v_mo->>'kg_peca')::numeric;
  FOR o IN SELECT * FROM jsonb_array_elements(v_mo->'origens') LOOP
    SELECT mo.custo_mp_kg INTO v_mp_kg_origem FROM prod_montagem_origem mo
     WHERE mo.company_id = p_company_id AND mo.plant_id = p_plant_id AND mo.origem_produto_id = (o->>'origem_produto_id')::uuid;
    -- MP por kg do corte: o kg da origem se espalha pelo kg que sai dela (divisão pelo peso)
    v_mp := CASE WHEN v_mp_kg_origem IS NOT NULL AND (o->>'soma_rendimento_pct')::numeric > 0
                 THEN round(v_mp_kg_origem / ((o->>'soma_rendimento_pct')::numeric / 100.0), 4) END;
    v_mo_kg := (o->>'mo_rs_kg')::numeric;
    v_util := NULL;   -- P4 (Utilidades) preenche; até lá, "sem dado"
    v_total := COALESCE(v_mp, 0) + COALESCE(v_mo_kg, 0) + COALESCE(v_util, 0);
    -- passo mais caro, em R$/kg do corte
    SELECT p || jsonb_build_object('rs_kg', round((p->>'custo_peca')::numeric / v_kg, 4)) INTO v_caro
      FROM jsonb_array_elements(o->'passos') p
     WHERE (p->>'custo_peca') IS NOT NULL AND (p->>'custo_peca')::numeric > 0 AND v_kg > 0
     ORDER BY (p->>'custo_peca')::numeric DESC LIMIT 1;
    v_pend := COALESCE(o->'pendencias', '[]'::jsonb);
    IF v_mp IS NULL THEN v_pend := v_pend || to_jsonb('sem_custo_mp'::text); END IF;
    v_pend := v_pend || to_jsonb('sem_utilidades'::text);
    v_out := v_out || (o || jsonb_build_object(
      'custo_mp_kg_origem', v_mp_kg_origem, 'mp_rs_kg', v_mp, 'mo_rs_kg', v_mo_kg, 'utilidades_rs_kg', v_util,
      'total_rs_kg', round(v_total, 4), 'total_completo', v_mp IS NOT NULL AND v_mo_kg IS NOT NULL AND v_util IS NOT NULL,
      'passo_mais_caro', v_caro,
      'passos', (SELECT COALESCE(jsonb_agg(p || jsonb_build_object('rs_kg', CASE WHEN v_kg > 0 AND (p->>'custo_peca') IS NOT NULL
                                                                            THEN round((p->>'custo_peca')::numeric / v_kg, 4) END)), '[]'::jsonb)
                   FROM jsonb_array_elements(o->'passos') p),
      'pendencias', (SELECT COALESCE(jsonb_agg(DISTINCT x), '[]'::jsonb) FROM jsonb_array_elements_text(v_pend) x)));
  END LOOP;
  RETURN v_mo || jsonb_build_object('origens', v_out);
END $fn$;

REVOKE ALL ON FUNCTION public.fn__prod_custo_hora_folha_calcular(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn__prod_custo_hora_folha_rotina() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn__prod_cargo_custo_hora(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn__prod_custo_cascata(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;

-- ============================================================================================================
-- 3) RPCs da tela "Custo do produto" (guarda de planta em todas; folha exige acesso à folha)
-- ============================================================================================================

-- 3.1) Lista dos produtos montados com o R$/kg (para escolher na tela)
CREATE OR REPLACE FUNCTION public.fn_prod_custo_produtos(p_company_id uuid, p_plant_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'codigo', p.codigo, 'nome', p.nome) ORDER BY p.codigo), '[]'::jsonb) INTO v
    FROM prod_produto p
   WHERE p.company_id = p_company_id AND p.plant_id = p_plant_id AND p.ativo
     AND EXISTS (SELECT 1 FROM prod_passo pa WHERE pa.produto_id = p.id AND pa.excluido_em IS NULL);
  RETURN jsonb_build_object('ok', true, 'produtos', v);
END $fn$;

-- 3.2) A cascata de um produto numa competência (padrão: mês atual)
CREATE OR REPLACE FUNCTION public.fn_prod_custo_produto_cascata(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_prod jsonb; v_cargos jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT jsonb_build_object('id', p.id, 'codigo', p.codigo, 'nome', p.nome) INTO v_prod
    FROM prod_produto p WHERE p.id = p_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id;
  IF v_prod IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Produto não encontrado nesta planta.'); END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.nome) ORDER BY c.nome), '[]'::jsonb) INTO v_cargos
    FROM prod_cargo c WHERE c.company_id = p_company_id AND c.plant_id = p_plant_id AND COALESCE(c.ativo, true);
  RETURN public.fn__prod_custo_cascata(p_company_id, p_plant_id, p_produto_id, p_competencia)
         || jsonb_build_object('produto', v_prod, 'nomes_cargos', v_cargos);
END $fn$;

-- 3.3) Custo da matéria-prima (origem) por kg
CREATE OR REPLACE FUNCTION public.fn_prod_origem_custo_mp_salvar(p_company_id uuid, p_plant_id uuid, p_origem_produto_id uuid, p_valor numeric)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE n int;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF p_valor IS NOT NULL AND p_valor < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'O custo não pode ser negativo.'); END IF;
  UPDATE prod_montagem_origem SET custo_mp_kg = p_valor, custo_mp_atualizado_em = now(), updated_at = now()
   WHERE company_id = p_company_id AND plant_id = p_plant_id AND origem_produto_id = p_origem_produto_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Esta origem ainda não foi montada. Ligue a origem em Montar produto.'); END IF;
  RETURN jsonb_build_object('ok', true);
END $fn$;

-- 3.4) Folha: opções para ligar (setores e funções da competência, só contagem; R$/h só de grupo com 3+ pessoas)
CREATE OR REPLACE FUNCTION public.fn_prod_custo_hora_folha_opcoes(p_company_id uuid, p_plant_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_comp date; v_comps jsonb; v_grupos jsonb; v_cargos jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__folha_exigir_acesso(p_company_id);
  SELECT COALESCE(jsonb_agg(d ORDER BY d DESC), '[]'::jsonb) INTO v_comps
    FROM (SELECT DISTINCT f.competencia AS d FROM folha_competencia f WHERE f.company_id = p_company_id ORDER BY 1 DESC LIMIT 24) x;
  v_comp := COALESCE(date_trunc('month', p_competencia)::date, (SELECT max(f.competencia) FROM folha_competencia f WHERE f.company_id = p_company_id));
  IF v_comp IS NOT NULL THEN
    WITH pp AS MATERIALIZED (SELECT * FROM public.fn__folha_pessoas_calc(p_company_id, ARRAY[v_comp])),
    g AS (
      SELECT 'setor' AS tipo, pp.setor AS valor, count(*) n, sum(pp.custo_total) FILTER (WHERE pp.horas_pagas > 0) c,
             sum(pp.horas_pagas) FILTER (WHERE pp.horas_pagas > 0) h FROM pp WHERE NULLIF(btrim(pp.setor), '') IS NOT NULL GROUP BY pp.setor
      UNION ALL
      SELECT 'funcao', pp.funcao, count(*), sum(pp.custo_total) FILTER (WHERE pp.horas_pagas > 0),
             sum(pp.horas_pagas) FILTER (WHERE pp.horas_pagas > 0) FROM pp WHERE NULLIF(btrim(pp.funcao), '') IS NOT NULL GROUP BY pp.funcao)
    SELECT COALESCE(jsonb_agg(jsonb_build_object('tipo', tipo, 'valor', valor, 'pessoas', n,
             'custo_hora', CASE WHEN n >= 3 AND h > 0 THEN round(c / h, 2) END) ORDER BY tipo DESC, valor), '[]'::jsonb) INTO v_grupos FROM g;
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.nome,
      'setores', (SELECT COALESCE(jsonb_agg(v.valor ORDER BY v.valor), '[]'::jsonb) FROM prod_cargo_folha_vinculo v WHERE v.cargo_id = c.id AND v.tipo = 'setor'),
      'funcoes', (SELECT COALESCE(jsonb_agg(v.valor ORDER BY v.valor), '[]'::jsonb) FROM prod_cargo_folha_vinculo v WHERE v.cargo_id = c.id AND v.tipo = 'funcao'),
      'custo_hora', public.fn__prod_cargo_custo_hora(p_company_id, p_plant_id, c.id, v_comp)) ORDER BY c.nome), '[]'::jsonb) INTO v_cargos
    FROM prod_cargo c WHERE c.company_id = p_company_id AND c.plant_id = p_plant_id AND COALESCE(c.ativo, true);
  RETURN jsonb_build_object('ok', true, 'competencia', v_comp, 'competencias', v_comps, 'grupos', COALESCE(v_grupos, '[]'::jsonb), 'cargos', v_cargos);
END $fn$;

-- 3.5) Liga o cargo aos setores/funções da folha (substitui a ligação) e recalcula a competência pedida (ou a última)
CREATE OR REPLACE FUNCTION public.fn_prod_cargo_folha_vincular(p_company_id uuid, p_plant_id uuid, p_cargo_id uuid,
  p_setores text[], p_funcoes text[], p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_comp date; v_calc jsonb; v_user uuid := auth.uid();
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__folha_exigir_acesso(p_company_id);
  IF NOT EXISTS (SELECT 1 FROM prod_cargo c WHERE c.id = p_cargo_id AND c.company_id = p_company_id AND c.plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Cargo não encontrado nesta planta.');
  END IF;
  DELETE FROM prod_cargo_folha_vinculo WHERE cargo_id = p_cargo_id;
  INSERT INTO prod_cargo_folha_vinculo (company_id, plant_id, cargo_id, tipo, valor, criado_por)
  SELECT DISTINCT p_company_id, p_plant_id, p_cargo_id, t.tipo, t.valor, v_user FROM (
    SELECT 'setor' tipo, unnest(COALESCE(p_setores, ARRAY[]::text[])) valor
    UNION ALL SELECT 'funcao', unnest(COALESCE(p_funcoes, ARRAY[]::text[]))) t
   WHERE NULLIF(btrim(t.valor), '') IS NOT NULL;
  IF NOT EXISTS (SELECT 1 FROM prod_cargo_folha_vinculo WHERE cargo_id = p_cargo_id) THEN
    -- sem ligação: os retratos da folha deixam de valer para este cargo (volta ao valor estimado)
    DELETE FROM prod_cargo_custo_hora WHERE cargo_id = p_cargo_id AND fonte = 'folha';
    RETURN jsonb_build_object('ok', true, 'ligado', false);
  END IF;
  v_comp := COALESCE(date_trunc('month', p_competencia)::date, (SELECT max(f.competencia) FROM folha_competencia f WHERE f.company_id = p_company_id));
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', true, 'ligado', true, 'aviso', 'A empresa ainda não tem folha importada.'); END IF;
  v_calc := public.fn__prod_custo_hora_folha_calcular(p_company_id, v_comp);
  RETURN jsonb_build_object('ok', true, 'ligado', true, 'competencia', v_comp,
    'cargo', (SELECT x FROM jsonb_array_elements(v_calc->'cargos') x WHERE x->>'cargo_id' = p_cargo_id::text LIMIT 1));
END $fn$;

-- 3.6) Recalcula agora (botão "Atualizar pela folha")
CREATE OR REPLACE FUNCTION public.fn_prod_custo_hora_folha_atualizar(p_company_id uuid, p_plant_id uuid, p_competencia date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_comp date;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__folha_exigir_acesso(p_company_id);
  v_comp := COALESCE(date_trunc('month', p_competencia)::date, (SELECT max(f.competencia) FROM folha_competencia f WHERE f.company_id = p_company_id));
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'A empresa ainda não tem folha importada.'); END IF;
  RETURN public.fn__prod_custo_hora_folha_calcular(p_company_id, v_comp);
END $fn$;

REVOKE ALL ON FUNCTION public.fn_prod_custo_produtos(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_custo_produtos(uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_custo_produto_cascata(uuid, uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_custo_produto_cascata(uuid, uuid, uuid, date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_origem_custo_mp_salvar(uuid, uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_origem_custo_mp_salvar(uuid, uuid, uuid, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_custo_hora_folha_opcoes(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_custo_hora_folha_opcoes(uuid, uuid, date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_cargo_folha_vincular(uuid, uuid, uuid, text[], text[], date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_cargo_folha_vincular(uuid, uuid, uuid, text[], text[], date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_prod_custo_hora_folha_atualizar(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_custo_hora_folha_atualizar(uuid, uuid, date) TO authenticated, service_role;

-- ============================================================================================================
-- 4) Rotina diária (04:40; nunca :00/:30)
-- ============================================================================================================
DO $cronblk$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prod-custo-hora-folha-diario') THEN
      PERFORM cron.unschedule('prod-custo-hora-folha-diario');
    END IF;
    PERFORM cron.schedule('prod-custo-hora-folha-diario', '40 4 * * *', $cron$ SELECT public.fn__prod_custo_hora_folha_rotina(); $cron$);
  END IF;
END $cronblk$;

-- ============================================================================================================
-- 5) Menu e "?" (RD-95)
-- ============================================================================================================
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups) VALUES
  ('producao_custo_produto', 'Custo do produto', '/dashboard/produtividade/custo-produto', 'industrial', 'producao', 'Calculator', 2, true, true, NULL, ARRAY[]::text[])
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('prod_custo_produto', '/dashboard/produtividade/custo-produto', 'industria', 'Custo do produto',
   'Cascata do custo por origem: matéria-prima (R$/kg da origem dividido pelo peso que sai dela) → mão de obra por passo (segundos × pessoas × custo/hora ÷ 3600 ÷ kg por peça) → utilidades → R$/kg, com o passo mais caro em destaque. Custo/hora do cargo tirado da folha do mês (setores/funções ligados; retrato só com 3+ pessoas), atualizado sozinho todo dia.',
   'produtividade', 'pronto', 'alta',
   ARRAY['fn_prod_custo_produtos','fn_prod_custo_produto_cascata','fn_prod_origem_custo_mp_salvar','fn_prod_custo_hora_folha_opcoes','fn_prod_cargo_folha_vincular','fn_prod_custo_hora_folha_atualizar']::text[],
   true, NULL)
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional, modulo = EXCLUDED.modulo,
  estado_real = EXCLUDED.estado_real, prioridade_monitoramento = EXCLUDED.prioridade_monitoramento, rpcs_chamadas = EXCLUDED.rpcs_chamadas,
  auditavel_robo = EXCLUDED.auditavel_robo, motivo_nao_auditavel = EXCLUDED.motivo_nao_auditavel, atualizado_em = now();

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Custo do produto', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/produtividade/custo-produto', 'industria', 'publicado'
FROM (VALUES
  ('producao.custo.tela', 'Custo do produto', 'Escolha o produto e o mês. A tela mostra o custo por kg em cascata: matéria-prima, mão de obra de cada passo e utilidades.', 'Saber quanto custa cada kg e qual passo pesa mais.', 'Coxão mole, nov/2026', 'Ler o total sem olhar o que está "sem dado".', 0),
  ('producao.custo.planta', 'Planta', 'Escolha a planta (unidade).', 'Produtos, passos e cargos são da planta.', 'Planta principal', 'Olhar a planta errada.', 0),
  ('producao.custo.produto', 'Produto', 'Escolha um produto já montado (com passos).', 'Mostra quanto custa cada kg desse produto, etapa por etapa.', 'Coxão mole', 'Procurar um produto que ainda não foi montado: monte primeiro em Montar produto.', 1),
  ('producao.custo.competencia', 'Mês', 'O mês de referência do custo/hora.', 'O custo/hora da folha muda todo mês; o custo do produto acompanha.', 'nov/2026', 'Escolher um mês sem folha: vale o último mês com folha ou o valor estimado.', 2),
  ('producao.custo.total_kg', 'Custo por kg', 'Calculado: matéria-prima + mão de obra + utilidades, por kg do produto.', 'É o número para comparar com o preço de venda.', 'R$ 0,06/kg de mão de obra', 'Comparar um total incompleto (com "sem dado") com o preço.', 3),
  ('producao.custo.mp', 'Matéria-prima', 'O custo por kg da peça de origem (ex.: bola com osso).', 'Espalha o custo da origem pelos kg que saem dela (divisão pelo peso).', 'R$ 22,50/kg', 'Informar o preço do produto acabado em vez do da origem.', 4),
  ('producao.custo.mp_valor', 'R$/kg da origem', 'Quanto custa 1 kg da peça de origem.', 'Base da linha de matéria-prima.', '22,50', 'Usar vírgula de milhar: digite só o número.', 5),
  ('producao.custo.mo', 'Mão de obra', 'Calculado pelos passos: segundos × pessoas × custo/hora ÷ 3600, ÷ kg por peça.', 'Mostra o que pesa em cada passo.', 'Refile: R$ 0,009/kg', 'Esquecer passos "a medir": eles entram como zero até serem medidos.', 6),
  ('producao.custo.utilidades', 'Utilidades', 'Energia, frio, água, vapor e ar divididos pelos passos (módulo Utilidades).', 'Completa o custo de transformação.', 'R$ 0,03/kg de frio', 'Achar que está zerado: "sem dado" quer dizer que ainda não há leitura.', 7),
  ('producao.custo.mais_caro', 'Passo mais caro', 'Calculado: o passo que mais pesa no R$/kg.', 'Onde vale começar a melhorar.', 'Pistão: R$ 0,02/kg', 'Olhar só o tempo: pessoas e custo/hora também pesam.', 8),
  ('producao.custo.folha', 'Custo/hora pela folha', 'Ligue cada cargo aos setores ou funções da folha.', 'O custo/hora passa a vir da folha do mês, sozinho, todo dia.', 'Desossador → setor DESOSSA', 'Ligar setores que não são do cargo: a média fica errada.', 9),
  ('producao.custo.folha_setores', 'Setores da folha', 'Marque os setores da folha cujas pessoas fazem este cargo.', 'Soma custo e horas pagas dessas pessoas.', 'DESOSSA', 'Marcar dois setores com nomes parecidos sem conferir quem está em cada um.', 10),
  ('producao.custo.folha_funcoes', 'Funções da folha', 'Ou marque funções (quando o setor mistura cargos).', 'Pessoa que casa por setor e por função conta uma vez.', 'DESOSSADOR', 'Marcar função e setor que se sobrepõem esperando somar duas vezes.', 11),
  ('producao.custo.folha_atualizar', 'Atualizar pela folha', 'Recalcula agora o custo/hora de todos os cargos ligados, no mês escolhido.', 'Use depois de importar a folha do mês.', 'Após importar nov/2026', 'Esperar valor com menos de 3 pessoas: para proteger salários, fica o estimado.', 12),
  ('producao.custo.cargo_ligar', 'Ligar cargo', 'Salva a ligação do cargo com a folha e recalcula.', 'O custo/hora deixa de ser estimado.', 'Salvar', 'Salvar sem marcar nada: o cargo volta ao valor estimado.', 13)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
