-- Folha · P0 do corte de 1.000 linhas (CEO 07/12, PR 1 de 2). Code: code-desenvolvedor-3.
--
-- Sintoma (empresa real, 03 a 11/2026 ≈ 1.760 linhas): a tela da Folha lia TODAS as linhas de folha_competencia
-- direto do navegador e o PostgREST devolve no máximo 1.000. O cartão 06/2026 mostrava 149–150 func / R$ 673–677 mil
-- (real: 184 func / R$ 800.795,47), 05, 04 e 03 sumiam e a prévia acusava "Mês faltando 09/2026" à toa.
--
-- Correção: toda agregação da folha vai para RPC SECURITY DEFINER com a guarda fn__pode_ver_folha (só RH e diretoria).
--   1. fn_folha_competencias_resumo(empresa)          → 1 linha por competência (lista, KPIs, meses no banco).
--   2. fn_folha_competencia_linhas(empresa, mês, ...) → as linhas de UM mês, paginadas (no máx. 1.000 por chamada).
--   3. fn_folha_verbas_resumo(empresa, mês)           → "Por verba" agregado no banco (folha_verba de um mês passa de 1.000).
--   4. fn_rh_folha_lembrete_pendente: só o TEXTO do aviso ("suba o Recibo de Pagamento e o Encargos (Excel) do Domínio").
--   5. erp_custo_pessoa_acesso_log aceita a fonte 'folha_competencia': abrir linhas individuais da folha fica registrado
--      (quem, quando, quantos), como já acontece na ficha de custo.
--
-- Sem permissão → ERRO (42501 sem_acesso_folha), nunca lista vazia silenciosa. Conexão interna (sem JWT) e service_role
-- passam, como em fn_rh_folha_encargos_real (a rota de upload usa a chave de serviço).
-- Aditiva: nenhuma tabela nova, nenhum dado de cliente alterado. Sem função por linha (a guarda roda uma vez).

-- 5) log de abertura: nova fonte permitida (mantém as duas que já existiam)
ALTER TABLE public.erp_custo_pessoa_acesso_log DROP CONSTRAINT IF EXISTS erp_custo_pessoa_acesso_log_fonte_check;
ALTER TABLE public.erp_custo_pessoa_acesso_log ADD CONSTRAINT erp_custo_pessoa_acesso_log_fonte_check
  CHECK (fonte = ANY (ARRAY['compliance_funcionarios.salario_base'::text, 'agency_timesheet.custo'::text, 'folha_competencia'::text]));

-- guarda única da folha (lança erro). Uma chamada por RPC, nunca por linha.
CREATE OR REPLACE FUNCTION public.fn__folha_exigir_acesso(p_company_id uuid)
  RETURNS void
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE v_interno boolean := coalesce(current_setting('request.jwt.claims', true), '') = '';
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'empresa_obrigatoria' USING ERRCODE = '22023';
  END IF;
  IF v_interno OR auth.role() = 'service_role' THEN RETURN; END IF;
  IF NOT public.fn__pode_ver_folha(p_company_id) THEN
    RAISE EXCEPTION 'sem_acesso_folha' USING ERRCODE = '42501',
      HINT = 'Salários e folha de pagamento são visíveis apenas ao RH e à diretoria.';
  END IF;
END
$function$;
REVOKE ALL ON FUNCTION public.fn__folha_exigir_acesso(uuid) FROM PUBLIC, anon, authenticated;

-- 1) resumo por competência
-- A #8047 (main) criou esta função com menos colunas e guarda que devolve lista VAZIA sem permissão. O tipo de
-- retorno muda (colunas novas), e CREATE OR REPLACE não troca o tipo: recria. Os nomes n_func/estimados da #8047 ficam
-- iguais, então a tela publicada continua lendo enquanto o deploy da Vercel não chega.
DROP FUNCTION IF EXISTS public.fn_folha_competencias_resumo(uuid);
CREATE FUNCTION public.fn_folha_competencias_resumo(p_company_id uuid)
  RETURNS TABLE(
    competencia date, n_func integer, total_geral numeric, remuneracao numeric, salario_base numeric,
    total_vencimentos numeric, liquido numeric, estimados integer, n_com_recibo integer, n_com_encargos integer,
    secoes text
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__folha_exigir_acesso(p_company_id);
  RETURN QUERY
  WITH base AS (
    SELECT fc.competencia, fc.total_geral, fc.remuneracao, fc.salario_base, fc.total_vencimentos, fc.liquido,
           fc.custo_estimado, fc.recibo_secoes, fc.secoes
      FROM folha_competencia fc
     WHERE fc.company_id = p_company_id
  ), sec AS (
    -- seções do Recibo (chaves de recibo_secoes) — só para o rótulo do cartão
    SELECT b.competencia, string_agg(DISTINCT k, ', ' ORDER BY k) AS s
      FROM base b CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(b.recibo_secoes) = 'object' THEN b.recibo_secoes ELSE '{}'::jsonb END) k
     GROUP BY b.competencia
  )
  SELECT b.competencia,
         count(*)::int,
         round(coalesce(sum(b.total_geral), 0), 2),
         round(coalesce(sum(b.remuneracao), 0), 2),
         round(coalesce(sum(b.salario_base), 0), 2),
         round(sum(b.total_vencimentos), 2),
         round(sum(b.liquido), 2),
         (count(*) FILTER (WHERE b.custo_estimado))::int,
         (count(*) FILTER (WHERE b.total_vencimentos IS NOT NULL OR b.recibo_secoes IS NOT NULL))::int,
         (count(*) FILTER (WHERE NOT coalesce(b.custo_estimado, false)
                             AND (coalesce(b.total_geral, 0) <> 0 OR coalesce(b.remuneracao, 0) <> 0)))::int,
         coalesce(max(b.secoes) FILTER (WHERE b.secoes LIKE '%13%'), max(b.secoes), max(s.s))
    FROM base b
    LEFT JOIN sec s ON s.competencia = b.competencia
   GROUP BY b.competencia
   ORDER BY b.competencia DESC;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_folha_competencias_resumo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_folha_competencias_resumo(uuid) TO authenticated, service_role;

-- 2) linhas de UM mês, paginadas (no máx. 1.000 por chamada; o cliente pede a próxima página pelo total)
CREATE OR REPLACE FUNCTION public.fn_folha_competencia_linhas(
  p_company_id uuid, p_competencia date, p_limite integer DEFAULT 500, p_offset integer DEFAULT 0)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE v_total int; v_lim int := least(greatest(coalesce(p_limite, 500), 1), 1000); v_off int := greatest(coalesce(p_offset, 0), 0);
  v_linhas jsonb;
BEGIN
  PERFORM public.fn__folha_exigir_acesso(p_company_id);
  IF p_competencia IS NULL THEN RAISE EXCEPTION 'competencia_obrigatoria' USING ERRCODE = '22023'; END IF;
  SELECT count(*) INTO v_total FROM folha_competencia WHERE company_id = p_company_id AND competencia = p_competencia;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.matricula), '[]'::jsonb) INTO v_linhas FROM (
    SELECT fc.matricula, fc.nome, fc.competencia, fc.cargo, fc.total_geral, fc.remuneracao, fc.salario_base,
           fc.total_vencimentos, fc.total_descontos, fc.liquido, fc.fgts_mes, fc.custo_estimado, fc.secoes
      FROM folha_competencia fc
     WHERE fc.company_id = p_company_id AND fc.competencia = p_competencia
     ORDER BY fc.matricula
     LIMIT v_lim OFFSET v_off) x;
  -- log de abertura (LGPD): uma linha por abertura (1ª página), como na ficha de custo
  IF auth.uid() IS NOT NULL AND v_off = 0 THEN
    INSERT INTO erp_custo_pessoa_acesso_log (company_id, user_id, fonte, origem, registros)
    VALUES (p_company_id, auth.uid(), 'folha_competencia', 'leitura', v_total);
  END IF;
  RETURN jsonb_build_object('competencia', p_competencia, 'total', v_total, 'limite', v_lim, 'offset', v_off, 'linhas', v_linhas);
END
$function$;
REVOKE ALL ON FUNCTION public.fn_folha_competencia_linhas(uuid, date, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_folha_competencia_linhas(uuid, date, integer, integer) TO authenticated, service_role;

-- 3) "Por verba" de um mês, agregado no banco
CREATE OR REPLACE FUNCTION public.fn_folha_verbas_resumo(p_company_id uuid, p_competencia date)
  RETURNS TABLE(codigo_verba text, descricao text, tipo text, valor numeric, pessoas integer)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__folha_exigir_acesso(p_company_id);
  RETURN QUERY
  SELECT v.codigo_verba, max(v.descricao), max(v.tipo), round(coalesce(sum(v.valor), 0), 2), count(DISTINCT v.matricula)::int
    FROM folha_verba v
   WHERE v.company_id = p_company_id AND v.competencia = p_competencia
   GROUP BY v.codigo_verba
   ORDER BY 4 DESC;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_folha_verbas_resumo(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_folha_verbas_resumo(uuid, date) TO authenticated, service_role;

-- 4) texto do lembrete mensal (só a frase muda; o resto é a função viva de 20261207151245)
CREATE OR REPLACE FUNCTION public.fn_rh_folha_lembrete_pendente(p_company_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_ultima       date;
  v_esperada     date := (date_trunc('month', current_date) - interval '1 month')::date;
  v_pendente     boolean;
  v_apos_dia_5   boolean := extract(day FROM current_date)::int >= 5;
  v_mes_pt       text;
  v_meses        text[] := ARRAY['janeiro','fevereiro','março','abril','maio','junho',
                                  'julho','agosto','setembro','outubro','novembro','dezembro'];
  v_mensagem     text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);

  SELECT max(competencia) INTO v_ultima
  FROM public.folha_competencia
  WHERE company_id = p_company_id;

  v_pendente := (v_ultima IS NULL OR v_ultima < v_esperada);
  v_mes_pt   := v_meses[extract(month FROM v_esperada)::int];

  IF v_pendente THEN
    v_mensagem := 'Folha de ' || v_mes_pt || ' ainda não foi enviada: suba o Recibo de Pagamento e o Encargos (Excel) do Domínio.';
  ELSE
    v_mensagem := NULL;
  END IF;

  RETURN jsonb_build_object(
    'pendente',             v_pendente,
    'apos_dia_5',           v_apos_dia_5,
    'exibir',               (v_pendente AND v_apos_dia_5),
    'competencia_esperada', v_esperada,
    'competencia_esperada_rotulo', v_mes_pt,
    'ultima_importada',     v_ultima,
    'mensagem',             v_mensagem
  );
END
$function$;
REVOKE ALL ON FUNCTION public.fn_rh_folha_lembrete_pendente(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_rh_folha_lembrete_pendente(uuid) TO authenticated;

-- 6) Volume de teste FICTÍCIO na DEMO de Indústria (company 005, is_demo): 110 pessoas × 12 competências
--    (12/2025 a 11/2026) = 1.320 linhas de folha_competencia (passa do corte de 1.000) + verbas do Recibo com os
--    códigos de horas, INSS e IRRF (base dos testes da "Folha por pessoa"). Nomes "Pessoa Fictícia NNN", CPF gerado.
--    p_acao 'limpar' devolve a DEMO ao seed padrão (fn_demo_seed_industria_folha). Só service_role (e2e/reset).
--    Casos de borda de propósito: 8110 com salário oculto (recibo sem valor), 8109 só com Encargos (sem recibo),
--    a cada 10ª pessoa sem HORAS NORMAIS (usa a jornada do cadastro) e 11/2026 com custo ESTIMADO (sem Encargos).
-- ci-sem-guarda: fn_demo_folha_volume_teste — seed DEMO controlado, company fixa, só service_role
CREATE OR REPLACE FUNCTION public.fn_demo_folha_volume_teste(p_company_id uuid, p_acao text DEFAULT 'semear')
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  c constant uuid := 'b0700000-0000-4000-a000-000000000005';
BEGIN
  IF p_company_id IS DISTINCT FROM c THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so_empresa_demo_industria');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = c AND is_demo IS TRUE) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_e_demo');
  END IF;

  -- volta ao seed padrão da DEMO (apaga e recria só a folha/pessoas desta DEMO) e tira a jornada fictícia deste teste
  PERFORM public.fn_demo_seed_industria_folha(c);
  DELETE FROM ind_ponto_jornada WHERE company_id = c AND fonte = 'demo_volume_folha';
  IF p_acao = 'limpar' THEN
    RETURN jsonb_build_object('ok', true, 'acao', 'limpar',
      'folha_linhas', (SELECT count(*) FROM folha_competencia WHERE company_id = c));
  END IF;

  INSERT INTO ind_pessoa (company_id, matricula, cpf, nome, vinculo, setor, setor_origem, ativo, origem)
  SELECT c, 8000 + p, fn_demo_cpf_valido(558000000 + p), 'Pessoa Fictícia ' || lpad(p::text, 3, '0'), 'clt',
         (ARRAY['Abate', 'Desossa', 'Expedição', 'Manutenção', 'Qualidade'])[1 + p % 5], 'manual', true, 'manual'
    FROM generate_series(1, 110) p;

  -- jornada do cadastro (220 h/mês) para quem vem SEM "HORAS NORMAIS" no recibo (a cada 10ª pessoa)
  INSERT INTO ind_ponto_jornada (company_id, cpf, registration_number, escala_nome, tipo_escala, horas_mes, vigencia_inicio, fonte)
  SELECT c, fn_demo_cpf_valido(558000000 + p), (8000 + p)::text, 'Escala fictícia 220 h', 'mensal', 220, date '2025-01-01', 'demo_volume_folha'
    FROM generate_series(10, 110, 10) p;

  CREATE TEMP TABLE _vol ON COMMIT DROP AS
  WITH g AS (
    SELECT p, (date '2025-12-01' + make_interval(months => m))::date AS comp, m,
           round(1800 + p * 23.5 + m * 4, 2) AS sal
      FROM generate_series(1, 110) p, generate_series(0, 11) m
  ), h AS (
    SELECT g.*, round(g.sal / 220, 4) AS vh,
           CASE WHEN p % 10 = 0 THEN 0 ELSE 188 END AS h_norm,
           CASE WHEN p % 3 = 0 THEN 20 ELSE 0 END AS h_not,
           (p % 7)::numeric AS h_ext,
           CASE WHEN p % 5 = 0 THEN 1 ELSE 0 END AS h_int,
           CASE WHEN p % 9 = 0 THEN 4 ELSE 0 END AS h_falta,
           CASE WHEN p % 9 = 0 THEN 7.33 ELSE 0 END AS h_dsr,
           CASE WHEN p % 4 = 0 THEN 303.60 ELSE 0 END AS insal
      FROM g
  ), v AS (
    SELECT h.*,
           round(CASE WHEN h_norm > 0 THEN h_norm * vh ELSE sal END, 2) AS v_norm,
           round(h_not * vh, 2) AS v_not, round(h_not * vh * 0.2, 2) AS v_adn,
           round(h_ext * vh * 1.5, 2) AS v_ext, round(h_int * vh * 1.5, 2) AS v_int,
           round(h_falta * vh, 2) AS v_falta, round(h_dsr * vh, 2) AS v_dsr
      FROM h
  )
  SELECT v.*, (v_norm + v_not + v_adn + v_ext + v_int + insal) AS venc FROM v;

  INSERT INTO folha_competencia (company_id, matricula, competencia, nome, cargo, cbo, salario_base,
    total_vencimentos, total_descontos, liquido, fgts_mes, remuneracao, total_geral, custo_estimado, recibo_secoes, secoes, origem)
  SELECT c, 8000 + x.p, x.comp, 'Pessoa Fictícia ' || lpad(x.p::text, 3, '0'),
         (ARRAY['Operador de produção', 'Auxiliar de desossa', 'Conferente', 'Mecânico', 'Analista de qualidade'])[1 + x.p % 5], '000000',
         CASE WHEN x.p = 110 THEN NULL ELSE x.sal END,
         CASE WHEN x.p IN (109, 110) THEN NULL ELSE x.venc END,
         CASE WHEN x.p IN (109, 110) THEN NULL ELSE x.desc_tot END,
         CASE WHEN x.p IN (109, 110) THEN NULL ELSE x.venc - x.desc_tot END,
         CASE WHEN x.p IN (109, 110) THEN NULL ELSE round(x.venc * 0.08, 2) END,
         x.venc,
         CASE WHEN x.m = 11 THEN round(x.venc * 1.38, 2) ELSE round(x.venc * 1.58, 2) END,
         (x.m = 11 AND x.p <> 109),
         CASE WHEN x.p = 109 THEN NULL ELSE jsonb_build_object('Folha Mensal', jsonb_build_object('total_vencimentos', CASE WHEN x.p = 110 THEN NULL ELSE x.venc END)) END,
         'Folha Mensal', 'pdf_leitor'
    FROM (SELECT _vol.*, (v_falta + v_dsr + round(venc * 0.09, 2) + CASE WHEN venc > 4000 THEN round((venc - 4000) * 0.15, 2) ELSE 0 END) AS desc_tot FROM _vol) x;

  INSERT INTO folha_verba (company_id, competencia, matricula, folha_competencia_id, codigo_verba, descricao, tipo, valor, referencia_horas, secao, origem)
  SELECT c, x.comp, 8000 + x.p, fc.id, it.cod, it.descr, it.tipo, it.valor, it.horas, 'Folha Mensal', 'pdf_leitor'
    FROM _vol x
    JOIN folha_competencia fc ON fc.company_id = c AND fc.matricula = 8000 + x.p AND fc.competencia = x.comp
    CROSS JOIN LATERAL (VALUES
      ('1',    'HORAS NORMAIS',                         'provento', x.v_norm,  x.h_norm::numeric),
      ('2',    'HORAS NOTURNAS',                        'provento', x.v_not,   x.h_not::numeric),
      ('26',   'ADICIONAL NOTURNO',                     'provento', x.v_adn,   x.h_not::numeric),
      ('150',  'HORAS EXTRAS 50% DIURNAS',              'provento', x.v_ext,   x.h_ext),
      ('1774', 'HORAS INTERVALO INTRA JORNADA DIURNAS', 'provento', x.v_int,   x.h_int::numeric),
      ('16',   'INSALUBRIDADE 20% SALÁRIO MÍNIMO',      'provento', x.insal,   NULL::numeric),
      ('8069', 'HORAS FALTAS PARCIAL',                  'desconto', x.v_falta, x.h_falta::numeric),
      ('42',   'HORAS FALTAS DSR',                      'desconto', x.v_dsr,   x.h_dsr),
      ('998',  'I.N.S.S.',                              'desconto', round(x.venc * 0.09, 2), NULL::numeric),
      ('999',  'IMPOSTO DE RENDA',                      'desconto', CASE WHEN x.venc > 4000 THEN round((x.venc - 4000) * 0.15, 2) ELSE 0 END, NULL::numeric)
    ) AS it(cod, descr, tipo, valor, horas)
   WHERE x.p <> 109 AND it.valor > 0
     AND NOT (it.cod = '1' AND x.h_norm = 0);

  RETURN jsonb_build_object('ok', true, 'acao', 'semear',
    'folha_linhas', (SELECT count(*) FROM folha_competencia WHERE company_id = c),
    'competencias', (SELECT count(DISTINCT competencia) FROM folha_competencia WHERE company_id = c),
    'verbas', (SELECT count(*) FROM folha_verba WHERE company_id = c));
END
$function$;
REVOKE ALL ON FUNCTION public.fn_demo_folha_volume_teste(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_demo_folha_volume_teste(uuid, text) TO service_role;
