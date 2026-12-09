-- RH / EHS · eSocial · RD-107 · EC 141/2026 (fim da escala 6x1) · "Tipo de jornada" em LOTE + SUGESTÃO PELO PONTO
-- Norma: EC 141/2026 + comunicado eSocial dos novos códigos tpJornada (NT S-1.3 nº 08/2026, 24/11/2026).
-- Catálogo parametrizado (fonte_url, vigência): public.esocial_tp_jornada (#7915). Nenhuma data/código cravado aqui:
--   • o PRAZO é o maior vigencia_fim do catálogo (hoje 15/12/2026) e a data de referência é o dia seguinte;
--   • "código válido" = ativo e vigente na data de referência; "vencido" = não vigente nela.
--
-- O que esta migration cria (funções novas + 1 CREATE OR REPLACE pedido pelo Eng. Chefe; não grava dado de cliente):
--   0) fn__esocial_tp_jornada_validar(p_cod) — regra ÚNICA de validade do código (catálogo, data de referência) usada
--      pelo lote E pela ficha individual: inexistente / vencido / ainda não vigente → recusa com a mensagem do porquê.
--   1) fn_rh_jornada_esocial_painel(p_company_id)  — lista os vínculos DIRETOS ativos com tipo de jornada atual, escala do
--      ponto, se falta definir até o prazo e a SUGESTÃO calculada pelo padrão real das batidas (ind_ponto_dia, por CPF,
--      últimos 60 dias). A sugestão NUNCA é gravada: o RH confirma pela tela (fn_..._definir_lote).
--   2) fn_rh_funcionario_jornada_definir_lote(p_company_id, p_ids, p_tp, p_origem) — grava o tipo em lote, com guarda de
--      empresa + perfil de RH/diretoria/admin, recusa código vencido/inexistente e registra auditoria por pessoa
--      (audit_log_global: quem, quando, antes, depois, origem e o lote).
--   3) Textos do "?" (RD-95) para as duas telas que usam o painel: lista de funcionários (EHS) e Quadro de pessoal (RH).
--   4) CREATE OR REPLACE fn_rh_funcionario_jornada_definir(p_funcionario_id, p_tp_jornada) — a ficha individual passa a
--      usar a MESMA validade do catálogo (item 0), a MESMA guarda (fn__rh_pode_definir_jornada) e grava auditoria
--      (audit_log_global, acao 'tp_jornada_individual'). Assinatura, retorno (jsonb = fn_rh_funcionario_jornada_obter),
--      SECURITY DEFINER, search_path e permissões (authenticated, service_role) preservados. Erros seguem por RAISE
--      (como antes), agora com o texto do porquê.
--
-- Terceirizados (vinculo_tipo = 'terceirizado') ficam FORA da conta: o S-2200/S-2206 deles é da empresa prestadora.
-- Prova (RD-38) no corpo da PR. RD-100: sem nome de terceiro. LGPD: o painel não devolve CPF nem salário.

-- ---------------------------------------------------------------------------------------------------------------------
-- Guarda: quem pode DEFINIR o tipo de jornada em lote (RH industrial, sócio, admin global, ou perfil de gestão da empresa)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn__rh_pode_definir_jornada(p_company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT auth.uid() IS NOT NULL
     AND p_company_id IN (SELECT get_user_company_ids())
     AND (public.fn__rh_pode_custo(p_company_id)
          OR EXISTS (SELECT 1 FROM public.user_companies uc
                      WHERE uc.company_id = p_company_id AND uc.user_id = auth.uid()
                        AND uc.role IN ('acesso_total', 'adm', 'owner', 'diretor')));
$$;
REVOKE ALL ON FUNCTION public.fn__rh_pode_definir_jornada(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__rh_pode_definir_jornada(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 0) Regra única de validade do código tpJornada (catálogo parametrizado, data de referência = dia seguinte ao prazo)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn__esocial_tp_jornada_validar(p_cod text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cod   text := NULLIF(btrim(COALESCE(p_cod, '')), '');
  v_prazo date;
  v_ref   date;
  v_cat   record;
BEGIN
  SELECT max(j.vigencia_fim) INTO v_prazo FROM public.esocial_tp_jornada j WHERE j.ativo AND j.vigencia_fim IS NOT NULL;
  v_ref := COALESCE(v_prazo + 1, current_date);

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
-- 1) Painel: vínculos + sugestão pelo ponto (uma consulta por empresa, sem função por linha)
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

  SELECT max(j.vigencia_fim) INTO v_prazo
    FROM public.esocial_tp_jornada j WHERE j.ativo AND j.vigencia_fim IS NOT NULL;
  v_ref := COALESCE(v_prazo + 1, current_date);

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

-- ---------------------------------------------------------------------------------------------------------------------
-- 2) Definir em lote, com guarda e auditoria por pessoa
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rh_funcionario_jornada_definir_lote(
  p_company_id uuid,
  p_ids        uuid[],
  p_tp         text,
  p_origem     text DEFAULT 'manual'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cod    text := NULLIF(btrim(COALESCE(p_tp, '')), '');
  v_origem text := CASE WHEN p_origem IN ('manual', 'sugestao_ponto') THEN p_origem ELSE 'manual' END;
  v_val    jsonb;
  v_ref    date;
  v_lote   uuid := gen_random_uuid();
  v_email  text;
  v_pedidos int := COALESCE(cardinality(p_ids), 0);
  v_alt    int := 0;
  v_iguais int := 0;
BEGIN
  IF auth.uid() IS NULL OR p_company_id IS NULL OR p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso',
      'mensagem', 'Você não tem acesso a esta empresa. Peça ao administrador para vincular seu usuário a ela.');
  END IF;
  IF NOT public.fn__rh_pode_definir_jornada(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao_rh',
      'mensagem', 'Só o perfil de RH, sócio, diretoria ou administrador define o tipo de jornada. Peça a quem tem esse perfil.');
  END IF;
  IF v_pedidos = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nenhum_selecionado',
      'mensagem', 'Nenhum funcionário selecionado. Marque ao menos um na lista.');
  END IF;
  IF v_pedidos > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'lote_grande',
      'mensagem', 'Lote acima de 2.000 funcionários. Filtre por setor ou cargo e aplique em partes.');
  END IF;
  -- mesma regra de validade da ficha individual (fn__esocial_tp_jornada_validar)
  v_val := public.fn__esocial_tp_jornada_validar(v_cod);
  IF NOT (v_val->>'ok')::boolean THEN
    RETURN jsonb_build_object('ok', false, 'erro', v_val->>'erro', 'mensagem', v_val->>'mensagem');
  END IF;
  v_ref := (v_val->>'data_referencia')::date;

  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = auth.uid();

  WITH alvo AS (
    SELECT f.id, f.tp_jornada AS antes
      FROM public.compliance_funcionarios f
     WHERE f.id = ANY (p_ids) AND f.company_id = p_company_id AND f.ativo
       AND f.vinculo_tipo IS DISTINCT FROM 'terceirizado'
     FOR UPDATE
  ),
  upd AS (
    UPDATE public.compliance_funcionarios f
       SET tp_jornada = v_cod,
           tp_jornada_atualizado_em  = now(),
           tp_jornada_atualizado_por = auth.uid(),
           updated_at = now()
      FROM alvo a
     WHERE f.id = a.id AND a.antes IS DISTINCT FROM v_cod
    RETURNING f.id, a.antes
  ),
  aud AS (
    INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo, created_at)
    SELECT p_company_id, auth.uid(), v_email, 'compliance_funcionarios', u.id::text, 'tp_jornada_lote',
           jsonb_build_object('tp_jornada', u.antes),
           jsonb_build_object('tp_jornada', v_cod, 'origem', v_origem, 'lote_id', v_lote,
                              'norma', 'EC 141/2026 · eSocial tpJornada', 'data_referencia', v_ref),
           now()
      FROM upd u
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM aud), (SELECT count(*) FROM alvo) - (SELECT count(*) FROM upd)
    INTO v_alt, v_iguais;

  RETURN jsonb_build_object(
    'ok', true,
    'lote_id', v_lote,
    'tp_jornada', v_cod,
    'descricao', v_val->>'descricao',
    'origem', v_origem,
    'pedidos', v_pedidos,
    'alterados', v_alt,
    'ja_estavam', v_iguais,
    'ignorados', v_pedidos - v_alt - v_iguais
  );
END;
$$;
REVOKE ALL ON FUNCTION public.fn_rh_funcionario_jornada_definir_lote(uuid, uuid[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rh_funcionario_jornada_definir_lote(uuid, uuid[], text, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4) Ficha individual: mesma validade (item 0), mesma guarda e auditoria. Assinatura/retorno/permissões preservados.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rh_funcionario_jornada_definir(p_funcionario_id uuid, p_tp_jornada text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_company uuid;
  v_antes   text;
  v_cod     text := NULLIF(btrim(p_tp_jornada), '');
  v_val     jsonb;
  v_email   text;
BEGIN
  SELECT f.company_id, f.tp_jornada INTO v_company, v_antes
  FROM public.compliance_funcionarios f
  WHERE f.id = p_funcionario_id
    AND f.company_id IN (SELECT get_user_company_ids())
  FOR UPDATE;
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'Funcionário não encontrado nesta empresa ou sem permissão.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.fn__rh_pode_definir_jornada(v_company) THEN
    RAISE EXCEPTION 'Só o perfil de RH, sócio, diretoria ou administrador define o tipo de jornada. Peça a quem tem esse perfil.'
      USING ERRCODE = '42501';
  END IF;

  -- limpar (NULL) continua permitido; código informado passa pela MESMA regra do lote
  IF v_cod IS NOT NULL THEN
    v_val := public.fn__esocial_tp_jornada_validar(v_cod);
    IF NOT (v_val->>'ok')::boolean THEN
      RAISE EXCEPTION '%', v_val->>'mensagem' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_antes IS DISTINCT FROM v_cod THEN
    UPDATE public.compliance_funcionarios
       SET tp_jornada = v_cod,
           tp_jornada_atualizado_em  = now(),
           tp_jornada_atualizado_por = auth.uid(),
           updated_at = now()
     WHERE id = p_funcionario_id;

    SELECT u.email INTO v_email FROM auth.users u WHERE u.id = auth.uid();
    INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo, created_at)
    VALUES (v_company, auth.uid(), v_email, 'compliance_funcionarios', p_funcionario_id::text, 'tp_jornada_individual',
            jsonb_build_object('tp_jornada', v_antes),
            jsonb_build_object('tp_jornada', v_cod, 'origem', 'ficha',
                               'norma', 'EC 141/2026 · eSocial tpJornada',
                               'data_referencia', v_val->>'data_referencia'),
            now());
  END IF;

  RETURN (SELECT to_jsonb(o) FROM public.fn_rh_funcionario_jornada_obter(p_funcionario_id) o);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_rh_funcionario_jornada_definir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rh_funcionario_jornada_definir(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3) Ajuda "?" (RD-95) — mesmas chaves nas duas telas que usam o painel (prefixo por tela, chave única por rota)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT t.prefixo || '.' || v.suf, 'Tipo de jornada (eSocial)', v.rotulo, v.o, v.p, v.e, v.x, v.ordem, t.rota, t.vertical, 'publicado'
FROM (VALUES
  ('compliance.funcionarios.jornada_lote', '/dashboard/ehs/funcionarios', 'ehs'),
  ('rh.quadro.jornada_lote',               '/dashboard/industrial/rh/quadro', 'industrial')
) AS t(prefixo, rota, vertical)
CROSS JOIN (VALUES
 ('contador', 'Faltam até o prazo',
  'Nada a preencher — é um indicador. Conta os funcionários ativos de vínculo direto que ainda não têm um Tipo de jornada (eSocial) válido depois do prazo: os sem tipo e os num código que deixa de ser aceito.',
  'Mostra quanto falta para a empresa estar em dia com a EC 141/2026 (fim da escala 6x1). O prazo vem do catálogo do eSocial cadastrado no sistema, com o link da norma.',
  '"Faltam 214 funcionários até 15/12" — depois de aplicar o tipo 13 ao setor de produção, cai para 40.',
  'Achar que terceirizado entra na conta: o tipo de jornada dele é informado pela empresa prestadora.', 30),
 ('empresa', 'Empresa',
  'Quando há mais de uma empresa em tela, escolha de qual delas você vai definir o tipo de jornada. O lote vale para uma empresa por vez.',
  'Cada empresa tem os próprios vínculos no eSocial; o contador e a lista mudam conforme a empresa escolhida.',
  'Grupo com duas empresas: escolher a fábrica, aplicar, depois escolher a filial.',
  'Achar que o lote vale para as duas empresas ao mesmo tempo — ele grava só na empresa escolhida.', 29),
 ('so_falta', 'Só quem falta',
  'Marque para ver só quem ainda precisa de tipo de jornada válido. Desmarque para ver todo mundo e conferir o que já foi definido.',
  'Ajuda a trabalhar a lista de pendências até zerar.',
  'Marcado: a lista mostra só as 40 pessoas pendentes; desmarcado: mostra todos os vínculos diretos ativos.',
  'Desmarcar e aplicar um tipo a todos sem querer — confira a seleção antes de aplicar.', 31),
 ('filtro_setor', 'Setor',
  'Escolha um setor para selecionar de uma vez as pessoas dele.',
  'Na maioria das empresas a escala é a mesma dentro do setor; filtrar por setor deixa o lote rápido.',
  'Setor "Produção" → marcar todos → aplicar o tipo 13.',
  'Aplicar o tipo do setor a quem tem escala diferente (ex.: vigia 12x36 lotado na produção) — confira a coluna Escala.', 32),
 ('filtro_cargo', 'Cargo',
  'Escolha um cargo para afinar a seleção.',
  'Combina com o filtro de setor para separar quem tem escala diferente no mesmo setor.',
  'Setor "Manutenção" + cargo "Vigia".',
  'Esquecer o filtro de setor ligado e achar que o cargo sumiu.', 33),
 ('filtro_escala', 'Escala',
  'Escolha a escala cadastrada no ponto (ex.: 5x2, 12x36) para selecionar quem trabalha nela.',
  'A escala do ponto é a pista mais forte do tipo de jornada no eSocial.',
  'Escala "12x36 noturno" → aplicar o tipo 2 (12x36).',
  'Escala antiga de 6 dias por semana: ela termina com a EC 141/2026 — ajuste a escala antes de escolher o tipo.', 34),
 ('selecionar', 'Selecionar',
  'Marque as pessoas que vão receber o mesmo tipo de jornada. A caixa do cabeçalho marca todas as que estão na lista filtrada.',
  'Define quem entra no lote. Nada é gravado só por marcar.',
  'Filtrar setor "Expedição", marcar o cabeçalho, escolher o tipo e aplicar.',
  'Marcar a lista inteira com filtro errado — confira o número de selecionados no botão Aplicar.', 35),
 ('tipo', 'Tipo de jornada a aplicar',
  'Escolha o código do eSocial que descreve a jornada das pessoas marcadas. Os códigos que deixam de ser aceitos aparecem desabilitados, com o motivo.',
  'É o tpJornada que vai no cadastro do vínculo (S-2200/S-2206). Depois do prazo, só os códigos novos da EC 141/2026 e os que continuam válidos são aceitos.',
  '13 — um descanso sempre no domingo e outro em dia fixo (ex.: folga sábado e domingo).',
  'Escolher 3, 4, 5 ou 6: deixam de ser aceitos depois de 15/12/2026.', 36),
 ('aplicar', 'Aplicar aos selecionados',
  'Grava o tipo escolhido em todos os marcados. Pede confirmação antes.',
  'Atualiza o tipo de jornada de cada vínculo e registra quem alterou, quando, o tipo anterior e o novo (auditoria).',
  'Aplicar o tipo 13 a 120 pessoas do setor de produção: "ALTEROU 120 funcionários".',
  'Aplicar sem conferir a sugestão do ponto de quem tem escala diferente do setor.', 37),
 ('sugestao', 'Sugerido pelo ponto',
  'Nada a preencher — é uma sugestão. O sistema lê as batidas dos últimos 60 dias (por CPF), vê em que dias a pessoa folga em cada semana e propõe o código que descreve esse padrão, com a explicação.',
  'Poupa o RH de analisar pessoa por pessoa. A sugestão nunca é gravada sozinha: o RH confere e confirma.',
  '"Sugerido 13 — folga aos domingos e aos sábados em 8 de 8 semanas".',
  'Aceitar sugestão de quem esteve de férias ou afastado no período — sem semanas suficientes o sistema não sugere e pede definição manual.', 38),
 ('aceitar_sugestoes', 'Aceitar sugestões',
  'Grava, de uma vez, o tipo sugerido pelo ponto para as pessoas marcadas que têm sugestão. Pede confirmação antes.',
  'Fecha a maior parte das pendências em poucos toques; quem não tem sugestão continua na lista para definir manualmente.',
  'Marcar "só quem falta", marcar todos e tocar em "Aceitar sugestões": grava 13 para 150 e 2 para 8.',
  'Aceitar sem olhar a explicação: confira pelo menos as sugestões diferentes da maioria do setor.', 39)
) AS v(suf, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO UPDATE SET
  grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  ordem = EXCLUDED.ordem, rota = EXCLUDED.rota, vertical = EXCLUDED.vertical, status = EXCLUDED.status;
