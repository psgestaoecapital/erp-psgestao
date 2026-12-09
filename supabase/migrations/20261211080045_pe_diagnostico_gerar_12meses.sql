-- Planejamento Estratégico — Diagnóstico automático dos últimos 12 meses (FATIA 1 · 1A banco)
-- Núcleo compartilhado (/_compartilhado). Vale para TODAS as empresas/verticais; nada cravado por cliente.
--
-- Reuso dos workers/base de BI (NÃO reescreve regra de negócio — só agrega por mês):
--   resultado  -> fn_bi_financeiro_montar(...).meses                 [restrito: direção]
--   comercial  -> fn_com_venda_item(...) agregado por mês            [aberto]
--   pessoas    -> fn_folha_competencias_resumo(...) por competência  [restrito: direção; agregado (LGPD, nunca por pessoa)]
--   producao   -> fn_bi_abate_painel(...,'mes').serie                [aberto; abatedouro]
--   suprimento -> fn_bi_compra_gado_painel(...).meses                [restrito: direção — mesma política do BI de Compra]
--   logistica  -> fn_bi_log_resumo(...) (total do período; série mensal/km entram na fatia 2)
--   ponto      -> sem fonte mensal consolidada hoje -> sem_dado
--
-- Guarda de leitura: fn__pe_pode(company,'ver'). Restrição por papel: fn__pe_pode(company,'financeiro')
--   (decide/direção/gerente/adm) — mesmo critério do "Restrito à direção" do BI Financeiro.
-- pe_diagnostico deixa de ser legível direto (REVOKE): a leitura só sai por fn_pe_diagnostico_ler,
--   que remove os blocos restritos conforme o papel de quem lê. Geração/leitura são SECURITY DEFINER.

-- ─────────────────────────────────────────────────────────────────────────────
-- Helper: formatação de número em português de dono (para a frase "leitura")
CREATE OR REPLACE FUNCTION public.fn__pe_fmt(p_v numeric, p_unidade text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_v IS NULL THEN '—'
    WHEN p_unidade = 'rs'  THEN 'R$ ' || translate(to_char(round(p_v),   'FM999G999G999G990'), ',.', '.,')
    WHEN p_unidade = 'pct' THEN translate(to_char(round(p_v,1), 'FM999G990D0'), ',.', '.,') || '%'
    WHEN p_unidade = 'kg'  THEN translate(to_char(round(p_v),   'FM999G999G990'), ',.', '.,') || ' kg'
    WHEN p_unidade = 'cab' THEN translate(to_char(round(p_v),   'FM999G999G990'), ',.', '.,') || ' cab'
    ELSE translate(to_char(round(p_v), 'FM999G999G990'), ',.', '.,')
  END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Helper: monta um bloco numérico a partir de uma série mensal normalizada
--   p_serie = jsonb array [{ "mes":"YYYY-MM", "valor":numeric, ... }], ordenada por mês.
--   Calcula total, média, variação (últimos 6 × 6 anteriores, só meses FECHADOS), dado_ate,
--   melhor/pior mês e a frase "leitura" por regra (sem IA paga — RD-42).
CREATE OR REPLACE FUNCTION public.fn__pe_bloco(
  p_chave text, p_titulo text, p_fonte text, p_unidade text,
  p_restrito text, p_serie jsonb, p_ano_ant numeric DEFAULT NULL, p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_mes_atual text := to_char(current_date, 'YYYY-MM');
  v_total numeric; v_n int; v_media numeric; v_closed numeric;
  v_last6 numeric; v_prior6 numeric; v_var numeric;
  v_dado_ate text; v_melhor text; v_pior text;
  v_leitura text; v_var_txt text := ''; v_ano_txt text := '';
  v_tag jsonb := CASE WHEN p_restrito IS NOT NULL THEN jsonb_build_object('restrito', p_restrito) ELSE '{}'::jsonb END;
BEGIN
  SELECT coalesce(sum(valor), 0), count(*), max(mes)
    INTO v_total, v_n, v_dado_ate
    FROM jsonb_to_recordset(p_serie) AS x(mes text, valor numeric);

  IF v_n = 0 OR v_total = 0 THEN
    RETURN jsonb_build_object(
      'chave', p_chave, 'titulo', p_titulo, 'fonte', p_fonte, 'unidade', p_unidade,
      'serie', '[]'::jsonb, 'total', 0, 'media', 0, 'variacao', NULL, 'dado_ate', NULL,
      'status', 'sem_dado', 'leitura', 'ainda não há dado desta área no sistema') || v_tag;
  END IF;

  v_media := v_total / nullif(v_n, 0);

  SELECT coalesce(sum(valor), 0) INTO v_closed
    FROM jsonb_to_recordset(p_serie) AS x(mes text, valor numeric) WHERE mes <> v_mes_atual;

  WITH c AS (
    SELECT valor, row_number() OVER (ORDER BY mes DESC) rn
    FROM jsonb_to_recordset(p_serie) AS x(mes text, valor numeric)
    WHERE mes <> v_mes_atual)
  SELECT coalesce(sum(valor) FILTER (WHERE rn <= 6), 0),
         coalesce(sum(valor) FILTER (WHERE rn > 6 AND rn <= 12), 0)
    INTO v_last6, v_prior6 FROM c;
  v_var := CASE WHEN v_prior6 = 0 THEN NULL ELSE round(100 * (v_last6 - v_prior6) / abs(v_prior6), 1) END;

  SELECT mes INTO v_melhor FROM jsonb_to_recordset(p_serie) AS x(mes text, valor numeric)
    WHERE mes <> v_mes_atual ORDER BY valor DESC NULLS LAST, mes LIMIT 1;
  SELECT mes INTO v_pior FROM jsonb_to_recordset(p_serie) AS x(mes text, valor numeric)
    WHERE mes <> v_mes_atual ORDER BY valor ASC NULLS LAST, mes LIMIT 1;

  IF v_var IS NOT NULL THEN
    v_var_txt := format(' Nos últimos 6 meses ficou %s%% %s os 6 anteriores.',
      translate(to_char(abs(v_var), 'FM999G990D0'), ',.', '.,'),
      CASE WHEN v_var >= 0 THEN 'acima d' ELSE 'abaixo d' END);
  END IF;
  IF p_ano_ant IS NOT NULL AND p_ano_ant <> 0 THEN
    v_ano_txt := format(' Ante o mesmo período do ano anterior: %s%%.',
      translate(to_char(round(100 * (v_closed - p_ano_ant) / abs(p_ano_ant), 1), 'FM999G990D0'), ',.', '.,'));
  END IF;
  v_leitura := format('%s somou %s no período (média %s/mês).%s%s',
    p_titulo, public.fn__pe_fmt(v_total, p_unidade), public.fn__pe_fmt(v_media, p_unidade), v_var_txt, v_ano_txt);

  RETURN jsonb_build_object(
    'chave', p_chave, 'titulo', p_titulo, 'fonte', p_fonte, 'unidade', p_unidade,
    'serie', p_serie, 'total', round(v_total, 2), 'media', round(v_media, 2),
    'variacao', v_var, 'dado_ate', v_dado_ate, 'melhor_mes', v_melhor, 'pior_mes', v_pior,
    'status', 'ok', 'leitura', v_leitura,
    'ano_anterior', CASE WHEN p_ano_ant IS NULL THEN NULL ELSE jsonb_build_object(
        'total', round(p_ano_ant, 2),
        'variacao', CASE WHEN p_ano_ant = 0 THEN NULL ELSE round(100 * (v_closed - p_ano_ant) / abs(p_ano_ant), 1) END) END
  ) || p_extra || v_tag;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Helper: aplica a restrição por papel (remove o conteúdo dos blocos restritos a quem não é direção)
CREATE OR REPLACE FUNCTION public.fn__pe_aplica_restricao(p_blocos jsonb, p_pode_fin boolean)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(jsonb_agg(
    CASE WHEN (b->>'restrito') = 'financeiro' AND NOT p_pode_fin THEN
      jsonb_build_object(
        'chave', b->>'chave', 'titulo', b->>'titulo', 'fonte', b->>'fonte',
        'unidade', b->>'unidade', 'restrito', 'financeiro', 'status', 'restrito',
        'serie', '[]'::jsonb, 'total', NULL, 'media', NULL, 'variacao', NULL, 'dado_ate', NULL,
        'leitura', 'Restrito à direção.')
    ELSE b END ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(p_blocos) WITH ORDINALITY AS t(b, ord);
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Gera (ou regenera) o diagnóstico de 12 meses do ciclo e grava em pe_diagnostico.
-- Retorna os blocos JÁ com a restrição por papel aplicada para quem chamou.
CREATE OR REPLACE FUNCTION public.fn_pe_diagnostico_gerar(p_ciclo_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_company uuid; v_uid uuid := auth.uid();
  v_hoje date := current_date; v_mes_ini date; v_de date; v_ate date; v_de_py date;
  v_pode_fin boolean;
  v_blocos jsonb := '[]'::jsonb; v_b jsonb; v_serie jsonb; v_py numeric; v_extra jsonb;
  v_fin jsonb; v_ab jsonb; v_cg jsonb; v_log jsonb;
BEGIN
  SELECT company_id INTO v_company FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'ver') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  v_pode_fin := public.fn__pe_pode(v_company, 'financeiro');

  v_mes_ini := date_trunc('month', v_hoje)::date;           -- 1º dia do mês corrente
  v_de  := (v_mes_ini - interval '12 months')::date;        -- início dos 12 meses fechados
  v_ate := v_hoje;                                          -- inclui o mês corrente parcial
  v_de_py := (v_de - interval '12 months')::date;           -- início da janela do ano anterior

  -- 1) RESULTADO (financeiro) — worker sem guarda; calcula sempre, restringe na leitura
  BEGIN
    v_fin := public.fn_bi_financeiro_montar(v_company, v_de_py, v_ate, 'competencia');
    WITH spine AS (SELECT to_char(g, 'YYYY-MM') mes FROM generate_series(v_de, v_ate, interval '1 month') g),
    src AS (SELECT m->>'mes' mes, (m->>'resultado_emissao')::numeric valor,
                   (m->>'receita_emissao')::numeric receita, (m->>'despesa_emissao')::numeric despesa
            FROM jsonb_array_elements(coalesce(v_fin->'meses', '[]'::jsonb)) m)
    SELECT jsonb_agg(jsonb_build_object('mes', s.mes, 'valor', round(coalesce(x.valor, 0), 2),
             'receita', round(coalesce(x.receita, 0), 2), 'despesa', round(coalesce(x.despesa, 0), 2)) ORDER BY s.mes)
      INTO v_serie FROM spine s LEFT JOIN src x USING (mes);
    SELECT coalesce(sum((m->>'resultado_emissao')::numeric), 0) INTO v_py
      FROM jsonb_array_elements(coalesce(v_fin->'meses', '[]'::jsonb)) m
      WHERE (m->>'mes') >= to_char(v_de_py, 'YYYY-MM') AND (m->>'mes') < to_char(v_de, 'YYYY-MM');
    v_extra := jsonb_build_object('margem_pct', v_fin->'resumo'->'margem_pct',
                 'receber_vencido', v_fin->'aberto'->'receber'->'vencido',
                 'inadimplencia_pct', v_fin->'aberto'->'inadimplencia_pct');
    v_b := public.fn__pe_bloco('resultado', 'Resultado gerencial', 'Financeiro (títulos a pagar e a receber)',
             'rs', 'financeiro', coalesce(v_serie, '[]'::jsonb), v_py, v_extra);
  EXCEPTION WHEN OTHERS THEN
    v_b := public.fn__pe_bloco('resultado', 'Resultado gerencial', 'Financeiro', 'rs', 'financeiro', '[]'::jsonb);
  END;
  v_blocos := v_blocos || v_b;

  -- 2) COMERCIAL (vendas) — base fn_com_venda_item agregada por mês
  BEGIN
    WITH spine AS (SELECT to_char(g, 'YYYY-MM') mes FROM generate_series(v_de, v_ate, interval '1 month') g),
    src AS (SELECT to_char(dia, 'YYYY-MM') mes, sum(valor) fat, sum(kg) kg, count(DISTINCT cliente_cod) cli
            FROM public.fn_com_venda_item(v_company, v_de_py, v_ate) GROUP BY 1)
    SELECT jsonb_agg(jsonb_build_object('mes', s.mes, 'valor', round(coalesce(x.fat, 0), 2),
             'kg', round(coalesce(x.kg, 0), 2), 'clientes', coalesce(x.cli, 0),
             'preco_medio', round(coalesce(x.fat, 0) / nullif(x.kg, 0), 2)) ORDER BY s.mes)
      INTO v_serie FROM spine s LEFT JOIN src x USING (mes);
    SELECT coalesce(sum(valor), 0) INTO v_py FROM public.fn_com_venda_item(v_company, v_de_py, v_ate)
      WHERE to_char(dia, 'YYYY-MM') >= to_char(v_de_py, 'YYYY-MM') AND to_char(dia, 'YYYY-MM') < to_char(v_de, 'YYYY-MM');
    v_b := public.fn__pe_bloco('comercial', 'Vendas', 'Comercial (notas de venda)', 'rs', NULL, coalesce(v_serie, '[]'::jsonb), v_py);
  EXCEPTION WHEN OTHERS THEN
    v_b := public.fn__pe_bloco('comercial', 'Vendas', 'Comercial', 'rs', NULL, '[]'::jsonb);
  END;
  v_blocos := v_blocos || v_b;

  -- 3) PESSOAS (folha) — agregado por competência (nunca por pessoa; LGPD)
  BEGIN
    WITH spine AS (SELECT to_char(g, 'YYYY-MM') mes FROM generate_series(v_de, v_ate, interval '1 month') g),
    src AS (SELECT to_char(competencia, 'YYYY-MM') mes, sum(total_geral) valor, max(n_func) n_func
            FROM public.fn_folha_competencias_resumo(v_company) GROUP BY 1)
    SELECT jsonb_agg(jsonb_build_object('mes', s.mes, 'valor', round(coalesce(x.valor, 0), 2),
             'n_func', coalesce(x.n_func, 0)) ORDER BY s.mes)
      INTO v_serie FROM spine s LEFT JOIN src x USING (mes);
    v_b := public.fn__pe_bloco('pessoas', 'Pessoas e folha', 'Folha de pagamento (agregado)', 'rs', 'financeiro', coalesce(v_serie, '[]'::jsonb));
  EXCEPTION WHEN OTHERS THEN
    v_b := public.fn__pe_bloco('pessoas', 'Pessoas e folha', 'Folha', 'rs', 'financeiro', '[]'::jsonb);
  END;
  v_blocos := v_blocos || v_b;

  -- 4) PRODUÇÃO (abate) — fn_bi_abate_painel(...,'mes').serie
  BEGIN
    v_ab := public.fn_bi_abate_painel(v_company, v_de, v_ate, 'mes');
    IF (v_ab->>'ok')::boolean IS DISTINCT FROM true THEN
      v_b := jsonb_build_object('chave', 'producao', 'titulo', 'Produção', 'fonte', 'Abate e produção',
               'serie', '[]'::jsonb, 'status', 'sem_dado', 'leitura', coalesce(v_ab->>'mensagem', 'ainda não há dado desta área no sistema'));
    ELSE
      WITH spine AS (SELECT to_char(g, 'YYYY-MM') mes FROM generate_series(v_de, v_ate, interval '1 month') g),
      src AS (SELECT left(e->>'per', 7) mes, sum((e->>'cabecas')::numeric) valor, sum((e->>'kg_carcaca')::numeric) kg
              FROM jsonb_array_elements(coalesce(v_ab->'serie', '[]'::jsonb)) e WHERE e->>'per' IS NOT NULL GROUP BY 1)
      SELECT jsonb_agg(jsonb_build_object('mes', s.mes, 'valor', coalesce(x.valor, 0),
               'kg_carcaca', round(coalesce(x.kg, 0), 0)) ORDER BY s.mes)
        INTO v_serie FROM spine s LEFT JOIN src x USING (mes);
      v_b := public.fn__pe_bloco('producao', 'Produção', 'Abate e produção', 'cab', NULL, coalesce(v_serie, '[]'::jsonb));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_b := public.fn__pe_bloco('producao', 'Produção', 'Produção', 'cab', NULL, '[]'::jsonb);
  END;
  v_blocos := v_blocos || v_b;

  -- 5) SUPRIMENTO (compra de matéria-prima) — restrito à direção (política do BI de Compra)
  BEGIN
    v_cg := public.fn_bi_compra_gado_painel(v_company, v_de, v_ate);
    IF (v_cg->>'ok')::boolean IS DISTINCT FROM true THEN
      v_b := jsonb_build_object('chave', 'suprimento', 'titulo', 'Matéria-prima', 'fonte', 'Compra de animais',
               'unidade', 'cab', 'restrito', 'financeiro', 'serie', '[]'::jsonb, 'status', 'restrito',
               'leitura', coalesce(v_cg->>'mensagem', 'Restrito à direção.'));
    ELSE
      WITH spine AS (SELECT to_char(g, 'YYYY-MM') mes FROM generate_series(v_de, v_ate, interval '1 month') g),
      src AS (SELECT m->>'mes' mes, (m->>'cab')::numeric valor, (m->>'arrobas')::numeric arrobas,
                     (m->>'valor')::numeric valor_rs, (m->>'produtores')::int produtores
              FROM jsonb_array_elements(coalesce(v_cg->'meses', '[]'::jsonb)) m)
      SELECT jsonb_agg(jsonb_build_object('mes', s.mes, 'valor', coalesce(x.valor, 0),
               'arrobas', round(coalesce(x.arrobas, 0), 1), 'valor_rs', round(coalesce(x.valor_rs, 0), 2),
               'produtores', coalesce(x.produtores, 0)) ORDER BY s.mes)
        INTO v_serie FROM spine s LEFT JOIN src x USING (mes);
      v_b := public.fn__pe_bloco('suprimento', 'Matéria-prima', 'Compra de animais', 'cab', 'financeiro', coalesce(v_serie, '[]'::jsonb));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_b := public.fn__pe_bloco('suprimento', 'Matéria-prima', 'Compra', 'cab', 'financeiro', '[]'::jsonb);
  END;
  v_blocos := v_blocos || v_b;

  -- 6) LOGÍSTICA — total do período (série mensal e custo/km entram na fatia 2)
  BEGIN
    v_log := public.fn_bi_log_resumo(v_company, v_de, v_ate);
    v_b := jsonb_build_object('chave', 'logistica', 'titulo', 'Logística', 'fonte', 'Frota e entregas',
             'unidade', 'rs', 'serie', '[]'::jsonb, 'total', round(coalesce((v_log->>'combustivel')::numeric, 0), 2),
             'media', NULL, 'variacao', NULL, 'dado_ate', to_char(v_ate, 'YYYY-MM'),
             'litros', round(coalesce((v_log->>'litros')::numeric, 0), 0),
             'status', CASE WHEN coalesce((v_log->>'combustivel')::numeric, 0) > 0 THEN 'parcial' ELSE 'sem_dado' END,
             'leitura', CASE WHEN coalesce((v_log->>'combustivel')::numeric, 0) > 0
                 THEN format('Combustível da frota no período: %s (%s litros). O detalhe mês a mês e o custo por km entram na próxima etapa.',
                      public.fn__pe_fmt((v_log->>'combustivel')::numeric, 'rs'),
                      translate(to_char(round((v_log->>'litros')::numeric), 'FM999G999G990'), ',.', '.,'))
                 ELSE 'ainda não há dado desta área no sistema' END);
  EXCEPTION WHEN OTHERS THEN
    v_b := jsonb_build_object('chave', 'logistica', 'titulo', 'Logística', 'fonte', 'Frota', 'serie', '[]'::jsonb,
             'status', 'sem_dado', 'leitura', 'ainda não há dado desta área no sistema');
  END;
  v_blocos := v_blocos || v_b;

  -- 7) PONTO — sem fonte mensal consolidada hoje
  v_blocos := v_blocos || jsonb_build_object('chave', 'ponto', 'titulo', 'Jornada', 'fonte', 'Ponto eletrônico',
                'serie', '[]'::jsonb, 'status', 'sem_dado', 'leitura', 'ainda não há dado desta área no sistema');

  -- grava o retrato completo (uma linha corrente por ciclo) e devolve já restrito ao papel de quem chamou
  DELETE FROM pe_diagnostico WHERE ciclo_id = p_ciclo_id;
  INSERT INTO pe_diagnostico (ciclo_id, company_id, periodo_de, periodo_ate, blocos, criado_por)
  VALUES (p_ciclo_id, v_company, v_de, v_ate, v_blocos, v_uid);

  RETURN jsonb_build_object('ok', true, 'ciclo_id', p_ciclo_id, 'periodo_de', v_de, 'periodo_ate', v_ate,
    'gerado_em', now(), 'blocos', public.fn__pe_aplica_restricao(v_blocos, v_pode_fin));
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Lê o diagnóstico do ciclo (gera no primeiro acesso) já restrito ao papel de quem lê.
CREATE OR REPLACE FUNCTION public.fn_pe_diagnostico_ler(p_ciclo_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_company uuid; v_pode_fin boolean; v_row pe_diagnostico%ROWTYPE;
BEGIN
  SELECT company_id INTO v_company FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente'); END IF;
  IF NOT public.fn__pe_pode(v_company, 'ver') THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;

  SELECT * INTO v_row FROM pe_diagnostico WHERE ciclo_id = p_ciclo_id ORDER BY gerado_em DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN public.fn_pe_diagnostico_gerar(p_ciclo_id);   -- primeiro acesso: gera e já devolve restrito
  END IF;

  v_pode_fin := public.fn__pe_pode(v_company, 'financeiro');
  RETURN jsonb_build_object('ok', true, 'ciclo_id', p_ciclo_id, 'periodo_de', v_row.periodo_de,
    'periodo_ate', v_row.periodo_ate, 'gerado_em', v_row.gerado_em,
    'blocos', public.fn__pe_aplica_restricao(v_row.blocos, v_pode_fin));
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- fn_pe_ciclo_criar passa a gerar o diagnóstico ao criar o ciclo (best-effort: nunca derruba a criação).
CREATE OR REPLACE FUNCTION public.fn_pe_ciclo_criar(p_company_id uuid, p_ano integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_ciclo    uuid;
  v_plugin   text;
  v_subtipo  text;
  v_versao   integer;
  i          integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado');
  END IF;
  IF p_company_id IS NULL OR p_ano IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros');
  END IF;
  IF NOT public.fn__pe_pode(p_company_id, 'editar') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao');
  END IF;

  SELECT lower(btrim(c.industria_subtipo)) INTO v_subtipo FROM companies c WHERE c.id = p_company_id;
  v_plugin := CASE
    WHEN v_subtipo ~ 'frigor|bovino|abate|carne|desoss' THEN 'frigorifico_bovinos'
    WHEN v_subtipo ~ 'metal|mecan|reboque|implement|solda' THEN 'metalmecanica'
    ELSE 'generico'
  END;

  -- Próxima versão para a mesma empresa+ano (baseline preservada: novo ciclo = nova versão)
  SELECT COALESCE(max(versao), 0) + 1 INTO v_versao FROM pe_ciclo WHERE company_id = p_company_id AND ano_base = p_ano;

  INSERT INTO pe_ciclo (company_id, nome, ano_base, horizonte_ini, horizonte_fim, plugin, status, versao, criado_por)
  VALUES (p_company_id, 'Planejamento ' || p_ano::text, p_ano, p_ano, p_ano + 3, v_plugin, 'rascunho', v_versao, auth.uid())
  RETURNING id INTO v_ciclo;

  -- 13 etapas (0..12)
  FOR i IN 0..12 LOOP
    INSERT INTO pe_etapa (ciclo_id, company_id, etapa, status)
    VALUES (v_ciclo, p_company_id, i, 'nao_iniciada')
    ON CONFLICT (ciclo_id, etapa) DO NOTHING;
  END LOOP;

  -- Criador entra como quem decide
  INSERT INTO pe_participante (ciclo_id, company_id, user_id, papel)
  VALUES (v_ciclo, p_company_id, auth.uid(), 'decide')
  ON CONFLICT (ciclo_id, user_id) DO NOTHING;

  -- Diagnóstico de 12 meses já carregado (não derruba a criação se alguma fonte falhar)
  BEGIN
    PERFORM public.fn_pe_diagnostico_gerar(v_ciclo);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object('ok', true, 'ciclo_id', v_ciclo, 'plugin', v_plugin, 'versao', v_versao);
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Leitura só pelas RPCs (tira o SELECT direto que vazaria folha/compra); escrita só pelo definer.
REVOKE ALL ON public.pe_diagnostico FROM anon;
REVOKE ALL ON public.pe_diagnostico FROM authenticated;

-- Funções SECURITY DEFINER: nunca para quem não está logado (anon/PUBLIC); só usuário logado e o serviço.
REVOKE ALL ON FUNCTION public.fn_pe_diagnostico_gerar(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pe_diagnostico_ler(uuid)   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pe_ciclo_criar(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pe_diagnostico_gerar(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_pe_diagnostico_ler(uuid)   TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_pe_ciclo_criar(uuid, integer) TO authenticated, service_role;
