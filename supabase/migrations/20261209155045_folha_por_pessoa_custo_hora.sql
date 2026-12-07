-- Folha por pessoa + custo/hora (CEO 07/12, PR 2 de 2 — depende do PR 1: fn__folha_exigir_acesso e a fonte
-- 'folha_competencia' do log de abertura). Code: code-desenvolvedor-3.
--
-- 1. folha_verba_classe: de-para dos códigos de verba do Domínio → classe (horas normais/noturnas/extras/intervalo/
--    faltas, INSS, IRRF…). Linha global (company_id NULL) + ajuste por empresa (company_id preenchido, vence a global).
--    Os códigos NÃO ficam no código-fonte; sem linha na tabela, cai no fallback por descrição (ILIKE 'INSS%',
--    'I.N.S.S.%', 'IMPOSTO DE RENDA%', 'HORAS%').
-- 2. fn__folha_pessoas_calc: o cálculo por pessoa × competência num SELECT só (sem função por linha), usado pelas duas
--    RPCs abaixo para a tabela e o histórico nunca divergirem.
-- 3. fn_folha_por_pessoa(empresa, competência, setor): 1 linha por pessoa + totais do mês + custo/hora médio PONDERADO.
-- 4. fn_folha_pessoa_detalhe(empresa, matrícula, competência): verbas do mês, bloco do Encargos e série de 12 meses.
--
-- Guarda: fn__folha_exigir_acesso (fn__pode_ver_folha: só RH e diretoria; sem permissão = erro 42501).
-- Log de abertura mantido: cada abertura grava em erp_custo_pessoa_acesso_log (quem, quando, quantos registros).
-- Fórmulas (CEO 07/12):
--   horas_pagas      = normais + noturnas + extras + intervalo − faltas − afastadas (sem o DSR das faltas), piso 0
--                      sem HORAS NORMAIS no recibo → usa a jornada do cadastro (ponto ou ficha) e marca "horas do cadastro"
--   inss_empregado   = classe inss (998 + 821; 843 = INSS do pró-labore); irrf = classe irrf (999)
--   outros_descontos = total_descontos − INSS − IRRF
--   encargos_empresa = total_geral − remuneracao, só quando há Encargos (custo não estimado)
--   custo_total      = total_geral;  custo_hora = custo_total / NULLIF(horas_pagas, 0)
--   custo/hora médio = Σ custo / Σ horas das pessoas com horas pagas (ponderado, não média de médias)

CREATE TABLE IF NOT EXISTS public.folha_verba_classe (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  codigo_verba  text NOT NULL,
  classe        text NOT NULL CHECK (classe IN (
                  'horas_normais', 'horas_noturnas', 'horas_extras', 'horas_intervalo', 'horas_faltas',
                  'horas_faltas_dsr', 'horas_afastadas', 'inss', 'irrf', 'insalubridade', 'adicional_noturno',
                  'quinquenio', 'reflexo_dsr', 'ignorar')),
  descricao_ref text,
  criado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS folha_verba_classe_uk ON public.folha_verba_classe (company_id, codigo_verba) NULLS NOT DISTINCT;
ALTER TABLE public.folha_verba_classe ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS folha_verba_classe_ler ON public.folha_verba_classe;
CREATE POLICY folha_verba_classe_ler ON public.folha_verba_classe FOR SELECT TO authenticated
  USING (company_id IS NULL OR company_id IN (SELECT public.get_user_company_ids()));
REVOKE ALL ON public.folha_verba_classe FROM anon, PUBLIC;
REVOKE ALL ON public.folha_verba_classe FROM authenticated;
GRANT SELECT ON public.folha_verba_classe TO authenticated;

INSERT INTO public.folha_verba_classe (company_id, codigo_verba, classe, descricao_ref) VALUES
  (NULL, '1',    'horas_normais',     'HORAS NORMAIS'),
  (NULL, '2',    'horas_noturnas',    'HORAS NOTURNAS'),
  (NULL, '150',  'horas_extras',      'HORAS EXTRAS 50% DIURNAS'),
  (NULL, '200',  'horas_extras',      'HORAS EXTRAS 100% DIURNA'),
  (NULL, '2350', 'horas_extras',      'HORAS INTER JORNADA 50%'),
  (NULL, '1774', 'horas_intervalo',   'HORAS INTERVALO INTRA JORNADA'),
  (NULL, '8069', 'horas_faltas',      'HORAS FALTAS PARCIAL'),
  (NULL, '40',   'horas_faltas',      'HORAS FALTAS'),
  (NULL, '42',   'horas_faltas_dsr',  'HORAS FALTAS DSR'),
  (NULL, '988',  'horas_afastadas',   'DESCONTO HORAS AFASTADAS'),
  (NULL, '998',  'inss',              'I.N.S.S.'),
  (NULL, '821',  'inss',              'INSS DIFERENCA FERIAS'),
  (NULL, '843',  'inss',              'INSS EMPREGADOR. (pró-labore)'),
  (NULL, '999',  'irrf',              'IMPOSTO DE RENDA'),
  (NULL, '16',   'insalubridade',     'INSALUBRIDADE 20%'),
  (NULL, '17',   'insalubridade',     'INSALUBRIDADE 40%'),
  (NULL, '26',   'adicional_noturno', 'ADICIONAL NOTURNO'),
  (NULL, '1661', 'quinquenio',        'QUINQUENIO'),
  (NULL, '250',  'reflexo_dsr',       'REFLEXO EXTRAS DSR'),
  (NULL, '1769', 'reflexo_dsr',       'REFLEXO ADICIONAL NOTURNO DSR')
ON CONFLICT (company_id, codigo_verba) DO UPDATE SET classe = EXCLUDED.classe, descricao_ref = EXCLUDED.descricao_ref;

-- 2) cálculo por pessoa × competência (interno: só as RPCs com guarda o chamam)
CREATE OR REPLACE FUNCTION public.fn__folha_pessoas_calc(p_company_id uuid, p_competencias date[], p_matricula integer DEFAULT NULL)
  RETURNS TABLE(
    competencia date, matricula integer, nome text, funcao text, setor text, funcionario_id uuid,
    ficha_conferida boolean, horas_normais numeric, horas_noturnas numeric, horas_extras numeric, horas_intervalo numeric,
    horas_faltas numeric, horas_faltas_dsr numeric, horas_afastadas numeric, jornada_cadastro numeric, horas_pagas numeric,
    salario_base numeric, total_proventos numeric, inss_empregado numeric, irrf numeric, outros_descontos numeric,
    total_descontos numeric, liquido numeric, fgts numeric, remuneracao numeric, total_geral numeric,
    encargos_empresa numeric, custo_total numeric, custo_hora numeric,
    estimado boolean, mascarado boolean, so_recibo boolean, so_encargos boolean, sem_horas boolean, horas_cadastro boolean
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
  WITH fc AS (
    SELECT f.* FROM folha_competencia f
     WHERE f.company_id = p_company_id AND f.competencia = ANY (p_competencias)
       AND (p_matricula IS NULL OR f.matricula = p_matricula)
  ), mapa AS (
    SELECT DISTINCT ON (m.codigo_verba) m.codigo_verba, m.classe
      FROM folha_verba_classe m
     WHERE m.company_id = p_company_id OR m.company_id IS NULL
     ORDER BY m.codigo_verba, m.company_id NULLS LAST
  ), vb AS (
    SELECT v.competencia, v.matricula, v.tipo, v.valor, v.referencia_horas,
           COALESCE(mp.classe, CASE
             WHEN v.tipo = 'desconto' AND (v.descricao ILIKE 'INSS%' OR v.descricao ILIKE 'I.N.S.S.%') THEN 'inss'
             WHEN v.tipo = 'desconto' AND v.descricao ILIKE 'IMPOSTO DE RENDA%' THEN 'irrf'
             WHEN v.descricao ILIKE 'HORAS NORMAIS%' THEN 'horas_normais'
             WHEN v.descricao ILIKE 'HORAS NOTURNAS%' THEN 'horas_noturnas'
             WHEN v.descricao ILIKE 'HORAS EXTRAS%' THEN 'horas_extras'
             WHEN v.descricao ILIKE 'HORAS INTERVALO%' THEN 'horas_intervalo'
             WHEN v.descricao ILIKE 'HORAS FALTAS%DSR%' THEN 'horas_faltas_dsr'
             WHEN v.descricao ILIKE 'HORAS FALTAS%' THEN 'horas_faltas'
             ELSE NULL END) AS classe
      FROM folha_verba v
      LEFT JOIN mapa mp ON mp.codigo_verba = v.codigo_verba
     WHERE v.company_id = p_company_id AND v.competencia = ANY (p_competencias)
       AND (p_matricula IS NULL OR v.matricula = p_matricula)
       AND v.tipo IN ('provento', 'desconto')
  ), ag AS (
    SELECT vb.competencia, vb.matricula,
           sum(vb.referencia_horas) FILTER (WHERE vb.classe = 'horas_normais')    AS h_norm,
           sum(vb.referencia_horas) FILTER (WHERE vb.classe = 'horas_noturnas')   AS h_not,
           sum(vb.referencia_horas) FILTER (WHERE vb.classe = 'horas_extras')     AS h_ext,
           sum(vb.referencia_horas) FILTER (WHERE vb.classe = 'horas_intervalo')  AS h_int,
           sum(vb.referencia_horas) FILTER (WHERE vb.classe = 'horas_faltas')     AS h_falta,
           sum(vb.referencia_horas) FILTER (WHERE vb.classe = 'horas_faltas_dsr') AS h_dsr,
           sum(vb.referencia_horas) FILTER (WHERE vb.classe = 'horas_afastadas')  AS h_afast,
           sum(vb.valor) FILTER (WHERE vb.classe = 'inss' AND vb.tipo = 'desconto') AS inss,
           sum(vb.valor) FILTER (WHERE vb.classe = 'irrf' AND vb.tipo = 'desconto') AS irrf
      FROM vb GROUP BY vb.competencia, vb.matricula
  ), ip AS (
    SELECT DISTINCT ON (p.matricula) p.matricula, p.setor, p.vinculo, regexp_replace(COALESCE(p.cpf, ''), '\D', '', 'g') AS cpf_n
      FROM ind_pessoa p WHERE p.company_id = p_company_id AND p.matricula IS NOT NULL
     ORDER BY p.matricula, p.ativo DESC NULLS LAST, p.atualizado_em DESC NULLS LAST
  ), cf AS (
    SELECT DISTINCT ON (ltrim(regexp_replace(c.matricula, '\D', '', 'g'), '0'))
           ltrim(regexp_replace(c.matricula, '\D', '', 'g'), '0') AS mat_n, c.id, c.funcao, c.cargo, c.setor,
           regexp_replace(COALESCE(c.cpf, ''), '\D', '', 'g') AS cpf_n
      FROM compliance_funcionarios c
     WHERE c.company_id = p_company_id AND c.matricula ~ '\d'
     ORDER BY ltrim(regexp_replace(c.matricula, '\D', '', 'g'), '0'), c.ativo DESC NULLS LAST, c.updated_at DESC NULLS LAST
  ), ficha AS (
    SELECT DISTINCT ON (mc.funcionario_id) mc.funcionario_id, mc.conferido, mc.horas_produtivas_mes, fm.nome AS funcao_nome
      FROM erp_mao_obra_custo mc
      LEFT JOIN erp_funcao_mao_obra fm ON fm.id = mc.funcao_id
     WHERE mc.company_id = p_company_id AND mc.funcionario_id IS NOT NULL AND mc.vigencia_fim IS NULL AND COALESCE(mc.ativo, true)
     ORDER BY mc.funcionario_id, mc.vigencia_inicio DESC NULLS LAST
  ), jor AS (
    SELECT DISTINCT ON (k) k, j.horas_mes FROM (
      SELECT 'c' || regexp_replace(COALESCE(j.cpf, ''), '\D', '', 'g') AS k, j.* FROM ind_ponto_jornada j
       WHERE j.company_id = p_company_id AND j.cpf IS NOT NULL AND j.horas_mes > 0
      UNION ALL
      SELECT 'm' || ltrim(regexp_replace(j.registration_number, '\D', '', 'g'), '0'), j.* FROM ind_ponto_jornada j
       WHERE j.company_id = p_company_id AND j.registration_number ~ '\d' AND j.horas_mes > 0
    ) j
     ORDER BY k, (j.vigencia_fim IS NULL OR j.vigencia_fim >= current_date) DESC,
              COALESCE(j.vigencia_inicio, DATE '0001-01-01') DESC, j.atualizado_em DESC
  ), base AS (
    SELECT f.competencia, f.matricula, f.nome, f.cargo,
           CASE WHEN lower(COALESCE(ip.vinculo, '')) = 'prolabore' THEN 'PRÓ-LABORE (sócios)'
                ELSE COALESCE(NULLIF(btrim(ip.setor), ''), NULLIF(btrim(cf.setor), ''), 'SEM SETOR') END AS setor,
           cf.id AS funcionario_id, fi.conferido, fi.funcao_nome, cf.funcao AS cf_funcao, cf.cargo AS cf_cargo,
           COALESCE(jc.horas_mes, jm.horas_mes, fi.horas_produtivas_mes) AS jornada,
           COALESCE(ag.h_norm, 0) AS h_norm, COALESCE(ag.h_not, 0) AS h_not, COALESCE(ag.h_ext, 0) AS h_ext,
           COALESCE(ag.h_int, 0) AS h_int, COALESCE(ag.h_falta, 0) AS h_falta, COALESCE(ag.h_dsr, 0) AS h_dsr,
           COALESCE(ag.h_afast, 0) AS h_afast, COALESCE(ag.inss, 0) AS inss, COALESCE(ag.irrf, 0) AS irrf,
           f.salario_base, f.total_vencimentos, f.total_descontos, f.liquido, f.fgts_mes, f.remuneracao, f.total_geral,
           COALESCE(f.custo_estimado, false) AS estimado,
           (f.recibo_secoes IS NOT NULL OR f.total_vencimentos IS NOT NULL) AS tem_recibo,
           (NOT COALESCE(f.custo_estimado, false) AND (COALESCE(f.total_geral, 0) <> 0 OR COALESCE(f.remuneracao, 0) <> 0)) AS tem_encargos
      FROM fc f
      LEFT JOIN ag ON ag.competencia = f.competencia AND ag.matricula = f.matricula
      LEFT JOIN ip ON ip.matricula = f.matricula
      LEFT JOIN cf ON cf.mat_n = f.matricula::text
      LEFT JOIN ficha fi ON fi.funcionario_id = cf.id
      LEFT JOIN jor jc ON jc.k = 'c' || COALESCE(NULLIF(ip.cpf_n, ''), NULLIF(cf.cpf_n, ''), '-')
      LEFT JOIN jor jm ON jm.k = 'm' || f.matricula::text
  ), calc AS (
    SELECT b.*,
           (b.h_norm = 0 AND COALESCE(b.jornada, 0) > 0) AS usa_cadastro,
           (CASE WHEN b.h_norm > 0 THEN b.h_norm ELSE COALESCE(b.jornada, 0) END
             + b.h_not + b.h_ext + b.h_int - b.h_falta - b.h_afast) AS horas
      FROM base b
  )
  SELECT c.competencia, c.matricula, c.nome,
         COALESCE(NULLIF(btrim(c.funcao_nome), ''), NULLIF(btrim(c.cf_funcao), ''), NULLIF(btrim(c.cf_cargo), ''), NULLIF(btrim(c.cargo), '')) AS funcao,
         c.setor, c.funcionario_id, c.conferido,
         round(c.h_norm, 2), round(c.h_not, 2), round(c.h_ext, 2), round(c.h_int, 2), round(c.h_falta, 2),
         round(c.h_dsr, 2), round(c.h_afast, 2), c.jornada,
         round(greatest(c.horas, 0), 2) AS horas_pagas,
         c.salario_base, c.total_vencimentos, round(c.inss, 2), round(c.irrf, 2),
         CASE WHEN c.total_descontos IS NULL THEN NULL ELSE round(c.total_descontos - c.inss - c.irrf, 2) END,
         c.total_descontos, c.liquido, c.fgts_mes, c.remuneracao, c.total_geral,
         CASE WHEN c.tem_encargos THEN round(COALESCE(c.total_geral, 0) - COALESCE(c.remuneracao, 0), 2) END,
         c.total_geral,
         round(c.total_geral / NULLIF(greatest(c.horas, 0), 0), 2),
         c.estimado,
         (c.tem_recibo AND c.total_vencimentos IS NULL),
         (c.tem_recibo AND NOT c.tem_encargos),
         (NOT c.tem_recibo AND c.tem_encargos),
         (greatest(c.horas, 0) = 0),
         c.usa_cadastro
    FROM calc c
$function$;
REVOKE ALL ON FUNCTION public.fn__folha_pessoas_calc(uuid, date[], integer) FROM PUBLIC, anon, authenticated;

-- 3) folha por pessoa do mês
CREATE OR REPLACE FUNCTION public.fn_folha_por_pessoa(p_company_id uuid, p_competencia date DEFAULT NULL, p_setor text DEFAULT NULL)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE v_comp date; v_comps jsonb; v_pessoas jsonb; v_totais jsonb; v_setores jsonb; v_n int;
BEGIN
  PERFORM public.fn__folha_exigir_acesso(p_company_id);
  SELECT COALESCE(jsonb_agg(d ORDER BY d DESC), '[]'::jsonb) INTO v_comps
    FROM (SELECT DISTINCT f.competencia AS d FROM folha_competencia f WHERE f.company_id = p_company_id) x;
  v_comp := COALESCE(p_competencia, (SELECT max(f.competencia) FROM folha_competencia f WHERE f.company_id = p_company_id));
  IF v_comp IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'competencia', NULL, 'competencias', v_comps, 'setores', '[]'::jsonb,
      'pessoas', '[]'::jsonb, 'totais', jsonb_build_object('pessoas', 0));
  END IF;

  -- um só cálculo do mês (CTE materializada): setores, linhas e totais saem do mesmo conjunto
  WITH pp AS MATERIALIZED (
    SELECT * FROM public.fn__folha_pessoas_calc(p_company_id, ARRAY[v_comp])
  ), f AS (
    SELECT * FROM pp WHERE p_setor IS NULL OR pp.setor = p_setor
  )
  SELECT
    (SELECT COALESCE(jsonb_agg(DISTINCT s.setor ORDER BY s.setor), '[]'::jsonb) FROM pp s),
    (SELECT COALESCE(jsonb_agg(to_jsonb(p) - 'competencia' ORDER BY p.nome), '[]'::jsonb) FROM f p),
    (SELECT count(*) FROM f),
    (SELECT jsonb_build_object(
      'pessoas', count(*),
      'custo_total', round(COALESCE(sum(t.custo_total), 0), 2),
      'horas_pagas', round(COALESCE(sum(t.horas_pagas), 0), 2),
      'custo_hora_medio', round(sum(t.custo_total) FILTER (WHERE t.horas_pagas > 0) / NULLIF(sum(t.horas_pagas) FILTER (WHERE t.horas_pagas > 0), 0), 2),
      'salario_base', round(COALESCE(sum(t.salario_base), 0), 2),
      'total_proventos', round(COALESCE(sum(t.total_proventos), 0), 2),
      'inss_empregado', round(COALESCE(sum(t.inss_empregado), 0), 2),
      'irrf', round(COALESCE(sum(t.irrf), 0), 2),
      'outros_descontos', round(COALESCE(sum(t.outros_descontos), 0), 2),
      'liquido', round(COALESCE(sum(t.liquido), 0), 2),
      'fgts', round(COALESCE(sum(t.fgts), 0), 2),
      'encargos_empresa', round(COALESCE(sum(t.encargos_empresa), 0), 2),
      'n_estimados', count(*) FILTER (WHERE t.estimado),
      'n_mascarados', count(*) FILTER (WHERE t.mascarado),
      'n_sem_horas', count(*) FILTER (WHERE t.sem_horas)) FROM f t)
    INTO v_setores, v_pessoas, v_n, v_totais;

  IF auth.uid() IS NOT NULL THEN
    INSERT INTO erp_custo_pessoa_acesso_log (company_id, user_id, fonte, origem, registros)
    VALUES (p_company_id, auth.uid(), 'folha_competencia', 'leitura', v_n);
  END IF;

  RETURN jsonb_build_object('ok', true, 'competencia', v_comp, 'setor', p_setor, 'competencias', v_comps,
    'setores', v_setores, 'pessoas', v_pessoas, 'totais', v_totais);
END
$function$;
REVOKE ALL ON FUNCTION public.fn_folha_por_pessoa(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_folha_por_pessoa(uuid, date, text) TO authenticated, service_role;

-- 4) detalhe de uma pessoa
CREATE OR REPLACE FUNCTION public.fn_folha_pessoa_detalhe(p_company_id uuid, p_matricula integer, p_competencia date)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE v_verbas jsonb; v_pessoa jsonb; v_serie jsonb; v_meses date[];
BEGIN
  PERFORM public.fn__folha_exigir_acesso(p_company_id);
  IF p_matricula IS NULL OR p_competencia IS NULL THEN
    RAISE EXCEPTION 'matricula_e_competencia_obrigatorias' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'codigo', v.codigo_verba, 'descricao', v.descricao, 'referencia', v.referencia,
           'referencia_horas', v.referencia_horas, 'valor', v.valor, 'tipo', v.tipo, 'secao', v.secao,
           'classe', COALESCE(mp.classe, '')) ORDER BY v.tipo DESC, v.valor DESC), '[]'::jsonb)
    INTO v_verbas
    FROM folha_verba v
    LEFT JOIN LATERAL (
      SELECT m.classe FROM folha_verba_classe m
       WHERE m.codigo_verba = v.codigo_verba AND (m.company_id = p_company_id OR m.company_id IS NULL)
       ORDER BY m.company_id NULLS LAST LIMIT 1) mp ON true
   WHERE v.company_id = p_company_id AND v.matricula = p_matricula AND v.competencia = p_competencia
     AND v.tipo IN ('provento', 'desconto');

  -- últimos 12 meses com folha desta pessoa, até a competência pedida
  SELECT array_agg(d ORDER BY d) INTO v_meses FROM (
    SELECT f.competencia AS d FROM folha_competencia f
     WHERE f.company_id = p_company_id AND f.matricula = p_matricula AND f.competencia <= p_competencia
       AND f.competencia > (p_competencia - interval '12 months')
  ) x;

  SELECT to_jsonb(c) - 'competencia' INTO v_pessoa
    FROM public.fn__folha_pessoas_calc(p_company_id, ARRAY[p_competencia], p_matricula) c LIMIT 1;
  IF v_pessoa IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'pessoa_sem_folha_no_mes');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('competencia', c.competencia, 'custo_total', c.custo_total,
           'horas_pagas', c.horas_pagas, 'custo_hora', c.custo_hora, 'estimado', c.estimado) ORDER BY c.competencia), '[]'::jsonb)
    INTO v_serie
    FROM public.fn__folha_pessoas_calc(p_company_id, COALESCE(v_meses, ARRAY[p_competencia]), p_matricula) c;

  IF auth.uid() IS NOT NULL THEN
    INSERT INTO erp_custo_pessoa_acesso_log (company_id, user_id, fonte, origem, registros)
    VALUES (p_company_id, auth.uid(), 'folha_competencia', 'leitura', 1);
  END IF;

  RETURN jsonb_build_object('ok', true, 'competencia', p_competencia, 'pessoa', v_pessoa, 'verbas', v_verbas,
    'encargos', jsonb_build_object(
      'remuneracao', v_pessoa->'remuneracao', 'total_geral', v_pessoa->'total_geral',
      'diferenca', v_pessoa->'encargos_empresa', 'estimado', v_pessoa->'estimado'),
    'serie', v_serie);
END
$function$;
REVOKE ALL ON FUNCTION public.fn_folha_pessoa_detalhe(uuid, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_folha_pessoa_detalhe(uuid, integer, date) TO authenticated, service_role;

-- 5) "?" (RD-95) da aba: filtros, indicadores, colunas, painel e ação
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('industrial.rh.pessoas.aba.folha', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Aba Folha por pessoa',
   'Nada a preencher: clique na aba para abrir.',
   'Mostra a folha do mês pessoa a pessoa: horas pagas, salário, descontos, custo da empresa e custo/hora.',
   'Abrir a aba, escolher 11/2026 e ordenar por custo/hora.',
   'Procurar o custo/hora no Cadastro: ele nasce aqui, a partir da folha importada.',
   'industrial', 100, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.tela', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Folha por pessoa',
   'Escolha a competência e, se quiser, o setor ou o nome.',
   'Junta o Recibo de Pagamento e o Encargos do mês para mostrar quanto cada pessoa custa à empresa e quanto custa cada hora paga.',
   'Competência 10/2026, setor Desossa: 32 pessoas, custo/hora médio R$ 41,20.',
   'Comparar meses sem olhar o selo "estimado": sem o Encargos do mês, o custo é estimado.',
   'industrial', 101, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.exportar', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Exportar Excel',
   'Clique depois de filtrar: exporta exatamente o que está na tabela.',
   'Gera uma planilha com as colunas da tela, os selos e a linha de total, para conferir ou mandar ao contador.',
   'folha-por-pessoa-2026-10.xlsx com 48 linhas e o total.',
   'Esperar todos os meses no arquivo: sai só a competência filtrada.',
   'industrial', 102, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.filtro.competencia', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Competência',
   'Escolha o mês da folha. Abre sempre no mais recente com dados.',
   'Define de qual mês vêm as horas, os valores e o custo/hora.',
   '11/2026',
   'Mês sem Recibo ou sem Encargos aparece incompleto; importe os dois na tela da Folha.',
   'industrial', 103, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.filtro.setor', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Setor',
   'Escolha um setor ou deixe "Todos os setores".',
   'Filtra a tabela e recalcula os indicadores só para o setor.',
   'Abate',
   'Pessoa sem setor no cadastro aparece em "SEM SETOR"; corrija o setor no cadastro.',
   'industrial', 104, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.filtro.busca', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Buscar',
   'Digite parte do nome ou a matrícula.',
   'Acha a pessoa na tabela; o total do rodapé passa a somar só o que aparece.',
   '1191 ou "Maria"',
   'Digitar zeros à esquerda: a matrícula é comparada como número.',
   'industrial', 105, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.kpi.pessoas', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Pessoas',
   'Indicador calculado: você não preenche.',
   'Quantas pessoas têm folha no mês e no filtro.',
   '48 pessoas',
   'Contar demitidos do mês: quem recebeu rescisão no mês também está na folha.',
   'industrial', 106, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.kpi.custo_total', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Custo total',
   'Indicador calculado: você não preenche.',
   'Soma do custo da empresa (total geral do Encargos) de todas as pessoas do filtro. Sem o Encargos do mês, o custo é estimado a partir do Recibo.',
   'R$ 214.300,00',
   'Ler como salário líquido: inclui encargos, FGTS e INSS da empresa.',
   'industrial', 107, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.kpi.custo_hora', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Custo/hora médio',
   'Indicador calculado: você não preenche.',
   'Custo total dividido pelas horas pagas de quem tem horas no mês (média ponderada, não média das médias).',
   'R$ 38,40 por hora',
   'Comparar com o salário-hora: o custo/hora inclui encargos e adicionais.',
   'industrial', 108, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.kpi.horas_pagas', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Horas pagas',
   'Indicador calculado: você não preenche.',
   'Soma das horas normais, noturnas, extras e de intervalo, menos as faltas e as horas afastadas (o DSR das faltas não entra).',
   '30.120 h',
   'Esperar o total da escala: faltas e afastamentos descontam horas.',
   'industrial', 109, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.matricula', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Matrícula',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'O número da pessoa na folha.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 110, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.nome', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Nome',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'O nome como veio na folha; os selos ao lado avisam o que falta.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 111, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.funcao', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Função',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'Vem da ficha de custo ou do cadastro; sem eles, do cargo da folha.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 112, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.setor', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Setor',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'Setor do cadastro de pessoas da indústria.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 113, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.horas_pagas', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Horas pagas',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'Normais + noturnas + extras + intervalo − faltas − afastadas. Sem horas normais no recibo, usa a jornada do cadastro (selo "horas do cadastro").',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 114, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.salario_base', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Salário base',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'Salário contratual do recibo do mês.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 115, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.proventos', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Proventos',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'Total de vencimentos do recibo.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 116, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.inss', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'INSS',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'INSS descontado da pessoa (inclui a diferença de férias).',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 117, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.irrf', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'IRRF',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'Imposto de renda retido na fonte.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 118, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.outros_descontos', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Outros desc.',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'Descontos do recibo fora INSS e IRRF (faltas, convênios, empréstimos…).',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 119, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.liquido', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Líquido',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'O que a pessoa recebeu no mês.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 120, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.fgts', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'FGTS',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'FGTS do mês depositado pela empresa.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 121, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.encargos_empresa', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Encargos empresa',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'Total geral do Encargos menos a remuneração: INSS da empresa, RAT, terceiros e FGTS. Vazio quando o custo é estimado.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 122, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.custo_total', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Custo total',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'Quanto a pessoa custou à empresa no mês (total geral do Encargos).',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 123, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.col.custo_hora', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Custo/hora',
   'Coluna calculada: você não preenche. Clique no título para ordenar.',
   'Custo total dividido pelas horas pagas. Serve de custo sugerido para a ficha de custo.',
   'Clique na linha para abrir o detalhe da pessoa.',
   'Valor vazio (—) quer dizer que o arquivo do mês não trouxe a informação.',
   'industrial', 124, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.painel.verbas', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Verbas do recibo',
   'Nada a preencher.',
   'Lista cada verba do recibo do mês, separada em proventos e descontos, com a referência (horas ou %) e os subtotais.',
   '1 HORAS NORMAIS 188 h · R$ 2.650,00',
   'Somar o DSR das faltas às horas: ele é desconto em dinheiro, não hora trabalhada.',
   'industrial', 125, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.painel.horas', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Horas do mês',
   'Nada a preencher.',
   'Mostra de onde vêm as horas pagas que dividem o custo.',
   '188 normais + 6 extras − 4 faltas − 0 afastadas = 190 h',
   'Esquecer de descontar faltas e afastamentos: horas afastadas não são horas trabalhadas.',
   'industrial', 126, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.painel.encargos', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Encargos da empresa',
   'Nada a preencher.',
   'Compara a remuneração com o total geral do Encargos; a diferença é o custo de encargos da empresa.',
   'Remuneração R$ 3.000,00 · total geral R$ 4.740,00 · encargos R$ 1.740,00',
   'Mês sem o Encargos importado: o custo é estimado até você subir o arquivo.',
   'industrial', 127, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.painel.grafico', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Últimos 12 meses',
   'Nada a preencher.',
   'Barras: custo total de cada mês. Linha: custo/hora. Mostra se a pessoa ficou mais cara e por quê (horas ou valor).',
   'Custo/hora sobe em dezembro por causa do 13º.',
   'Ler mês sem horas como custo/hora zero: o ponto fica vazio.',
   'industrial', 128, 1, 'publicado'),
  ('industrial.rh.folha_pessoa.painel.ficha', '/dashboard/industrial/rh/pessoas', 'RH · Folha por pessoa', 'Ficha de custo',
   'Nada a preencher aqui.',
   'O custo/hora real da folha serve de custo sugerido para criar a ficha de custo da pessoa. Ficha já conferida não é alterada.',
   'Custo/hora real R$ 36,90 → use ao criar a ficha em Cadastro.',
   'Esperar que a ficha mude sozinha: a ficha só muda quando você cria ou confere.',
   'industrial', 129, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status;
