-- RD-107 item 2 (CEO 08/12, caso real FC Pisos) · Insalubridade sobre o salário mínimo VIGENTE — todas as verticais.
-- Code: code-desenvolvedor-3 (núcleo compartilhado: Hub Mão de obra, Indústria RH › Pessoas e Folha › Encargos).
--
-- Antes: o mínimo de 2025 estava cravado no default de erp_encargos_empresa.salario_minimo_ref e nos COALESCE de
-- fn_mao_obra_encargos_vigentes / fn_mao_obra_encargos_salvar / fn_mao_obra_custo_calcular (a de horas extras é a
-- mesma fn_mao_obra_custo_calcular, redefinida em 20261009220030). Resultado: 20% de insalubridade saía R$ 20,60 a menor.
--
-- Agora (parâmetro com base legal citada, nunca número no código):
--   1. erp_salario_minimo_nacional — catálogo GLOBAL por vigência (base legal + link oficial). Único lugar com os valores.
--   2. fn_salario_minimo_vigente(data) — {valor, vigencia_inicio, base_legal, link, ano_coberto}.
--   3. erp_encargos_empresa.salario_minimo_ref: NULL = segue o mínimo nacional vigente (automático);
--      número = OUTRA base por convenção/acordo coletivo, com salario_minimo_motivo obrigatório.
--      Base legal: CLT art. 192 (10/20/40% do salário mínimo); Súmula Vinculante 4 do STF (sem lei nova, a base segue o
--      mínimo, salvo convenção/acordo coletivo que fixe outra base).
--   4. As 3 funções de mão de obra usam COALESCE(salario_minimo_ref, mínimo nacional vigente). Definições vivas lidas com
--      pg_get_functiondef em 08/12 antes de reescrever; só o trecho do salário mínimo mudou.
--   5. fn_salario_minimo_radar_virada() — ano sem mínimo cadastrado vira item no radar RD-107 (Cumprimento legal).
-- Histórico (fichas, reajustes, histórico gravados) NÃO é reescrito: só a próxima leitura/cálculo usa o mínimo novo.
-- Único trecho que toca dado real: backfill do mínimo de 2025 gravado como padrão → NULL (Tryo Gesso e FC Pisos + DEMOs), com cópia antes
-- (bkp_erp_encargos_empresa_sm_rd107). Nenhuma outra coluna muda.

-- ───────────────────────────────────────────── 1 · catálogo nacional ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.erp_salario_minimo_nacional (
  vigencia_inicio date PRIMARY KEY,
  valor numeric(12, 2) NOT NULL CHECK (valor > 0),
  base_legal text NOT NULL CHECK (btrim(base_legal) <> ''),
  link_oficial text,
  criado_em timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.erp_salario_minimo_nacional IS
  'RD-107 · Salário mínimo nacional por vigência, com o decreto que o fixou. Catálogo global (sem empresa). Base da insalubridade (CLT art. 192).';

ALTER TABLE public.erp_salario_minimo_nacional ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS salario_minimo_nacional_select ON public.erp_salario_minimo_nacional;
CREATE POLICY salario_minimo_nacional_select ON public.erp_salario_minimo_nacional FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.erp_salario_minimo_nacional FROM anon, PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.erp_salario_minimo_nacional FROM authenticated;
GRANT SELECT ON public.erp_salario_minimo_nacional TO authenticated;

-- Seed: a ÚNICA exceção do gate check-salario-minimo-sem-numero (valores oficiais, com o ato que os fixou).
INSERT INTO public.erp_salario_minimo_nacional (vigencia_inicio, valor, base_legal, link_oficial) VALUES
  ('2025-01-01', 1518.00, 'Decreto nº 12.342/2024', 'https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2024/decreto/d12342.htm'),
  ('2026-01-01', 1621.00, 'Decreto nº 12.797/2025', 'https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/decreto/d12797.htm')
ON CONFLICT (vigencia_inicio) DO NOTHING;

-- ───────────────────────────────────────────── 2 · mínimo vigente ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_salario_minimo_vigente(p_data date DEFAULT current_date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE r record; v_data date := COALESCE(p_data, current_date);
BEGIN
  SELECT * INTO r FROM erp_salario_minimo_nacional WHERE vigencia_inicio <= v_data ORDER BY vigencia_inicio DESC LIMIT 1;
  IF NOT FOUND THEN
    -- sem valor oficial cadastrado para a data: nada é inventado (RD-107 "a confirmar")
    RETURN jsonb_build_object('valor', NULL, 'vigencia_inicio', NULL, 'base_legal', NULL, 'link', NULL, 'ano_coberto', false);
  END IF;
  RETURN jsonb_build_object('valor', r.valor, 'vigencia_inicio', r.vigencia_inicio, 'base_legal', r.base_legal, 'link', r.link_oficial,
    'ano_coberto', r.vigencia_inicio >= make_date(extract(year FROM v_data)::int, 1, 1));
END $function$;
REVOKE ALL ON FUNCTION public.fn_salario_minimo_vigente(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_salario_minimo_vigente(date) TO authenticated, service_role;

-- Virada de ano sem cadastro: abre (uma vez por ano) o item no radar RD-107 para o mínimo do ano não cadastrado.
-- Chamado pelas telas quando ano_coberto = false. Não recebe dado do usuário; idempotente (ON CONFLICT DO NOTHING).
CREATE OR REPLACE FUNCTION public.fn_salario_minimo_radar_virada()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_sm jsonb := public.fn_salario_minimo_vigente(current_date); v_ano int := extract(year FROM current_date)::int; v_n int := 0;
BEGIN
  IF auth.uid() IS NULL AND COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'acesso negado'; END IF;
  IF COALESCE((v_sm->>'ano_coberto')::boolean, false) THEN RETURN jsonb_build_object('ok', true, 'aberto', false); END IF;
  INSERT INTO erp_conformidade_legal (codigo, titulo, orgao, tipo, tema, vigencia, prazo_erp, resumo, o_que_o_erp_faz, verticais, modulos, prioridade, situacao)
  VALUES ('SALARIO-MINIMO-' || v_ano, 'Salário mínimo de ' || v_ano || ' ainda não cadastrado no sistema', 'Presidência da República', 'decreto', 'trabalhista',
          make_date(v_ano, 1, 1), make_date(v_ano, 1, 1),
          'A insalubridade (CLT art. 192) está usando o mínimo de ' || COALESCE(left(v_sm->>'vigencia_inicio', 4), '—') || ' (' || COALESCE(v_sm->>'base_legal', 'sem base') || ') — a confirmar.',
          'Cadastrar o decreto do ano em erp_salario_minimo_nacional (migration) com valor, vigência e link oficial.',
          ARRAY['todas'], ARRAY['hub/mao_obra', 'industria/rh', 'industria/folha'], 'critica', 'divulgada')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'aberto', v_n > 0);
END $function$;
REVOKE ALL ON FUNCTION public.fn_salario_minimo_radar_virada() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_salario_minimo_radar_virada() TO authenticated, service_role;

-- ───────────────────────────────────────────── 3 · coluna da empresa ─────────────────────────────────────────────
-- Cópia ANTES de tocar o dado (prova de contagem antes/depois na PR).
CREATE TABLE IF NOT EXISTS public.bkp_erp_encargos_empresa_sm_rd107 AS
  SELECT now() AS bkp_em, e.* FROM public.erp_encargos_empresa e;
ALTER TABLE public.bkp_erp_encargos_empresa_sm_rd107 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bkp_erp_encargos_empresa_sm_rd107 FROM anon, authenticated, PUBLIC;

ALTER TABLE public.erp_encargos_empresa ALTER COLUMN salario_minimo_ref DROP NOT NULL;
ALTER TABLE public.erp_encargos_empresa ALTER COLUMN salario_minimo_ref DROP DEFAULT;
ALTER TABLE public.erp_encargos_empresa DROP CONSTRAINT IF EXISTS erp_encargos_empresa_salario_minimo_ref_check;
ALTER TABLE public.erp_encargos_empresa ADD CONSTRAINT erp_encargos_empresa_salario_minimo_ref_check CHECK (salario_minimo_ref IS NULL OR salario_minimo_ref > 0);
ALTER TABLE public.erp_encargos_empresa ADD COLUMN IF NOT EXISTS salario_minimo_motivo text;
COMMENT ON COLUMN public.erp_encargos_empresa.salario_minimo_ref IS
  'Base da insalubridade. NULL = salário mínimo nacional vigente (automático, erp_salario_minimo_nacional). Número = outra base por convenção/acordo coletivo (salario_minimo_motivo obrigatório).';
COMMENT ON COLUMN public.erp_encargos_empresa.salario_minimo_motivo IS
  'Motivo da outra base da insalubridade (ex.: convenção coletiva X / piso da categoria). Obrigatório quando salario_minimo_ref não é NULL.';

-- Backfill: valor igual a um mínimo oficial nunca foi base de convenção — era só o padrão antigo → automático.
UPDATE public.erp_encargos_empresa SET salario_minimo_ref = NULL
 WHERE salario_minimo_ref IN (SELECT valor FROM public.erp_salario_minimo_nacional);

ALTER TABLE public.erp_encargos_empresa DROP CONSTRAINT IF EXISTS erp_encargos_empresa_salario_minimo_motivo_check;
ALTER TABLE public.erp_encargos_empresa ADD CONSTRAINT erp_encargos_empresa_salario_minimo_motivo_check
  CHECK (salario_minimo_ref IS NULL OR NULLIF(btrim(salario_minimo_motivo), '') IS NOT NULL);

-- ───────────────────────────────────────────── 4 · funções de mão de obra ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_mao_obra_encargos_vigentes(p_company_id uuid, p_data date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e record; v_reg text; v_reg_raw text; v_inss numeric; v_rat numeric; v_terc numeric; v_total numeric; v_anexo text;
  v_sm jsonb := public.fn_salario_minimo_vigente(COALESCE(p_data, current_date));
  v_sm_nac numeric := (v_sm->>'valor')::numeric; v_sm_ef numeric; v_sm_info jsonb;
BEGIN
  SELECT * INTO e FROM erp_encargos_empresa WHERE company_id = p_company_id AND vigencia_inicio <= p_data
   ORDER BY vigencia_inicio DESC LIMIT 1;
  IF FOUND THEN
    -- RD-107: base da insalubridade = outra base da empresa (convenção) OU o mínimo nacional vigente
    v_sm_ef := COALESCE(e.salario_minimo_ref, v_sm_nac);
    v_sm_info := jsonb_build_object('salario_minimo_efetivo', v_sm_ef,
      'salario_minimo_origem', CASE WHEN e.salario_minimo_ref IS NOT NULL THEN 'empresa' ELSE 'nacional' END,
      'salario_minimo_base_legal', CASE WHEN e.salario_minimo_ref IS NOT NULL THEN 'Convenção/acordo coletivo: ' || COALESCE(e.salario_minimo_motivo, 'motivo não informado') ELSE v_sm->>'base_legal' END,
      'salario_minimo_ano_coberto', COALESCE((v_sm->>'ano_coberto')::boolean, false),
      'salario_minimo_vigencia_inicio', v_sm->'vigencia_inicio', 'salario_minimo_link', v_sm->'link', 'salario_minimo_nacional', v_sm_nac);
    v_total := e.inss_patronal_pct * e.desoneracao_fator_folha + e.rat_pct * e.fap + e.terceiros_pct + e.fgts_pct;
    RETURN jsonb_build_object('fonte', 'empresa', 'provisorio', e.confirmado_em IS NULL, 'regime', e.regime, 'simples_anexo', e.simples_anexo,
      'inss_patronal_pct', e.inss_patronal_pct, 'rat_pct', e.rat_pct, 'fap', e.fap, 'terceiros_pct', e.terceiros_pct, 'fgts_pct', e.fgts_pct,
      'desoneracao', e.desoneracao, 'desoneracao_fator_folha', e.desoneracao_fator_folha, 'cprb_pct', e.cprb_pct,
      'prov_13_pct', e.prov_13_pct, 'prov_ferias_pct', e.prov_ferias_pct, 'prov_rescisao_pct', e.prov_rescisao_pct,
      'encargos_folha_pct', round(v_total, 4), 'vigencia_inicio', e.vigencia_inicio, 'confirmado_em', e.confirmado_em,
      'padroes', jsonb_build_object('horas_produtivas_mes', e.horas_produtivas_padrao, 'vinculo', e.vinculo_padrao, 'forma_pagamento', e.forma_padrao,
        'beneficio_vt', e.beneficio_vt_padrao, 'beneficio_alimentacao', e.beneficio_alimentacao_padrao, 'beneficio_saude', e.beneficio_saude_padrao,
        'beneficio_seguro', e.beneficio_seguro_padrao, 'beneficio_epi', e.beneficio_epi_padrao, 'dsr_fator', e.dsr_fator,
        -- INSS do RPA: 0% no Simples Anexo III/V (já no DAS); 20% no Anexo IV, Real e Presumido — salvo valor da empresa
        'rpa_inss_pct', COALESCE(e.rpa_inss_pct, CASE WHEN e.regime = 'simples' AND e.simples_anexo IN ('III', 'V') THEN 0 ELSE 20 END),
        'salario_minimo', v_sm_ef, 'salario_minimo_ref', e.salario_minimo_ref, 'salario_minimo_motivo', e.salario_minimo_motivo,
        'incidencia', e.incidencia_padrao)) || v_sm_info;
  END IF;
  SELECT lower(COALESCE(regime_tributario, '')) INTO v_reg_raw FROM companies WHERE id = p_company_id;
  v_reg := CASE WHEN v_reg_raw LIKE '%simples%' THEN 'simples' WHEN v_reg_raw LIKE '%real%' THEN 'real' ELSE 'presumido' END;
  v_anexo := CASE WHEN v_reg = 'simples' THEN 'IV' END;   -- Simples sem anexo informado: assume Anexo IV (obra)
  IF v_reg = 'simples' THEN v_inss := 20; v_rat := 3; v_terc := 0;
  ELSE v_inss := 20; v_rat := 3; v_terc := 5.8; END IF;
  v_total := v_inss + v_rat + v_terc + 8;
  RETURN jsonb_build_object('fonte', 'padrao_regime', 'provisorio', true, 'regime', v_reg, 'simples_anexo', v_anexo,
    'inss_patronal_pct', v_inss, 'rat_pct', v_rat, 'fap', 1, 'terceiros_pct', v_terc, 'fgts_pct', 8,
    'desoneracao', false, 'desoneracao_fator_folha', 1, 'cprb_pct', NULL,
    'prov_13_pct', 8.33, 'prov_ferias_pct', 11.11, 'prov_rescisao_pct', 4,
    'encargos_folha_pct', v_total, 'vigencia_inicio', NULL, 'confirmado_em', NULL,
    'padroes', jsonb_build_object('horas_produtivas_mes', 176, 'vinculo', 'clt', 'forma_pagamento', 'mensal',
      'beneficio_vt', 0, 'beneficio_alimentacao', 0, 'beneficio_saude', 0, 'beneficio_seguro', 0, 'beneficio_epi', 0,
      'dsr_fator', 0.16667, 'rpa_inss_pct', 20, 'salario_minimo', v_sm_nac, 'salario_minimo_ref', NULL, 'salario_minimo_motivo', NULL,
      'incidencia', '{}'::jsonb))
    || jsonb_build_object('salario_minimo_efetivo', v_sm_nac, 'salario_minimo_origem', 'nacional', 'salario_minimo_base_legal', v_sm->>'base_legal',
      'salario_minimo_ano_coberto', COALESCE((v_sm->>'ano_coberto')::boolean, false),
      'salario_minimo_vigencia_inicio', v_sm->'vigencia_inicio', 'salario_minimo_link', v_sm->'link', 'salario_minimo_nacional', v_sm_nac);
END $function$;
REVOKE ALL ON FUNCTION public.fn_mao_obra_encargos_vigentes(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mao_obra_encargos_vigentes(uuid, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_mao_obra_encargos_salvar(p_company_id uuid, p_dados jsonb, p_confirmar boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_vig date := COALESCE(NULLIF(p_dados->>'vigencia_inicio', '')::date, current_date); v_id uuid; v_reg text := p_dados->>'regime';
  a record; v_conf_por uuid; v_conf_em timestamptz;
  n_inss numeric := COALESCE((p_dados->>'inss_patronal_pct')::numeric, 20); n_rat numeric := COALESCE((p_dados->>'rat_pct')::numeric, 3);
  n_fap numeric := COALESCE((p_dados->>'fap')::numeric, 1); n_terc numeric := COALESCE((p_dados->>'terceiros_pct')::numeric, 0);
  n_fgts numeric := COALESCE((p_dados->>'fgts_pct')::numeric, 8); n_13 numeric := COALESCE((p_dados->>'prov_13_pct')::numeric, 8.33);
  n_fer numeric := COALESCE((p_dados->>'prov_ferias_pct')::numeric, 11.11); n_resc numeric := COALESCE((p_dados->>'prov_rescisao_pct')::numeric, 4);
  n_des boolean := COALESCE((p_dados->>'desoneracao')::boolean, false); n_fator numeric := COALESCE((p_dados->>'desoneracao_fator_folha')::numeric, 1);
  n_cprb numeric := NULLIF(p_dados->>'cprb_pct', '')::numeric;
  n_rpa numeric := NULLIF(p_dados->>'rpa_inss_pct', '')::numeric;
  n_inc jsonb := COALESCE(p_dados->'incidencia_padrao', '{}'::jsonb);
  -- RD-107: NULL = mínimo nacional vigente (automático); número = outra base por convenção, com motivo
  n_sm numeric := NULLIF(p_dados->>'salario_minimo_ref', '')::numeric;
  n_sm_mot text := NULLIF(btrim(p_dados->>'salario_minimo_motivo'), '');
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mao_obra_exige_gestor(p_company_id);
  IF v_reg NOT IN ('simples', 'presumido', 'real') THEN RAISE EXCEPTION 'Informe o regime (simples, presumido ou real).'; END IF;
  -- tela antiga (aberta durante o deploy) devolve o mínimo oficial como número, sem motivo: é o automático
  IF n_sm IS NOT NULL AND n_sm_mot IS NULL AND EXISTS (SELECT 1 FROM erp_salario_minimo_nacional s WHERE s.valor = n_sm) THEN n_sm := NULL; END IF;
  IF n_sm IS NOT NULL AND n_sm <= 0 THEN RAISE EXCEPTION 'A outra base da insalubridade precisa ser maior que zero.'; END IF;
  IF n_sm IS NOT NULL AND n_sm_mot IS NULL THEN
    RAISE EXCEPTION 'Informe o motivo da outra base da insalubridade (ex.: convenção coletiva X / piso da categoria).';
  END IF;
  IF n_sm IS NULL THEN n_sm_mot := NULL; END IF;
  IF p_confirmar THEN v_conf_por := auth.uid(); v_conf_em := now();
  ELSE
    SELECT * INTO a FROM erp_encargos_empresa WHERE company_id = p_company_id AND vigencia_inicio <= v_vig ORDER BY vigencia_inicio DESC LIMIT 1;
    IF FOUND AND a.confirmado_em IS NOT NULL AND a.regime = v_reg AND a.inss_patronal_pct = n_inss AND a.rat_pct = n_rat AND a.fap = n_fap
       AND a.terceiros_pct = n_terc AND a.fgts_pct = n_fgts AND a.prov_13_pct = n_13 AND a.prov_ferias_pct = n_fer AND a.prov_rescisao_pct = n_resc
       AND a.desoneracao = n_des AND a.desoneracao_fator_folha = n_fator AND a.cprb_pct IS NOT DISTINCT FROM n_cprb
       AND a.rpa_inss_pct IS NOT DISTINCT FROM n_rpa AND a.incidencia_padrao = n_inc THEN
      v_conf_por := a.confirmado_por; v_conf_em := a.confirmado_em;  -- só padrões da ficha mudaram: a confirmação continua
    END IF;
  END IF;
  INSERT INTO erp_encargos_empresa (company_id, vigencia_inicio, regime, simples_anexo, inss_patronal_pct, rat_pct, fap, terceiros_pct, fgts_pct,
         prov_13_pct, prov_ferias_pct, prov_rescisao_pct, desoneracao, desoneracao_fator_folha, cprb_pct, confirmado_por, confirmado_em, observacao,
         horas_produtivas_padrao, vinculo_padrao, forma_padrao, beneficio_vt_padrao, beneficio_alimentacao_padrao, beneficio_saude_padrao,
         beneficio_seguro_padrao, beneficio_epi_padrao, dsr_fator, rpa_inss_pct, salario_minimo_ref, salario_minimo_motivo, incidencia_padrao)
  VALUES (p_company_id, v_vig, v_reg, NULLIF(p_dados->>'simples_anexo', ''), n_inss, n_rat, n_fap, n_terc, n_fgts, n_13, n_fer, n_resc, n_des, n_fator, n_cprb,
          v_conf_por, v_conf_em, NULLIF(btrim(p_dados->>'observacao'), ''),
          COALESCE(NULLIF(p_dados->>'horas_produtivas_padrao', '')::numeric, 176), COALESCE(NULLIF(p_dados->>'vinculo_padrao', ''), 'clt'),
          COALESCE(NULLIF(p_dados->>'forma_padrao', ''), 'mensal'), COALESCE(NULLIF(p_dados->>'beneficio_vt_padrao', '')::numeric, 0),
          COALESCE(NULLIF(p_dados->>'beneficio_alimentacao_padrao', '')::numeric, 0), COALESCE(NULLIF(p_dados->>'beneficio_saude_padrao', '')::numeric, 0),
          COALESCE(NULLIF(p_dados->>'beneficio_seguro_padrao', '')::numeric, 0), COALESCE(NULLIF(p_dados->>'beneficio_epi_padrao', '')::numeric, 0),
          COALESCE(NULLIF(p_dados->>'dsr_fator', '')::numeric, 0.16667), n_rpa,
          n_sm, n_sm_mot, n_inc)
  ON CONFLICT (company_id, vigencia_inicio) DO UPDATE SET
    regime = EXCLUDED.regime, simples_anexo = EXCLUDED.simples_anexo, inss_patronal_pct = EXCLUDED.inss_patronal_pct, rat_pct = EXCLUDED.rat_pct,
    fap = EXCLUDED.fap, terceiros_pct = EXCLUDED.terceiros_pct, fgts_pct = EXCLUDED.fgts_pct, prov_13_pct = EXCLUDED.prov_13_pct,
    prov_ferias_pct = EXCLUDED.prov_ferias_pct, prov_rescisao_pct = EXCLUDED.prov_rescisao_pct, desoneracao = EXCLUDED.desoneracao,
    desoneracao_fator_folha = EXCLUDED.desoneracao_fator_folha, cprb_pct = EXCLUDED.cprb_pct,
    confirmado_por = EXCLUDED.confirmado_por, confirmado_em = EXCLUDED.confirmado_em, observacao = EXCLUDED.observacao,
    horas_produtivas_padrao = EXCLUDED.horas_produtivas_padrao, vinculo_padrao = EXCLUDED.vinculo_padrao, forma_padrao = EXCLUDED.forma_padrao,
    beneficio_vt_padrao = EXCLUDED.beneficio_vt_padrao, beneficio_alimentacao_padrao = EXCLUDED.beneficio_alimentacao_padrao,
    beneficio_saude_padrao = EXCLUDED.beneficio_saude_padrao, beneficio_seguro_padrao = EXCLUDED.beneficio_seguro_padrao,
    beneficio_epi_padrao = EXCLUDED.beneficio_epi_padrao, dsr_fator = EXCLUDED.dsr_fator, rpa_inss_pct = EXCLUDED.rpa_inss_pct,
    salario_minimo_ref = EXCLUDED.salario_minimo_ref, salario_minimo_motivo = EXCLUDED.salario_minimo_motivo, incidencia_padrao = EXCLUDED.incidencia_padrao
  RETURNING id INTO v_id;
  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
  VALUES (p_company_id, auth.uid(), 'erp_encargos_empresa', v_id::text, CASE WHEN p_confirmar THEN 'ENCARGOS_CONFIRMADOS' ELSE 'ENCARGOS_SALVOS' END, p_dados);
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'encargos', public.fn_mao_obra_encargos_vigentes(p_company_id));
END $function$;
REVOKE ALL ON FUNCTION public.fn_mao_obra_encargos_salvar(uuid, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mao_obra_encargos_salvar(uuid, jsonb, boolean) TO authenticated, service_role;

-- fn_mao_obra_custo_calcular (definição viva de 08/12: a de horas extras, encargos padrão 36,5). Muda só o salário mínimo
-- (e IMMUTABLE → STABLE, porque passa a ler o catálogo); a fórmula é a mesma.
CREATE OR REPLACE FUNCTION public.fn_mao_obra_custo_calcular(p_ficha jsonb, p_encargos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  vinc text := COALESCE(p_ficha->>'vinculo', 'clt'); forma text := COALESCE(p_ficha->>'forma_pagamento', 'mensal');
  pad jsonb := COALESCE(p_encargos->'padroes', '{}'::jsonb);
  horas numeric := NULLIF(COALESCE((p_ficha->>'horas_produtivas_mes')::numeric, 176), 0);
  ben numeric := COALESCE((p_ficha->>'beneficio_vt')::numeric, 0) + COALESCE((p_ficha->>'beneficio_alimentacao')::numeric, 0) + COALESCE((p_ficha->>'beneficio_saude')::numeric, 0) + COALESCE((p_ficha->>'beneficio_seguro')::numeric, 0) + COALESCE((p_ficha->>'beneficio_epi')::numeric, 0);
  p13 numeric := COALESCE((p_ficha->>'prov_13_pct_ajuste')::numeric, (p_encargos->>'prov_13_pct')::numeric, 8.33);
  pfer numeric := COALESCE((p_ficha->>'prov_ferias_pct_ajuste')::numeric, (p_encargos->>'prov_ferias_pct')::numeric, 11.11);
  presc numeric := COALESCE((p_ficha->>'prov_rescisao_pct_ajuste')::numeric, (p_encargos->>'prov_rescisao_pct')::numeric, 4);
  encp numeric := COALESCE((p_ficha->>'encargos_folha_pct_ajuste')::numeric, (p_encargos->>'encargos_folha_pct')::numeric, 36.5);
  dsrf numeric := COALESCE((p_ficha->>'dsr_fator_ajuste')::numeric, (pad->>'dsr_fator')::numeric, 1.0 / 6);
  rpa numeric := COALESCE((pad->>'rpa_inss_pct')::numeric, 20);
  -- RD-107: base da insalubridade = a do padrão da empresa (fn_mao_obra_encargos_vigentes já resolve convenção × nacional);
  -- sem padrão, o mínimo nacional vigente; sem nenhum, NULL ("a confirmar": a insalubridade não é calculada)
  sm numeric := COALESCE(NULLIF(pad->>'salario_minimo', '')::numeric, (public.fn_salario_minimo_vigente(current_date)->>'valor')::numeric);
  sem_sm boolean := false;
  comps jsonb := COALESCE(p_ficha->'componentes', '[]'::jsonb);
  c jsonb; v numeric; tipo text; sub text; integ boolean;
  fixo_mes numeric := 0; hora_fixa numeric := 0; hora_base numeric;
  a numeric := 0; s_dsr numeric := 0; s_13 numeric := 0; s_enc numeric := 0; s_int numeric := 0;
  d numeric := 0; p numeric := 0; e numeric := 0; r numeric := 0; mensal numeric;
  he_h numeric := 0; he_v numeric := 0; sem jsonb; mensal_sem numeric; vol numeric := 0; uni text; val_prod numeric; dias_diaria numeric := 0; estimado boolean := false; alertas jsonb := '[]'::jsonb;
BEGIN
  -- ficha antiga (sem componentes): vira componentes equivalentes (mesmo resultado de antes)
  IF jsonb_typeof(comps) <> 'array' OR jsonb_array_length(comps) = 0 THEN
    comps := '[]'::jsonb;
    IF vinc = 'diarista' THEN
      comps := comps || jsonb_build_object('tipo', 'diaria', 'valor', COALESCE((p_ficha->>'valor_unidade')::numeric, 0), 'quantidade', COALESCE((p_ficha->>'dias_mes')::numeric, 22));
    ELSIF vinc = 'pj' AND forma = 'hora' THEN
      comps := comps || jsonb_build_object('tipo', 'fixo', 'subtipo', 'hora', 'valor', COALESCE((p_ficha->>'valor_unidade')::numeric, 0), 'quantidade', COALESCE(horas, 0));
    ELSIF vinc = 'pj' AND forma IN ('m2', 'producao') THEN
      comps := comps || jsonb_build_object('tipo', 'producao', 'valor', COALESCE((p_ficha->>'valor_unidade')::numeric, 0), 'quantidade', 0, 'unidade', 'm2');
    ELSE
      comps := comps || (jsonb_build_object('tipo', 'fixo', 'subtipo', 'mensal', 'valor', COALESCE((p_ficha->>'salario')::numeric, 0)) || public.fn_mao_obra_chaves_padrao(vinc, 'fixo', 'mensal'));
      IF vinc IN ('clt', 'clt_intermitente') THEN
        comps := comps || (jsonb_build_object('tipo', 'adicional', 'subtipo', 'outro', 'valor', COALESCE((p_ficha->>'adicional_insalubridade')::numeric, 0) + COALESCE((p_ficha->>'adicional_periculosidade')::numeric, 0) + COALESCE((p_ficha->>'adicional_outros')::numeric, 0)) || public.fn_mao_obra_chaves_padrao(vinc, 'adicional', 'outro'));
      END IF;
    END IF;
  END IF;
  -- 1ª passada: o fixo (base da hora, da periculosidade e da hora extra)
  FOR c IN SELECT * FROM jsonb_array_elements(comps) LOOP
    IF c->>'tipo' = 'fixo' THEN
      IF COALESCE(c->>'subtipo', 'mensal') = 'hora' THEN hora_fixa := hora_fixa + COALESCE((c->>'valor')::numeric, 0);
      ELSE fixo_mes := fixo_mes + COALESCE((c->>'valor')::numeric, 0); END IF;
    END IF;
  END LOOP;
  hora_base := fixo_mes / 220 + hora_fixa;
  -- 2ª passada: valor do mês de cada componente e as somas por chave
  FOR c IN SELECT * FROM jsonb_array_elements(comps) LOOP
    tipo := c->>'tipo'; sub := c->>'subtipo';
    v := CASE tipo
      WHEN 'fixo' THEN CASE WHEN COALESCE(sub, 'mensal') = 'hora' THEN COALESCE((c->>'valor')::numeric, 0) * COALESCE((c->>'quantidade')::numeric, 0) ELSE COALESCE((c->>'valor')::numeric, 0) END
      WHEN 'producao' THEN COALESCE((c->>'valor')::numeric, 0) * COALESCE((c->>'quantidade')::numeric, 0)
      WHEN 'empreitada' THEN COALESCE((c->>'valor')::numeric, 0) * 30 / GREATEST(COALESCE((c->>'quantidade')::numeric, 0), 1)
      WHEN 'diaria' THEN COALESCE((c->>'valor')::numeric, 0) * COALESCE((c->>'quantidade')::numeric, 0)
      WHEN 'comissao' THEN COALESCE((c->>'percentual')::numeric, 0) / 100 * COALESCE((c->>'quantidade')::numeric, 0)
      WHEN 'bonus' THEN COALESCE((c->>'valor')::numeric, 0)
      WHEN 'hora_extra' THEN COALESCE((c->>'quantidade')::numeric, 0) * COALESCE(NULLIF((c->>'valor')::numeric, 0), hora_base) * (1 + COALESCE((c->>'percentual')::numeric, 50) / 100)
      WHEN 'adicional' THEN CASE COALESCE(sub, 'outro')
        WHEN 'insalubridade' THEN COALESCE((c->>'percentual')::numeric, 20) / 100 * COALESCE(sm, 0)
        WHEN 'periculosidade' THEN COALESCE((c->>'percentual')::numeric, 30) / 100 * fixo_mes
        WHEN 'noturno' THEN COALESCE((c->>'quantidade')::numeric, 0) * hora_base * COALESCE((c->>'percentual')::numeric, 20) / 100
        ELSE COALESCE((c->>'valor')::numeric, 0) END
      ELSE 0 END;
    a := a + v;
    IF tipo = 'adicional' AND sub = 'insalubridade' AND sm IS NULL THEN sem_sm := true; END IF;
    IF tipo = 'hora_extra' THEN he_h := he_h + COALESCE((c->>'quantidade')::numeric, 0); he_v := he_v + v; END IF;
    integ := COALESCE((c->>'integra_remuneracao')::boolean, false);
    IF integ THEN
      s_int := s_int + v;
      IF COALESCE((c->>'gera_dsr')::boolean, false) THEN s_dsr := s_dsr + v; END IF;
      IF COALESCE((c->>'integra_13_ferias')::boolean, false) THEN s_13 := s_13 + v; END IF;
      IF COALESCE((c->>'incide_encargos')::boolean, false) THEN s_enc := s_enc + v; END IF;
    END IF;
    IF tipo = 'producao' THEN
      vol := vol + COALESCE((c->>'quantidade')::numeric, 0);
      uni := COALESCE(uni, NULLIF(c->>'unidade', ''), 'm2'); val_prod := COALESCE(val_prod, (c->>'valor')::numeric);
    END IF;
    IF tipo = 'diaria' THEN dias_diaria := dias_diaria + COALESCE((c->>'quantidade')::numeric, 0); END IF;
    IF COALESCE((c->>'estimado')::boolean, false) THEN estimado := true; END IF;
  END LOOP;

  IF vinc IN ('clt', 'clt_intermitente') THEN
    d := s_dsr * dsrf;
    p := (s_13 + d) * (p13 + pfer) / 100;
    e := (s_enc + d + p) * encp / 100;
    r := (s_int + d) * presc / 100;
  ELSIF vinc IN ('rpa', 'diarista') THEN
    e := a * rpa / 100;                          -- diarista: calculado como autônomo (CEO 01/10)
  ELSIF vinc = 'pj' AND COALESCE((p_ficha->>'mei_servico_obra')::boolean, false) THEN
    e := a * 20 / 100;                           -- MEI em serviço de obra: contratante paga 20% de INSS (LC 123)
  END IF;
  mensal := a + d + p + e + r + ben;
  IF a = 0 AND val_prod IS NOT NULL THEN mensal := NULL; END IF;   -- só produção, sem volume: não inventa custo mensal
  -- custo SEM horas extras: a mesma conta sem os componentes de hora extra (DSR, 13º, férias, encargos e rescisão saem junto)
  mensal_sem := mensal;
  IF he_v > 0 AND mensal IS NOT NULL THEN
    sem := public.fn_mao_obra_custo_calcular(p_ficha || jsonb_build_object('componentes', (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(comps) x WHERE x->>'tipo' <> 'hora_extra')), p_encargos);
    mensal_sem := (sem->>'custo_mensal')::numeric;
  END IF;
  IF vinc = 'diarista' AND dias_diaria > 8 THEN alertas := alertas || '"diarista_mais_8_dias"'::jsonb; END IF;
  IF estimado THEN alertas := alertas || '"volume_estimado"'::jsonb; END IF;
  IF sem_sm THEN alertas := alertas || '"salario_minimo_a_confirmar"'::jsonb; END IF;
  RETURN jsonb_build_object('base', round(a, 2), 'dsr', round(d, 2), 'provisoes', round(p, 2), 'remuneracao', round(a + d + p, 2),
    'encargos', round(e, 2), 'rescisao', round(r, 2), 'beneficios', round(ben, 2),
    'custo_mensal', round(mensal, 2), 'custo_hora', round(CASE WHEN mensal IS NULL OR horas IS NULL THEN NULL ELSE mensal / horas END, 2),
    'custo_unidade', round(CASE WHEN vol > 0 THEN mensal / vol WHEN val_prod IS NOT NULL THEN val_prod END, 2), 'unidade', uni,
    'custo_m2', round(CASE WHEN vol > 0 AND COALESCE(uni, 'm2') = 'm2' THEN mensal / vol WHEN val_prod IS NOT NULL AND COALESCE(uni, 'm2') = 'm2' AND vol = 0 THEN val_prod END, 2),
    'encargos_folha_pct', encp, 'prov_13_pct', p13, 'prov_ferias_pct', pfer, 'prov_rescisao_pct', presc, 'dsr_fator', dsrf, 'rpa_inss_pct', rpa,
    'horas_extras', round(he_h, 2), 'custo_he', round(CASE WHEN mensal IS NULL THEN NULL ELSE mensal - mensal_sem END, 2),
    'custo_mensal_sem_he', round(mensal_sem, 2),
    'custo_hora_sem_he', round(CASE WHEN mensal_sem IS NULL OR horas IS NULL THEN NULL ELSE mensal_sem / horas END, 2),
    'custo_hora_com_he', round(CASE WHEN mensal IS NULL OR horas IS NULL THEN NULL ELSE mensal / (horas + he_h) END, 2),
    'salario_minimo', sm,
    'alertas', alertas);
END $function$;
REVOKE ALL ON FUNCTION public.fn_mao_obra_custo_calcular(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mao_obra_custo_calcular(jsonb, jsonb) TO authenticated, service_role;

-- ───────────────────────────────────────────── 5 · ajuda "?" (RD-95) ─────────────────────────────────────────────
UPDATE public.erp_ajuda_campo SET
  rotulo = 'Salário mínimo de referência (outra base)',
  o_que_preencher = 'Só quando a convenção ou o acordo coletivo da categoria fixa outra base para a insalubridade (ex.: piso da categoria). Deixe em "Salário mínimo nacional (automático)" no caso comum.',
  para_que_serve = 'É a base da insalubridade (CLT art. 192: 10%, 20% ou 40%). No automático o sistema usa o salário mínimo nacional vigente, com o decreto que o fixou, e troca sozinho na virada do ano. Pela Súmula Vinculante 4 do STF, sem lei nova a base segue o mínimo, salvo convenção/acordo coletivo.',
  exemplo = 'Automático: R$ 1.621,00 desde 01/01/2026 (Decreto 12.797/2025). Outra base: R$ 1.800,00 — "Convenção coletiva 2026 do sindicato X, cláusula 12".',
  erro_comum = 'Digitar o salário mínimo do ano como "outra base": ele congela e não acompanha o decreto do ano seguinte. Use o automático.',
  versao = versao + 1, atualizado_em = now()
WHERE chave = 'projetos.mao_obra.padrao.salario_minimo';

UPDATE public.erp_ajuda_campo SET
  para_que_serve = 'Valor do mês = % × base da insalubridade (salário mínimo nacional vigente ou a outra base da convenção, em "Configurar padrões").',
  exemplo = '20% de R$ 1.621,00 (mínimo 2026) = R$ 324,20',
  versao = versao + 1, atualizado_em = now()
WHERE chave = 'projetos.mao_obra.comp.insalubridade';

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES ('projetos.mao_obra.padrao.base_insalubridade', '/dashboard/projetos/mao-obra', 'Padrões', 'Base da insalubridade',
  'Escolha "Salário mínimo nacional (automático)" — o padrão — ou "Outra base (convenção coletiva)", informando o valor e o motivo (ex.: convenção coletiva X / piso da categoria).',
  'Define sobre qual valor a insalubridade é calculada (CLT art. 192). No automático vale o salário mínimo nacional vigente, cadastrado com o decreto que o fixou; se o mínimo do ano ainda não estiver cadastrado, a tela avisa "a confirmar".',
  'Automático: R$ 1.621,00 desde 01/01/2026 — Decreto 12.797/2025. Convenção: R$ 1.800,00 — piso da categoria na convenção 2026.',
  'Escolher "outra base" sem convenção ou acordo coletivo que a fixe: a insalubridade fica errada e o motivo é exigido.',
  'hub_construcao', 80, 'publicado')
ON CONFLICT (chave) DO UPDATE SET rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, status = 'publicado', atualizado_em = now();
