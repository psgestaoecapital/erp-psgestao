-- RH / EHS · eSocial · RD-107 · EC 141/2026 — DATA DE REFERÊNCIA da validade do tipo de jornada (follow-up da #8282)
-- Problema (revisão do Eng. Chefe): a data de referência era max(vigencia_fim)+1 do catálogo. Um fim de vigência
-- distante (ex.: 2030) faria TODOS os códigos serem avaliados em 2030 — recusando antes da hora quem vence antes e
-- aceitando código cujo início ainda não chegou.
-- Regra nova, numa função helper ÚNICA usada pela validação (lote + ficha) e pelo painel:
--   ref = GREATEST(current_date, (menor vigencia_fim ativo entre hoje e hoje+90 dias) + 1), com fallback current_date.
--   Hoje (09/12/2026) → 16/12/2026 (fim dos códigos 3–6 em 15/12); depois de 15/12 → a própria data do dia.
-- A janela de 90 dias (definida pelo Eng. Chefe) limita a antecipação: só um fim de vigência próximo puxa a referência
-- para frente; um fim distante (2030) não afeta a validação de hoje.
-- CREATE OR REPLACE de fn__esocial_tp_jornada_validar e fn_rh_jornada_esocial_painel (mesmas assinaturas, retornos e
-- permissões da #8282; só a data de referência muda). Não grava dado de cliente. Prova (RD-38) no corpo da PR.

-- ---------------------------------------------------------------------------------------------------------------------
-- Helper único: data de referência da validade do tpJornada
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn__esocial_tp_jornada_data_referencia()
RETURNS date
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT GREATEST(
           current_date,
           COALESCE((SELECT min(j.vigencia_fim) + 1
                       FROM public.esocial_tp_jornada j
                      WHERE j.ativo
                        AND j.vigencia_fim >= current_date
                        AND j.vigencia_fim <  current_date + 90),
                    current_date));
$$;
REVOKE ALL ON FUNCTION public.fn__esocial_tp_jornada_data_referencia() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__esocial_tp_jornada_data_referencia() TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- Validação (lote + ficha) passa a usar o helper
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn__esocial_tp_jornada_validar(p_cod text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cod   text := NULLIF(btrim(COALESCE(p_cod, '')), '');
  v_ref   date;
  v_cat   record;
BEGIN
  v_ref := public.fn__esocial_tp_jornada_data_referencia();

  IF v_cod IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_vazio', 'data_referencia', v_ref,
      'mensagem', 'Escolha o tipo de jornada a aplicar.');
  END IF;

  SELECT j.codigo, j.descricao, j.vigencia_inicio, j.vigencia_fim INTO v_cat
    FROM public.esocial_tp_jornada j WHERE j.codigo = v_cod AND j.ativo;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'codigo_inexistente', 'data_referencia', v_ref,
      'mensagem', format('O tipo de jornada %s não existe no catálogo do eSocial. Escolha um tipo da lista.', v_cod));
  END IF;
  IF v_cat.vigencia_fim IS NOT NULL AND v_cat.vigencia_fim < v_ref THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'codigo_vencido', 'data_referencia', v_ref,
      'mensagem', format('O tipo %s deixa de ser aceito pelo eSocial depois de %s (EC 141/2026). Escolha um dos tipos válidos.',
                         v_cod, to_char(v_cat.vigencia_fim, 'DD/MM/YYYY')));
  END IF;
  IF v_cat.vigencia_inicio IS NOT NULL AND v_cat.vigencia_inicio > v_ref THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'codigo_futuro', 'data_referencia', v_ref,
      'mensagem', format('O tipo %s só passa a ser aceito pelo eSocial em %s. Escolha um dos tipos válidos hoje.',
                         v_cod, to_char(v_cat.vigencia_inicio, 'DD/MM/YYYY')));
  END IF;

  RETURN jsonb_build_object('ok', true, 'codigo', v_cat.codigo, 'descricao', v_cat.descricao, 'data_referencia', v_ref);
END;
$$;
REVOKE ALL ON FUNCTION public.fn__esocial_tp_jornada_validar(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__esocial_tp_jornada_validar(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- Painel passa a usar o helper (prazo exibido = véspera da referência, só quando há fim de vigência próximo)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rh_jornada_esocial_painel(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_prazo   date;
  v_ref     date;
  v_fim     date := current_date - 1;          -- ontem: o dia de hoje ainda está em aberto no ponto
  v_ini     date := current_date - 60;          -- janela de 60 dias
  v_min_sem int  := 4;                          -- mínimo de semanas completas para sugerir
  v_out     jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_company_id IS NULL OR p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  v_ref := public.fn__esocial_tp_jornada_data_referencia();
  -- prazo exibido ("faltam N até …") = véspera da data de referência, só quando há um fim de vigência próximo
  v_prazo := CASE WHEN v_ref > current_date THEN v_ref - 1 END;

  WITH
  cat AS (
    SELECT j.codigo, j.descricao, j.vigencia_inicio, j.vigencia_fim, j.fonte_url, j.base_legal, j.observacao,
           ((j.vigencia_inicio IS NULL OR j.vigencia_inicio <= v_ref)
        AND (j.vigencia_fim    IS NULL OR j.vigencia_fim    >= v_ref)) AS valido_pos_prazo
      FROM public.esocial_tp_jornada j
     WHERE j.ativo
  ),
  func AS (
    SELECT f.id, f.nome_completo, f.cargo, f.setor, f.matricula, f.tp_jornada, f.tp_jornada_atualizado_em,
           NULLIF(regexp_replace(COALESCE(f.cpf, ''), '\D', '', 'g'), '') AS cpf_n
      FROM public.compliance_funcionarios f
     WHERE f.company_id = p_company_id
       AND f.ativo
       AND f.vinculo_tipo IS DISTINCT FROM 'terceirizado'
  ),
  -- dias TRABALHADOS na janela (batida com horas > 0), por CPF
  pd AS (
    SELECT regexp_replace(d.cpf, '\D', '', 'g') AS cpf_n, d.data, sum(COALESCE(d.worked_seconds, 0)) AS ws
      FROM public.ind_ponto_dia d
     WHERE d.company_id = p_company_id
       AND d.data BETWEEN v_ini AND v_fim
       AND COALESCE(d.worked_seconds, 0) > 0
       AND regexp_replace(COALESCE(d.cpf, ''), '\D', '', 'g') IN (SELECT cpf_n FROM func WHERE cpf_n IS NOT NULL)
     GROUP BY 1, 2
  ),
  lim AS (
    SELECT p.cpf_n, min(p.data) AS d0, max(p.data) AS d1, count(*) AS dias, avg(p.ws) AS ws_med,
           count(q.data) AS dias_seguidos   -- dias trabalhados logo depois de outro dia trabalhado
      FROM pd p LEFT JOIN pd q ON q.cpf_n = p.cpf_n AND q.data = p.data - 1
     GROUP BY p.cpf_n
  ),
  -- semanas COMPLETAS (segunda a domingo) entre a 1ª batida e ontem; descarta semana sem nenhum dia trabalhado
  -- (férias/afastamento não viram "folga")
  sem AS (
    SELECT l.cpf_n, gs::date AS ini
      FROM lim l,
           generate_series(date_trunc('week', l.d0)::date + CASE WHEN extract(isodow FROM l.d0) = 1 THEN 0 ELSE 7 END,
                           v_fim - 6, interval '7 day') gs
  ),
  sw AS (
    SELECT s.cpf_n, s.ini,
           COALESCE(array_agg(extract(isodow FROM p.data)::int) FILTER (WHERE p.data IS NOT NULL), '{}'::int[]) AS trab
      FROM sem s LEFT JOIN pd p ON p.cpf_n = s.cpf_n AND p.data BETWEEN s.ini AND s.ini + 6
     GROUP BY 1, 2
  ),
  swv AS (SELECT * FROM sw WHERE cardinality(trab) > 0),
  est AS (
    SELECT w.cpf_n,
           count(*)                                                     AS n,
           count(*) FILTER (WHERE 7 - cardinality(w.trab) >= 2)         AS n_2folgas,
           count(*) FILTER (WHERE NOT (7 = ANY (w.trab)))               AS n_dom,
           count(*) FILTER (WHERE NOT (1 = ANY (w.trab)))               AS f1,
           count(*) FILTER (WHERE NOT (2 = ANY (w.trab)))               AS f2,
           count(*) FILTER (WHERE NOT (3 = ANY (w.trab)))               AS f3,
           count(*) FILTER (WHERE NOT (4 = ANY (w.trab)))               AS f4,
           count(*) FILTER (WHERE NOT (5 = ANY (w.trab)))               AS f5,
           count(*) FILTER (WHERE NOT (6 = ANY (w.trab)))               AS f6
      FROM swv w GROUP BY w.cpf_n
  ),
  fx AS (
    -- dias da semana (seg..sáb) de folga em >= 85% das semanas = "fixos"; ordenados do mais frequente
    SELECT e.*, ceil(0.85 * e.n)::int AS corte,
           ARRAY(SELECT dd FROM unnest(ARRAY[1,2,3,4,5,6], ARRAY[e.f1,e.f2,e.f3,e.f4,e.f5,e.f6]) AS t(dd, c)
                  WHERE c >= ceil(0.85 * e.n) ORDER BY c DESC, dd) AS fixos
      FROM est e
  ),
  sug AS (
    SELECT l.cpf_n, l.dias, l.ws_med, l.dias_seguidos, x.n, x.n_2folgas, x.n_dom, x.corte, x.fixos,
           (ARRAY['às segundas','às terças','às quartas','às quintas','às sextas','aos sábados','aos domingos']) AS nm,
           -- semanas em que domingo E o 1º dia fixo folgaram juntos
           (SELECT count(*) FROM swv w WHERE w.cpf_n = l.cpf_n AND NOT (7 = ANY (w.trab))
                                         AND x.fixos[1] IS NOT NULL AND NOT (x.fixos[1] = ANY (w.trab))) AS n_dom_fixo
      FROM lim l LEFT JOIN fx x ON x.cpf_n = l.cpf_n
  ),
  regra AS (
    SELECT s.cpf_n,
      CASE
        -- 12x36: média ~12 h por dia trabalhado e quase nunca dois dias seguidos
        WHEN s.dias >= 8 AND s.ws_med >= 10.5 * 3600 AND s.dias_seguidos::numeric / s.dias <= 0.15 THEN '2'
        WHEN COALESCE(s.n, 0) < v_min_sem THEN NULL
        WHEN s.n_2folgas < s.corte THEN NULL
        WHEN s.n_dom >= s.corte AND cardinality(s.fixos) >= 1 THEN '13'
        WHEN s.n_dom >= s.corte THEN '14'
        WHEN s.n_dom > 0 AND cardinality(s.fixos) >= 2 THEN '16'
        WHEN s.n_dom > 0 THEN '15'
        WHEN cardinality(s.fixos) >= 2 THEN '18'
        ELSE '17'
      END AS codigo,
      CASE
        WHEN s.dias >= 8 AND s.ws_med >= 10.5 * 3600 AND s.dias_seguidos::numeric / s.dias <= 0.15 THEN
          format('turnos de cerca de %s h em dias alternados (%s dias trabalhados nos últimos 60)', round(s.ws_med / 3600.0), s.dias)
        WHEN COALESCE(s.n, 0) < v_min_sem THEN NULL
        WHEN s.n_2folgas < s.corte THEN NULL
        WHEN s.n_dom >= s.corte AND cardinality(s.fixos) >= 1 THEN
          format('folga aos domingos e %s em %s de %s semanas', s.nm[s.fixos[1]], s.n_dom_fixo, s.n)
        WHEN s.n_dom >= s.corte THEN
          format('folga aos domingos em %s de %s semanas; o outro dia de folga muda', s.n_dom, s.n)
        WHEN s.n_dom > 0 AND cardinality(s.fixos) >= 2 THEN
          format('folga fixa %s e %s; domingo de folga em %s de %s semanas', s.nm[s.fixos[1]], s.nm[s.fixos[2]], s.n_dom, s.n)
        WHEN s.n_dom > 0 THEN
          format('duas folgas em dias que mudam; caem no domingo em %s de %s semanas', s.n_dom, s.n)
        WHEN cardinality(s.fixos) >= 2 THEN
          format('folga fixa %s e %s, nunca no domingo (%s semanas)', s.nm[s.fixos[1]], s.nm[s.fixos[2]], s.n)
        ELSE
          format('duas folgas em dias que mudam, nunca no domingo (%s semanas)', s.n)
      END AS explicacao,
      CASE
        WHEN s.dias >= 8 AND s.ws_med >= 10.5 * 3600 AND s.dias_seguidos::numeric / s.dias <= 0.15 THEN NULL
        WHEN COALESCE(s.n, 0) < v_min_sem THEN
          format('sem sugestão: só %s semana(s) completa(s) com batidas nos últimos 60 dias (mínimo %s) — defina manualmente',
                 COALESCE(s.n, 0), v_min_sem)
        WHEN s.n_2folgas < s.corte THEN
          format('sem sugestão: folgou 2 dias em só %s de %s semanas (padrão de 6 dias por semana, que a EC 141/2026 encerra) — ajuste a escala e defina manualmente',
                 s.n_2folgas, s.n)
      END AS motivo,
      s.n AS semanas
    FROM sug s
  ),
  esc AS (
    SELECT DISTINCT ON (regexp_replace(COALESCE(j.cpf, ''), '\D', '', 'g'))
           regexp_replace(COALESCE(j.cpf, ''), '\D', '', 'g') AS cpf_n, j.escala_nome, j.tipo_escala
      FROM public.ind_ponto_jornada j
     WHERE j.company_id = p_company_id
       AND (j.vigencia_fim IS NULL OR j.vigencia_fim >= current_date)
       AND COALESCE(j.cpf, '') <> ''
     ORDER BY regexp_replace(COALESCE(j.cpf, ''), '\D', '', 'g'), j.vigencia_inicio DESC NULLS LAST
  ),
  linhas AS (
    SELECT f.id, f.nome_completo, f.cargo, f.setor, f.tp_jornada, f.tp_jornada_atualizado_em,
           c.descricao AS tp_descricao,
           COALESCE(c.valido_pos_prazo, false) AS tp_valido,
           (f.tp_jornada IS NULL OR NOT COALESCE(c.valido_pos_prazo, false)) AS falta,
           COALESCE(e.escala_nome, e.tipo_escala) AS escala,
           CASE WHEN r.codigo IS NOT NULL AND sc.valido_pos_prazo THEN r.codigo END AS sug_codigo,
           CASE WHEN r.codigo IS NOT NULL AND sc.valido_pos_prazo THEN r.explicacao END AS sug_explicacao,
           CASE
             WHEN f.cpf_n IS NULL THEN 'sem sugestão: funcionário sem CPF no cadastro — defina manualmente'
             WHEN r.cpf_n IS NULL THEN 'sem sugestão: sem batidas de ponto nos últimos 60 dias — defina manualmente'
             WHEN r.codigo IS NOT NULL AND NOT COALESCE(sc.valido_pos_prazo, false)
               THEN 'sem sugestão: o padrão encontrado não tem código válido no catálogo — defina manualmente'
             ELSE r.motivo
           END AS sug_motivo,
           r.semanas
      FROM func f
      LEFT JOIN cat c  ON c.codigo = f.tp_jornada
      LEFT JOIN regra r ON r.cpf_n = f.cpf_n
      LEFT JOIN cat sc ON sc.codigo = r.codigo
      LEFT JOIN esc e  ON e.cpf_n = f.cpf_n
  )
  SELECT jsonb_build_object(
    'ok', true,
    'prazo', v_prazo,
    'data_referencia', v_ref,
    'janela', jsonb_build_object('inicio', v_ini, 'fim', v_fim),
    'pode_editar', public.fn__rh_pode_definir_jornada(p_company_id),
    'total', (SELECT count(*) FROM linhas),
    'faltam', (SELECT count(*) FROM linhas WHERE falta),
    'com_sugestao', (SELECT count(*) FROM linhas WHERE falta AND sug_codigo IS NOT NULL),
    'terceirizados_fora', (SELECT count(*) FROM public.compliance_funcionarios t
                            WHERE t.company_id = p_company_id AND t.ativo AND t.vinculo_tipo = 'terceirizado'),
    'catalogo', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'codigo', c.codigo, 'descricao', c.descricao, 'valido', c.valido_pos_prazo,
                    'vigencia_fim', c.vigencia_fim, 'observacao', c.observacao, 'fonte_url', c.fonte_url,
                    'base_legal', c.base_legal)
                  ORDER BY (c.codigo ~ '^[0-9]+$') DESC, length(c.codigo), c.codigo) FROM cat c), '[]'::jsonb),
    'funcionarios', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'id', l.id, 'nome', l.nome_completo, 'cargo', l.cargo, 'setor', l.setor, 'escala', l.escala,
                    'tp_jornada', l.tp_jornada, 'tp_descricao', l.tp_descricao, 'tp_valido', l.tp_valido,
                    'falta', l.falta, 'atualizado_em', l.tp_jornada_atualizado_em,
                    'sugestao', CASE WHEN l.sug_codigo IS NULL THEN NULL
                                     ELSE jsonb_build_object('codigo', l.sug_codigo, 'explicacao', l.sug_explicacao,
                                                             'semanas', l.semanas) END,
                    'sem_sugestao', CASE WHEN l.sug_codigo IS NULL THEN l.sug_motivo END)
                  ORDER BY l.falta DESC, l.nome_completo) FROM linhas l), '[]'::jsonb)
  ) INTO v_out;

  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_rh_jornada_esocial_painel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rh_jornada_esocial_painel(uuid) TO authenticated, service_role;
