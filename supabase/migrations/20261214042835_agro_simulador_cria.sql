-- Simulador de compra · modelo CRIA (novilha/matriz) — CEO 07/12 15:57, P0 · Code: code-desenvolvedor-3
-- Depende de: #8070 (preço de venda, arroba e manual na tela).
--
-- 1) fn_agro_simulador_base ganha (mesmo corpo de 20261209171035, só acréscimos):
--    custo.ua_media             = média da soma de UA das cabeças ativas no fim de cada mês do período (UA da categoria em
--                                 erp_pec_categoria_ua; sem cadastro: bezerro/bezerra 0,4 · novilha/garrote/novilho 0,75 ·
--                                 touro 1,25 · demais 1,0);
--    custo.custo_ua_dia_direto  = direto ÷ (UA média × dias); custo.custo_ua_dia_total = (direto + adm) ÷ (UA média × dias);
--    cria.ua_categorias         = UA de matriz, novilha e bezerro (cadastrada ou de referência);
--    cria.reproducao_202 / sanidade_203 e repro_sanidade_matriz_ano = (2.02 + 2.03) ÷ matrizes médias × 365 ÷ dias;
--    cria.taxa_prenhez (último DG prenha × vazia por animal, 20+), iep_meses (partos seguidos da mesma mãe, 10+) e
--    taxa_desmame (nascidos com mãe que passaram dos 7 meses sem saída por morte, 10+). Sem amostra → null + motivo.
-- 2) erp_pec_simulacao_compra.objetivo ('engorda' | 'cria'): a simulação salva diz de qual modelo é (vem de
--    entradas.objetivo; sem ele, 'engorda'). _salvar grava; _listar devolve.
-- 3) "?" (RD-95) do modelo Cria (agro.mercado.cria.*).
-- Guarda fn__guarda_empresa em toda RPC; leitura por agregação única, período curto (seguro em produção).

-- ───────────────────────────── 1) Base do simulador (+ Cria) ─────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agro_simulador_base(p_company_id uuid, p_meses integer DEFAULT 12)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_meses   integer := GREATEST(1, LEAST(COALESCE(p_meses, 12), 36));
  v_ini     date := (date_trunc('month', current_date) - make_interval(months => GREATEST(1, LEAST(COALESCE(p_meses, 12), 36))))::date;
  v_fim     date := (date_trunc('month', current_date) - interval '1 day')::date;
  v_dias    integer;
  v_moeda   text;
  v_direto  numeric := 0;
  v_adm     numeric := 0;
  v_compra  numeric := 0;
  v_multas  numeric := 0;
  v_invest  numeric := 0;
  v_distrib numeric := 0;
  v_alim    numeric := 0;
  v_cats    jsonb;
  v_rebanho numeric;
  v_serie   jsonb;
  v_carga   date;
  v_carga_n integer;
  v_estimadas integer := 0;
  v_vendas  jsonb;
  v_gmd_lc  jsonb;
  v_gmd_cat jsonb;
  v_gmd_ger jsonb;
  v_compra_sem_valor integer := 0;
  v_sem_ativ_n integer := 0;
  v_sem_ativ_v numeric := 0;
  v_alertas jsonb := '[]'::jsonb;
  -- modelo Cria (CEO 07/12 15:57)
  v_ua      numeric;
  v_matrizes numeric;
  v_202     numeric := 0;
  v_203     numeric := 0;
  v_ua_cat  jsonb;
  v_dg_n    integer := 0;
  v_dg_p    integer := 0;
  v_iep_n   integer := 0;
  v_iep     numeric;
  v_desm_n  integer := 0;
  v_desm_ok integer := 0;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);

  SELECT COALESCE(NULLIF(c.moeda, ''), 'BRL') INTO v_moeda FROM companies c WHERE c.id = p_company_id;
  v_dias := v_fim - v_ini + 1;

  -- a) financeiro: uma passada em erp_pagar da empresa no período
  WITH p AS (
    SELECT btrim(pg.categoria) AS cat, pg.valor, pg.centro_custo_id, pg.centro_custo, pg.linha_negocio
      FROM erp_pagar pg
     WHERE pg.company_id = p_company_id
       AND pg.deleted_at IS NULL
       AND COALESCE(pg.data_competencia, pg.data_vencimento) BETWEEN v_ini AND v_fim
  ), cl AS (
    SELECT p.*,
           CASE
             WHEN p.cat = '2.06' OR p.cat LIKE '2.06.%'       THEN 'compra_animais'
             WHEN p.cat = '2' OR p.cat LIKE '2.%'             THEN 'direto'
             WHEN p.cat = '4.07.03' OR p.cat LIKE '4.07.03.%' THEN 'multas'
             WHEN p.cat = '4' OR p.cat LIKE '4.%'             THEN 'administrativo'
             WHEN p.cat = '5' OR p.cat LIKE '5.%'             THEN 'investimento'
             WHEN p.cat = '6' OR p.cat LIKE '6.%'             THEN 'distribuicao'
             ELSE 'fora'
           END AS classe
      FROM p
  ), tot AS (
    SELECT
      COALESCE(sum(valor) FILTER (WHERE classe = 'direto'), 0)          AS direto,
      COALESCE(sum(valor) FILTER (WHERE classe = 'administrativo'), 0)  AS adm,
      COALESCE(sum(valor) FILTER (WHERE classe = 'compra_animais'), 0)  AS compra,
      COALESCE(sum(valor) FILTER (WHERE classe = 'multas'), 0)          AS multas,
      COALESCE(sum(valor) FILTER (WHERE classe = 'investimento'), 0)    AS invest,
      COALESCE(sum(valor) FILTER (WHERE classe = 'distribuicao'), 0)    AS distrib,
      COALESCE(sum(valor) FILTER (WHERE cat = '2.01' OR cat LIKE '2.01.%'), 0) AS alim,
      COALESCE(sum(valor) FILTER (WHERE cat = '2.02' OR cat LIKE '2.02.%'), 0) AS c202,
      COALESCE(sum(valor) FILTER (WHERE cat = '2.03' OR cat LIKE '2.03.%'), 0) AS c203,
      count(*) FILTER (WHERE classe IN ('direto', 'administrativo')
                         AND centro_custo_id IS NULL AND NULLIF(btrim(centro_custo), '') IS NULL
                         AND NULLIF(btrim(linha_negocio), '') IS NULL)  AS sem_ativ_n,
      COALESCE(sum(valor) FILTER (WHERE classe IN ('direto', 'administrativo')
                         AND centro_custo_id IS NULL AND NULLIF(btrim(centro_custo), '') IS NULL
                         AND NULLIF(btrim(linha_negocio), '') IS NULL), 0) AS sem_ativ_v
      FROM cl
  ), porcat AS (
    SELECT cl.cat, cl.classe, sum(cl.valor) AS total, count(*) AS n FROM cl GROUP BY cl.cat, cl.classe
  ), desc_cat AS (
    SELECT DISTINCT ON (pc.codigo) pc.codigo, pc.descricao
      FROM erp_plano_contas pc
     WHERE (pc.company_id = p_company_id OR pc.company_id IS NULL)
       AND pc.codigo IN (SELECT cat FROM porcat)
     ORDER BY pc.codigo, pc.company_id NULLS LAST
  )
  SELECT t.direto, t.adm, t.compra, t.multas, t.invest, t.distrib, t.alim, t.c202, t.c203, t.sem_ativ_n, t.sem_ativ_v,
         (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'codigo', pc.cat, 'descricao', COALESCE(d.descricao, 'Sem descrição no plano de contas'),
                    'classe', pc.classe, 'total', round(pc.total, 2), 'lancamentos', pc.n)
                  ORDER BY pc.cat), '[]'::jsonb)
            FROM porcat pc LEFT JOIN desc_cat d ON d.codigo = pc.cat)
    INTO v_direto, v_adm, v_compra, v_multas, v_invest, v_distrib, v_alim, v_202, v_203, v_sem_ativ_n, v_sem_ativ_v, v_cats
    FROM tot t;

  -- rebanho: cabeças ativas no último dia de cada mês do período (uma agregação só).
  -- Carga inicial (CEO 07/12): a data_entrada com mais animais da empresa é a data da carga inicial do rebanho; os
  -- NASCIDOS com essa data_entrada já estavam na fazenda antes dela (o sistema só não tem a entrada real), então contam
  -- desde o início do período. Comprados e quem entrou em outra data usam a data_entrada real. Só vale como carga se
  -- a data reúne 20+ animais e 25%+ do cadastro (evita tratar um dia comum de nascimentos como carga).
  SELECT d, n INTO v_carga, v_carga_n
    FROM (SELECT a.data_entrada AS d, count(*) AS n, sum(count(*)) OVER () AS tot
            FROM erp_pec_animal a
           WHERE a.company_id = p_company_id AND a.data_entrada IS NOT NULL
           GROUP BY a.data_entrada) x
   WHERE n >= 20 AND n >= 0.25 * tot
   ORDER BY n DESC, d
   LIMIT 1;

  WITH meses AS (
    SELECT (date_trunc('month', g) + interval '1 month - 1 day')::date AS fim
      FROM generate_series(v_ini, v_fim, interval '1 month') g
  ), ua_cfg AS (
    SELECT u.categoria, u.ua_valor FROM erp_pec_categoria_ua u WHERE u.company_id = p_company_id
  ), an AS (
    SELECT a.id, a.data_saida,
           -- UA (Cria, CEO 07/12): a da categoria na empresa (erp_pec_categoria_ua); sem cadastro, a de referência:
           -- bezerro/bezerra 0,4 · novilha/garrote/novilho 0,75 · touro 1,25 · demais 1,0.
           COALESCE(uc.ua_valor, CASE WHEN a.categoria IN ('bezerro', 'bezerra') THEN 0.4
                                      WHEN a.categoria IN ('novilha', 'garrote', 'novilho') THEN 0.75
                                      WHEN a.categoria = 'touro' THEN 1.25 ELSE 1.0 END) AS ua,
           (a.categoria IN ('matriz', 'vaca')) AS matriz,
           CASE WHEN v_carga IS NOT NULL AND a.origem = 'nascido' AND a.data_entrada = v_carga
                THEN LEAST(a.data_entrada, v_ini) ELSE a.data_entrada END AS entrada,
           (v_carga IS NOT NULL AND a.origem = 'nascido' AND a.data_entrada = v_carga AND v_carga > v_ini) AS estimado
      FROM erp_pec_animal a
      LEFT JOIN ua_cfg uc ON uc.categoria = a.categoria
     WHERE a.company_id = p_company_id
  ), cont AS (
    SELECT m.fim, count(an.id) AS cabecas, count(an.id) FILTER (WHERE an.estimado AND m.fim < v_carga) AS estimadas,
           COALESCE(sum(an.ua), 0) AS ua, count(an.id) FILTER (WHERE an.matriz) AS matrizes
      FROM meses m
      LEFT JOIN an ON an.entrada <= m.fim AND (an.data_saida IS NULL OR an.data_saida > m.fim)
     GROUP BY m.fim
  )
  SELECT avg(cabecas),
         jsonb_agg(jsonb_build_object('mes', to_char(fim, 'YYYY-MM'), 'fim', fim, 'cabecas', cabecas, 'estimadas', estimadas) ORDER BY fim),
         COALESCE(sum(estimadas), 0), avg(ua), avg(matrizes)
    INTO v_rebanho, v_serie, v_estimadas, v_ua, v_matrizes
    FROM cont;

  -- UA por categoria usada no modelo Cria (cadastro da empresa ou a de referência)
  SELECT jsonb_build_object(
           'matriz',  jsonb_build_object('ua', COALESCE(max(ua_valor) FILTER (WHERE categoria = 'matriz'), 1.0),
                                         'cadastrada', bool_or(categoria = 'matriz')),
           'novilha', jsonb_build_object('ua', COALESCE(max(ua_valor) FILTER (WHERE categoria = 'novilha'), 0.75),
                                         'cadastrada', bool_or(categoria = 'novilha')),
           'bezerro', jsonb_build_object('ua', COALESCE(max(ua_valor) FILTER (WHERE categoria = 'bezerro'), 0.4),
                                         'cadastrada', bool_or(categoria = 'bezerro')))
    INTO v_ua_cat
    FROM erp_pec_categoria_ua WHERE company_id = p_company_id;

  -- Indicadores reprodutivos medidos (Cria): só com amostra mínima; senão null + motivo e a tela marca "estimado".
  --   prenhez = último DG (prenha × vazia) de cada animal no período, 20+ animais;
  SELECT count(*), count(*) FILTER (WHERE estado = 'prenha')
    INTO v_dg_n, v_dg_p
    FROM (SELECT DISTINCT ON (e.animal_id) e.estado
            FROM erp_pec_repro_evento e
           WHERE e.company_id = p_company_id AND e.data BETWEEN v_ini AND v_fim AND e.estado IN ('prenha', 'vazia')
           ORDER BY e.animal_id, e.data DESC, e.created_at DESC) d;
  --   intervalo entre partos = média, em meses, entre nascimentos seguidos da mesma mãe (mae_id), de 9 a 36 meses, 10+;
  SELECT count(*), avg(meses) INTO v_iep_n, v_iep
    FROM (SELECT (a.data_nascimento - lag(a.data_nascimento) OVER (PARTITION BY a.mae_id ORDER BY a.data_nascimento)) / 30.4375 AS meses
            FROM erp_pec_animal a
           WHERE a.company_id = p_company_id AND a.mae_id IS NOT NULL AND a.data_nascimento IS NOT NULL) x
   WHERE meses BETWEEN 9 AND 36;
  --   desmame = nascidos com mãe cuja idade de 7 meses caiu no período e que não saíram por morte antes dela, 10+.
  SELECT count(*),
         count(*) FILTER (WHERE NOT (a.data_saida IS NOT NULL AND a.data_saida < a.data_nascimento + interval '7 months'
                                     AND COALESCE(a.motivo_saida, '') ~* '(mort|obito|óbito)'))
    INTO v_desm_n, v_desm_ok
    FROM erp_pec_animal a
   WHERE a.company_id = p_company_id AND a.mae_id IS NOT NULL
     AND a.data_nascimento BETWEEN (v_ini - interval '7 months')::date AND (v_fim - interval '7 months')::date;

  -- b) preço de venda de referência por categoria
  WITH v AS (
    SELECT COALESCE(NULLIF(m.snapshot_animal->>'categoria', ''), a.categoria, 'sem_categoria') AS categoria,
           m.valor, m.peso_kg, GREATEST(COALESCE(m.quantidade, 1), 1) AS cabecas
      FROM erp_pec_movimentacao m
      LEFT JOIN erp_pec_animal a ON a.id = m.animal_id AND a.company_id = p_company_id
     WHERE m.company_id = p_company_id
       AND m.tipo = 'venda'
       AND COALESCE(m.estornada, false) = false
       AND m.deleted_at IS NULL
       AND m.data BETWEEN v_ini AND v_fim
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'categoria', categoria, 'vendas', n, 'cabecas', cab,
           'preco_kg', CASE WHEN kg > 0 THEN round(val / kg, 2) END,
           'kg_medio', CASE WHEN cab_kg > 0 THEN round(kg / cab_kg, 1) END,
           'valor_cab', CASE WHEN cab_kg > 0 THEN round(val / cab_kg, 2) END,
           'valor_total', round(val, 2), 'kg_total', round(kg, 2)) ORDER BY categoria), '[]'::jsonb)
    INTO v_vendas
    FROM (
      SELECT categoria, count(*) AS n, sum(cabecas) AS cab,
             COALESCE(sum(valor) FILTER (WHERE valor > 0 AND peso_kg > 0), 0) AS val,
             COALESCE(sum(peso_kg) FILTER (WHERE valor > 0 AND peso_kg > 0), 0) AS kg,
             COALESCE(sum(cabecas) FILTER (WHERE valor > 0 AND peso_kg > 0), 0) AS cab_kg
        FROM v GROUP BY categoria
    ) x;

  -- c) GMD medido: primeira × última pesagem do animal no período (2+ pesagens, 21+ dias)
  WITH pz AS (
    SELECT pe.animal_id, pe.data, pe.peso_kg,
           row_number() OVER (PARTITION BY pe.animal_id ORDER BY pe.data, pe.created_at)      AS r1,
           row_number() OVER (PARTITION BY pe.animal_id ORDER BY pe.data DESC, pe.created_at DESC) AS r2,
           count(*)     OVER (PARTITION BY pe.animal_id) AS n
      FROM erp_pec_pesagem pe
     WHERE pe.company_id = p_company_id
       AND pe.data BETWEEN v_ini AND v_fim
       AND pe.peso_kg > 0
  ), an AS (
    SELECT f.animal_id, (l.peso_kg - f.peso_kg) AS ganho, (l.data - f.data) AS dias
      FROM pz f JOIN pz l ON l.animal_id = f.animal_id AND l.r2 = 1
     WHERE f.r1 = 1 AND f.n >= 2 AND (l.data - f.data) >= 21
  ), j AS (
    SELECT an.*, a.categoria, a.lote_id, lt.codigo AS lote
      FROM an
      JOIN erp_pec_animal a ON a.id = an.animal_id AND a.company_id = p_company_id
      LEFT JOIN erp_pec_lote lt ON lt.id = a.lote_id AND lt.company_id = p_company_id
  )
  SELECT
    (SELECT COALESCE(jsonb_agg(jsonb_build_object('lote_id', lote_id, 'lote', COALESCE(lote, 'Sem lote'), 'categoria', categoria,
              'animais', n, 'gmd', round(g, 3)) ORDER BY lote, categoria), '[]'::jsonb)
       FROM (SELECT lote_id, lote, categoria, count(*) AS n, sum(ganho) / NULLIF(sum(dias), 0) AS g
               FROM j GROUP BY lote_id, lote, categoria) x),
    (SELECT COALESCE(jsonb_agg(jsonb_build_object('categoria', categoria, 'animais', n, 'gmd', round(g, 3)) ORDER BY categoria), '[]'::jsonb)
       FROM (SELECT categoria, count(*) AS n, sum(ganho) / NULLIF(sum(dias), 0) AS g FROM j GROUP BY categoria) x),
    (SELECT CASE WHEN count(*) > 0 THEN jsonb_build_object('animais', count(*), 'gmd', round(sum(ganho) / NULLIF(sum(dias), 0), 3)) END FROM j)
    INTO v_gmd_lc, v_gmd_cat, v_gmd_ger;

  -- d) alertas
  SELECT count(*) INTO v_compra_sem_valor
    FROM erp_pec_movimentacao m
   WHERE m.company_id = p_company_id AND m.tipo = 'compra'
     AND COALESCE(m.estornada, false) = false AND m.deleted_at IS NULL
     AND m.data BETWEEN v_ini AND v_fim
     AND COALESCE(m.valor, 0) <= 0;

  IF v_direto > 0 AND v_alim < 0.02 * v_direto THEN
    v_alertas := v_alertas || jsonb_build_object('codigo', 'alimentacao_baixa', 'nivel', 'atencao',
      'mensagem', 'alimentação/sal mineral possivelmente fora do financeiro',
      'detalhe', format('Alimentação (2.01) somou %s, menos de 2%% do custo direto (%s).',
                        translate(to_char(round(v_alim, 2), 'FM999,999,990.00'), ',.', '.,'),
                        translate(to_char(round(v_direto, 2), 'FM999,999,990.00'), ',.', '.,')),
      'valor', round(v_alim, 2));
  END IF;
  IF v_compra_sem_valor > 0 THEN
    v_alertas := v_alertas || jsonb_build_object('codigo', 'compra_sem_valor', 'nivel', 'atencao',
      'mensagem', 'animais comprados sem valor',
      'detalhe', format('%s compra(s) de animais no período sem valor informado.', v_compra_sem_valor),
      'quantidade', v_compra_sem_valor);
  END IF;
  IF v_sem_ativ_n > 0 THEN
    v_alertas := v_alertas || jsonb_build_object('codigo', 'despesa_sem_atividade', 'nivel', 'informativo',
      'mensagem', 'despesas sem atividade',
      'detalhe', format('%s despesa(s) de custo ou administrativas sem centro de custo nem linha de negócio: o custo pode misturar a pecuária com outras atividades.', v_sem_ativ_n),
      'quantidade', v_sem_ativ_n, 'valor', round(v_sem_ativ_v, 2));
  END IF;
  IF v_estimadas > 0 THEN
    v_alertas := v_alertas || jsonb_build_object('codigo', 'rebanho_estimado_carga', 'nivel', 'informativo',
      'mensagem', format('rebanho anterior à carga estimado pela carga de %s', to_char(v_carga, 'DD/MM/YYYY')),
      'detalhe', format('Os animais nascidos cadastrados na carga inicial de %s contam desde o início do período, porque o sistema não tem a data de entrada real deles.', to_char(v_carga, 'DD/MM/YYYY')),
      'data_carga', v_carga);
  END IF;
  IF COALESCE(v_rebanho, 0) = 0 THEN
    v_alertas := v_alertas || jsonb_build_object('codigo', 'sem_rebanho', 'nivel', 'atencao',
      'mensagem', 'sem rebanho no período', 'detalhe', 'Nenhuma cabeça ativa no fim dos meses do período: o custo por cabeça por dia não pode ser calculado.');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'company_id', p_company_id,
    'moeda', v_moeda,
    'periodo', jsonb_build_object('inicio', v_ini, 'fim', v_fim, 'meses', v_meses, 'dias', v_dias),
    'custo', jsonb_build_object(
      'direto', round(v_direto, 2),
      'administrativo', round(v_adm, 2),
      'compra_animais', round(v_compra, 2),
      'multas', round(v_multas, 2),
      'investimento', round(v_invest, 2),
      'distribuicao', round(v_distrib, 2),
      'alimentacao', round(v_alim, 2),
      'rebanho_medio', round(COALESCE(v_rebanho, 0), 1),
      'rebanho_mensal', COALESCE(v_serie, '[]'::jsonb),
      'carga_inicial', CASE WHEN v_carga IS NOT NULL THEN jsonb_build_object('data', v_carga, 'animais', v_carga_n, 'estimou_meses_anteriores', v_estimadas > 0) END,
      'custo_cab_dia_direto', CASE WHEN COALESCE(v_rebanho, 0) > 0 THEN round(v_direto / (v_rebanho * v_dias), 2) END,
      'custo_cab_dia_total',  CASE WHEN COALESCE(v_rebanho, 0) > 0 THEN round((v_direto + v_adm) / (v_rebanho * v_dias), 2) END,
      'categorias', COALESCE(v_cats, '[]'::jsonb),
      'ua_media', round(COALESCE(v_ua, 0), 1),
      'custo_ua_dia_direto', CASE WHEN COALESCE(v_ua, 0) > 0 THEN round(v_direto / (v_ua * v_dias), 2) END,
      'custo_ua_dia_total',  CASE WHEN COALESCE(v_ua, 0) > 0 THEN round((v_direto + v_adm) / (v_ua * v_dias), 2) END),
    'cria', jsonb_build_object(
      'ua_categorias', v_ua_cat,
      'matrizes_medias', round(COALESCE(v_matrizes, 0), 1),
      'reproducao_202', round(v_202, 2),
      'sanidade_203', round(v_203, 2),
      'repro_sanidade_matriz_ano', CASE WHEN COALESCE(v_matrizes, 0) > 0 THEN round((v_202 + v_203) / v_matrizes * 365.0 / v_dias, 2) END,
      'taxa_prenhez', CASE WHEN v_dg_n >= 20 THEN round(100.0 * v_dg_p / v_dg_n, 1) END,
      'taxa_prenhez_n', v_dg_n,
      'taxa_prenhez_motivo', CASE WHEN v_dg_n < 20 THEN format('poucos diagnósticos de gestação no período (%s; mínimo 20)', v_dg_n) END,
      'iep_meses', CASE WHEN v_iep_n >= 10 THEN round(v_iep, 1) END,
      'iep_n', v_iep_n,
      'iep_motivo', CASE WHEN v_iep_n < 10 THEN format('poucos partos seguidos da mesma mãe (%s; mínimo 10)', v_iep_n) END,
      'taxa_desmame', CASE WHEN v_desm_n >= 10 THEN round(100.0 * v_desm_ok / v_desm_n, 1) END,
      'taxa_desmame_n', v_desm_n,
      'taxa_desmame_motivo', CASE WHEN v_desm_n < 10 THEN format('poucos nascimentos com a mãe informada (%s; mínimo 10)', v_desm_n) END),
    'vendas', v_vendas,
    'gmd', jsonb_build_object(
      'geral', v_gmd_ger,
      'por_categoria', COALESCE(v_gmd_cat, '[]'::jsonb),
      'por_lote_categoria', COALESCE(v_gmd_lc, '[]'::jsonb),
      'motivo', CASE WHEN v_gmd_ger IS NULL THEN 'sem pesagens' END),
    'alertas', v_alertas
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_agro_simulador_base(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agro_simulador_base(uuid, integer) TO authenticated, service_role;

-- ───────────────────────────── 2) Objetivo da simulação salva ─────────────────────────────
ALTER TABLE public.erp_pec_simulacao_compra ADD COLUMN IF NOT EXISTS objetivo text NOT NULL DEFAULT 'engorda';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_pec_simulacao_compra_objetivo_chk') THEN
    ALTER TABLE public.erp_pec_simulacao_compra
      ADD CONSTRAINT erp_pec_simulacao_compra_objetivo_chk CHECK (objetivo IN ('engorda', 'cria'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_agro_simulacao_salvar(
  p_company_id uuid, p_entradas jsonb, p_resultado jsonb, p_fornecedor text DEFAULT NULL, p_observacao text DEFAULT NULL)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
  v_obj text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_entradas IS NULL OR jsonb_typeof(p_entradas) <> 'object' OR p_resultado IS NULL OR jsonb_typeof(p_resultado) <> 'object' THEN
    RAISE EXCEPTION 'Simulação incompleta: calcule antes de salvar.' USING ERRCODE = '22023';
  END IF;
  v_obj := COALESCE(NULLIF(btrim(p_entradas->>'objetivo'), ''), 'engorda');
  IF v_obj NOT IN ('engorda', 'cria') THEN
    RAISE EXCEPTION 'Objetivo da simulação inválido: use engorda ou cria.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO erp_pec_simulacao_compra (company_id, criado_por, categoria, fornecedor, observacao, entradas, resultado, objetivo)
  VALUES (p_company_id, auth.uid(),
          NULLIF(btrim(CASE WHEN v_obj = 'cria' THEN p_entradas->>'situacao' ELSE p_entradas->>'categoria' END), ''),
          NULLIF(btrim(p_fornecedor), ''), NULLIF(btrim(p_observacao), ''), p_entradas, p_resultado, v_obj)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'objetivo', v_obj);
END
$function$;

CREATE OR REPLACE FUNCTION public.fn_agro_simulacao_listar(p_company_id uuid, p_limite integer DEFAULT 20, p_offset integer DEFAULT 0)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_lim integer := GREATEST(1, LEAST(COALESCE(p_limite, 20), 100));
  v_off integer := GREATEST(0, COALESCE(p_offset, 0));
  v_total integer;
  v_itens jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT count(*) INTO v_total FROM erp_pec_simulacao_compra s WHERE s.company_id = p_company_id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', s.id, 'objetivo', s.objetivo, 'categoria', s.categoria, 'fornecedor', s.fornecedor, 'observacao', s.observacao,
           'entradas', s.entradas, 'resultado', s.resultado, 'criado_em', s.criado_em,
           'criado_por_nome', COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)))
           ORDER BY s.criado_em DESC), '[]'::jsonb)
    INTO v_itens
    FROM (SELECT * FROM erp_pec_simulacao_compra s0 WHERE s0.company_id = p_company_id
           ORDER BY s0.criado_em DESC LIMIT v_lim OFFSET v_off) s
    LEFT JOIN auth.users u ON u.id = s.criado_por;
  RETURN jsonb_build_object('ok', true, 'total', v_total, 'limite', v_lim, 'offset', v_off, 'itens', v_itens);
END
$function$;

REVOKE ALL ON FUNCTION public.fn_agro_simulacao_salvar(uuid, jsonb, jsonb, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_agro_simulacao_listar(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agro_simulacao_salvar(uuid, jsonb, jsonb, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_agro_simulacao_listar(uuid, integer, integer) TO authenticated, service_role;


-- ───────────────────────────── 3) "?" do modelo Cria (RD-95) ─────────────────────────────
WITH v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum) AS (VALUES
  ('agro.mercado.objetivo', 60, 'Objetivo da compra',
    'Escolha Engorda (recria e terminação: comprar, engordar e vender) ou Cria (novilha ou matriz para produzir bezerros).',
    'Cada objetivo tem seus campos, sua conta e seu passo a passo.',
    'Novilha prenha para formar o rebanho de cria → Cria.',
    'Simular uma novilha para cria no modelo Engorda: a conta ignora os bezerros.'),
  ('agro.mercado.cria.situacao', 61, 'Situação do animal',
    'Novilha vazia, novilha prenha, vaca prenha ou vaca com cria ao pé.',
    'Define quando vem o 1º parto e se a 1ª prenhez já está confirmada.',
    'Novilha prenha com 5 meses para parir.',
    'Marcar como prenha um animal sem diagnóstico de gestação.'),
  ('agro.mercado.cria.idade', 62, 'Idade (meses)',
    'Idade do animal hoje, em meses.',
    'Na novilha vazia, define quando ela chega aos 24 meses para ser coberta.',
    '26.',
    'Usar a idade em anos.'),
  ('agro.mercado.cria.peso', 63, 'Peso (kg)',
    'Peso vivo do animal na balança.',
    'Converte o preço entre R$/kg, R$/cabeça e R$/@.',
    '380 kg.',
    'Usar o peso estimado no olho.'),
  ('agro.mercado.cria.preco', 64, 'Preço pedido',
    'Valor da proposta, na unidade escolhida (R$/kg, R$/cabeça ou R$/@).',
    'É a saída do mês 0 do fluxo de caixa e é comparado com o preço máximo.',
    'R$ 15,00/kg × 380 kg = R$ 5.700 por cabeça.',
    'Digitar preço por cabeça com a unidade em R$/kg.'),
  ('agro.mercado.cria.m1', 65, 'Meses até o 1º parto',
    'Novilha vazia: meses até 24 meses de idade + 9 de gestação. Prenha: os meses que faltam para parir. Com cria ao pé: 0.',
    'Marca quando começam os bezerros e muda todo o fluxo.',
    'Prenha de 4 meses → 5 meses até o parto.',
    'Esquecer a gestação de 9 meses na novilha vazia.'),
  ('agro.mercado.cria.prenhez', 66, 'Taxa de prenhez (% ao ano)',
    'Parte das matrizes que emprenha a cada estação. Vem dos diagnósticos de gestação da fazenda quando há 20 ou mais; senão, use 75 (selo estimado).',
    'Cada parto programado acontece com essa chance; a 1ª prenhez de quem já está prenha é confirmada.',
    '75.',
    'Usar a taxa de um ano excepcional.'),
  ('agro.mercado.cria.iep', 67, 'Intervalo entre partos (meses)',
    'Meses entre um parto e o seguinte. Medido pelos nascimentos da mesma mãe quando há 10 ou mais; senão, 14.',
    'Define quantos bezerros cabem na vida útil e quando eles chegam.',
    '14.',
    'Usar 12 meses sem a fazenda alcançar isso.'),
  ('agro.mercado.cria.partos', 68, 'Partos na vida útil',
    'Quantas crias a matriz dá antes do descarte.',
    'Define a vida da matriz e quando a vaca é vendida.',
    '6.',
    'Contar mais partos do que a fazenda costuma manter.'),
  ('agro.mercado.cria.mort_matriz', 69, 'Mortalidade da matriz (% ao ano)',
    'Perda anual de matrizes.',
    'Os custos, os bezerros e o descarte são ponderados pela chance de a matriz estar viva.',
    '2.',
    'Deixar 0.'),
  ('agro.mercado.cria.mort_bezerro', 70, 'Mortalidade dos bezerros (%)',
    'Perda de bezerros do nascimento à desmama.',
    'Desconta os bezerros desmamados.',
    '5.',
    'Somar a mortalidade da matriz aqui.'),
  ('agro.mercado.cria.machos', 71, 'Machos (%)',
    'Parte das crias que nasce macho.',
    'Separa a receita de machos e de fêmeas.',
    '50.',
    'Usar 100 quando as fêmeas também são vendidas.'),
  ('agro.mercado.cria.desmama', 72, 'Idade na desmama (meses)',
    'Meses do nascimento até a desmama.',
    'Define quando entra a receita do bezerro e quanto tempo ele fica ao pé.',
    '7.',
    'Usar a idade de venda do garrote.'),
  ('agro.mercado.cria.peso_macho', 73, 'Peso na desmama: machos (kg)',
    'Peso médio do macho desmamado. Vem das vendas de bezerro da fazenda quando há.',
    'Receita do macho = peso × preço.',
    '197 kg.',
    'Usar o peso do garrote.'),
  ('agro.mercado.cria.peso_femea', 74, 'Peso na desmama: fêmeas (kg)',
    'Peso médio da fêmea desmamada. Sem vendas de bezerra, igual ao dos machos.',
    'Receita da fêmea vendida = peso × preço.',
    '180 kg.',
    'Deixar o peso do macho quando as fêmeas são mais leves.'),
  ('agro.mercado.cria.preco_macho', 75, 'Preço dos machos (R$/kg)',
    'Preço do bezerro desmamado. Vem das vendas de bezerro da fazenda; sem vendas, informe.',
    'Principal receita da cria.',
    'R$ 18,80/kg.',
    'Usar o preço do boi gordo.'),
  ('agro.mercado.cria.preco_femea', 76, 'Preço das fêmeas (R$/kg)',
    'Preço da bezerra desmamada vendida. Sem vendas de bezerra, igual ao dos machos.',
    'Receita das fêmeas quando o destino é vender.',
    'R$ 17,50/kg.',
    'Esquecer que a bezerra costuma valer menos por kg.'),
  ('agro.mercado.cria.destino', 77, 'Destino das fêmeas',
    'Vender na desmama (padrão) ou reter como reposição.',
    'Vendidas entram pelo preço; retidas entram pelo valor de transferência.',
    'Reter as bezerras para crescer o rebanho.',
    'Reter sem dar valor à fêmea: a conta fica sem essa receita.'),
  ('agro.mercado.cria.transferencia', 78, 'Valor de transferência da fêmea (R$/cab)',
    'Quanto vale a bezerra que fica na fazenda como reposição.',
    'É a receita da fêmea retida no fluxo.',
    'R$ 3.300 por cabeça.',
    'Deixar 0 com as fêmeas retidas.'),
  ('agro.mercado.cria.custo_ua_modo', 79, 'Custo por UA: só direto ou com administrativo',
    'Só direto usa as despesas da operação; Direto + administrativo inclui a estrutura da fazenda.',
    'Troca o custo por UA por dia em toda a conta, inclusive na dos bezerros.',
    'R$ 1,49 (direto) ou R$ 3,82 (com administrativo) por UA por dia.',
    'Comparar simulações com custos diferentes.'),
  ('agro.mercado.cria.custo_ua', 80, 'Custo por UA por dia',
    'Custo do financeiro do período dividido pelas UAs médias do rebanho e pelos dias. Pode ser editado.',
    'Manutenção = UA × custo por UA por dia × dias.',
    'R$ 1,49.',
    'Usar custo por cabeça em vez de custo por UA.'),
  ('agro.mercado.cria.repro', 81, 'Reprodução e sanidade (R$/matriz/ano)',
    'Gasto anual por matriz com reprodução e sanidade. Padrão: contas 2.02 + 2.03 do período ÷ matrizes médias.',
    'Entra todo mês (÷ 12) no fluxo.',
    'R$ 120 por matriz por ano.',
    'Contar aqui o que já está no custo por UA.'),
  ('agro.mercado.cria.ua_matriz', 82, 'UA da matriz',
    'Unidade animal da matriz (cadastro da fazenda; referência 1,0).',
    'Multiplica o custo por UA na manutenção.',
    '1,0.',
    'Usar a UA do touro.'),
  ('agro.mercado.cria.ua_novilha', 83, 'UA da novilha',
    'Unidade animal da novilha até o 1º parto (referência 0,75).',
    'Manutenção da novilha antes de parir e a recria da novilha própria.',
    '0,75.',
    'Usar 1,0 desde a compra.'),
  ('agro.mercado.cria.ua_bezerro', 84, 'UA do bezerro ao pé',
    'Unidade animal do bezerro até a desmama (referência 0,4).',
    'Custo do bezerro ao pé = UA × custo por UA × dias até a desmama.',
    '0,4.',
    'Esquecer o custo do bezerro ao pé.'),
  ('agro.mercado.cria.peso_descarte', 85, 'Peso da vaca no descarte (kg)',
    'Peso da vaca vendida no fim da vida útil. Vem das vendas de matriz da fazenda.',
    'Receita final do fluxo.',
    '483 kg.',
    'Usar o peso da novilha na compra.'),
  ('agro.mercado.cria.preco_descarte', 86, 'Preço da vaca de descarte (R$/kg)',
    'Preço da vaca gorda. Vem das vendas de matriz da fazenda; sem vendas, informe.',
    'Receita final, ponderada pela chance de a matriz estar viva.',
    'R$ 13,62/kg.',
    'Usar o preço do boi gordo.'),
  ('agro.mercado.cria.tma', 87, 'Taxa mínima de atratividade (% a.a.)',
    'Quanto o dinheiro precisa render ao ano para valer a pena (o que ele renderia em outro lugar).',
    'Desconta o fluxo: o preço máximo é o que rende exatamente essa taxa.',
    '10.',
    'Usar a taxa ao mês.'),
  ('agro.mercado.cria.receita_bezerro', 88, 'Receita por bezerro desmamado (R$/cab)',
    'Média ponderada das vendas de bezerro da fazenda no período (R$ por cabeça). Sem vendas, informe (selo estimado).',
    'Base da margem por bezerro na conta de quantos bezerros pagam a matriz.',
    'R$ 3.699 por cabeça.',
    'Usar o preço por kg.'),
  ('agro.mercado.cria.receita_bezerra', 89, 'Receita da bezerra (R$/cab)',
    'Valor da bezerra desmamada; sem vendas de bezerra, a média dos bezerros.',
    'Custo de oportunidade da novilha criada em casa.',
    'R$ 3.500 por cabeça.',
    'Deixar zero: a bezerra retida deixou de ser vendida.'),
  ('agro.mercado.cria.idade_1o_parto', 90, 'Idade ao 1º parto da novilha própria (meses)',
    'Idade com que a novilha criada na fazenda pare a 1ª vez.',
    'Define os meses de recria da desmama ao 1º parto.',
    '33 meses (24 + 9 de gestação).',
    'Usar a idade da novilha comprada.'),
  ('agro.mercado.cria.preco_maximo', 91, 'Preço máximo de compra (Cria)',
    'Calculado: o preço que zera o VPL à taxa mínima, por cabeça, por kg e por @.',
    'É o teto da negociação para a compra render a taxa mínima.',
    'R$ 11.325,55 por cabeça no cenário de exemplo.',
    'Comparar com o preço máximo da engorda sem olhar a taxa e o prazo.'),
  ('agro.mercado.cria.frase', 92, 'Resumo da cria',
    'Frase com o retorno ao ano, o payback e o preço máximo para a taxa mínima.',
    'Resume a decisão.',
    'Pagando R$ 5.700, a novilha devolve 31,7% a.a. e se paga em 40 meses.',
    'Ler o payback como lucro.'),
  ('agro.mercado.cria.vpl', 93, 'VPL',
    'Valor presente líquido: tudo o que entra menos tudo o que sai, trazido para hoje pela taxa mínima.',
    'Positivo: a compra rende mais que a taxa mínima.',
    'R$ 5.625,55.',
    'Confundir VPL com lucro total.'),
  ('agro.mercado.cria.tir', 94, 'TIR',
    'Taxa interna de retorno: quanto o dinheiro da compra rende ao ano.',
    'Compare com a taxa mínima.',
    '31,7% a.a.',
    'Comparar TIR com margem sobre a venda.'),
  ('agro.mercado.cria.payback', 95, 'Payback',
    'Mês em que o saldo acumulado deixa de ser negativo.',
    'Mostra quando o dinheiro volta.',
    'Mês 40.',
    'Achar que depois do payback não há risco.'),
  ('agro.mercado.cria.bezerros', 96, 'Bezerros esperados',
    'Bezerros desmamados esperados na vida da matriz: partos × prenhez × chance de a matriz estar viva × (1 − mortalidade dos bezerros).',
    'Mede quanto a matriz produz.',
    '4,2 bezerros.',
    'Contar partos como bezerros desmamados.'),
  ('agro.mercado.cria.custo_bezerro', 97, 'Custo por bezerro desmamado',
    '(Compra + custos na vida − descarte) ÷ bezerros esperados, em R$ e em R$/kg.',
    'Compara com o preço de um bezerro comprado.',
    'R$ 930,87 por bezerro.',
    'Esquecer o valor do descarte.'),
  ('agro.mercado.cria.totais', 98, 'Receita e custo totais',
    'Soma, sem desconto, das entradas (bezerros e descarte) e das saídas (compra e custos).',
    'Dá o tamanho do negócio por matriz.',
    'Receita R$ 21.416; custo R$ 9.673.',
    'Comparar totais de prazos diferentes.'),
  ('agro.mercado.cria.grafico', 99, 'Fluxo de caixa acumulado',
    'Linha: saldo acumulado mês a mês. Barras: entradas e saídas de cada ano. Linha tracejada: payback.',
    'Mostra quando o dinheiro volta e o peso de cada ano.',
    'Acumulado positivo a partir do mês 40.',
    'Ler as barras como lucro do ano.'),
  ('agro.mercado.cria.como_chegamos', 100, 'Como chegamos a este preço (Cria)',
    'A conta do preço máximo com os seus números: bezerros, descarte e custos trazidos a valor de hoje.',
    'Mostra de onde sai o preço justo da matriz.',
    'R$ 11.255 + R$ 2.988 − R$ 2.917 = R$ 11.326.',
    'Somar valores de anos diferentes sem trazer a hoje.'),
  ('agro.mercado.cria.calc_bezerros', 101, 'Quanto os bezerros vão render',
    'Partos esperados × (1 − mortalidade) × receita de cada bezerro, trazidos a valor de hoje.',
    'Primeira e maior entrada da conta.',
    '4,24 bezerros → R$ 15.686; hoje R$ 11.255.',
    'Esquecer a mortalidade dos bezerros.'),
  ('agro.mercado.cria.calc_descarte', 102, 'Quanto vale a vaca no descarte',
    'Peso × preço × chance de a matriz estar viva no fim, trazido a valor de hoje.',
    'Entrada final do fluxo.',
    'R$ 5.730; hoje R$ 2.988.',
    'Contar o descarte sem a mortalidade.'),
  ('agro.mercado.cria.calc_custos', 103, 'Quanto custa manter a matriz e as crias',
    'Manutenção (UA × custo por UA × dias) + bezerro ao pé + reprodução e sanidade, trazidos a valor de hoje.',
    'Saídas da vida da matriz.',
    'R$ 3.973; hoje R$ 2.917.',
    'Esquecer o bezerro ao pé.'),
  ('agro.mercado.cria.calc_sobra', 104, 'O que sobra para pagar o animal',
    'Bezerros + descarte − custos − frete, em valor de hoje.',
    'É o máximo que se pode gastar na compra, com a comissão.',
    'R$ 11.326.',
    'Esquecer o frete.'),
  ('agro.mercado.cria.calc_preco', 105, 'Preço justo em R$/cab, R$/kg e R$/@',
    'O que sobra ÷ (1 + comissão) por cabeça; ÷ peso por kg; × kg por @ por arroba.',
    'É o teto da negociação, na unidade do vendedor.',
    'R$ 11.325,55 ÷ 380 kg = R$ 29,80/kg.',
    'Comparar com o pedido em outra convenção de arroba.'),
  ('agro.mercado.cria.bezerros_pagam', 106, 'Quantos bezerros pagam esta matriz',
    'Compara a matriz comprada com a criada em casa: quantos bezerros cada uma precisa para se pagar e quantos deve gerar.',
    'Mostra a folga e o parto em que a matriz se paga.',
    'Comprada: precisa de 1,0 e deve gerar 4,2; paga no 2º parto.',
    'Olhar só os necessários sem os esperados.'),
  ('agro.mercado.cria.custo_pe', 107, 'Custo do bezerro ao pé',
    'UA do bezerro × custo por UA por dia × dias até a desmama (meses × 30).',
    'Sai da receita do bezerro para chegar à margem.',
    '0,4 × R$ 1,49 × 210 d = R$ 125,16.',
    'Esquecer esse custo.'),
  ('agro.mercado.cria.margem_bezerro', 108, 'Margem por bezerro',
    'Receita média por bezerro − custo ao pé.',
    'É o que cada bezerro deixa para pagar a matriz.',
    'R$ 3.699 − R$ 125 = R$ 3.574.',
    'Usar a receita sem o custo ao pé.'),
  ('agro.mercado.cria.custo_anual', 109, 'Custo anual da matriz',
    'UA da matriz × custo por UA por dia × 365 + reprodução e sanidade por matriz.',
    'Quanto a matriz custa por ano, com ou sem cria.',
    '1 × R$ 1,49 × 365 = R$ 543,85.',
    'Esquecer reprodução e sanidade.'),
  ('agro.mercado.cria.bezerros_ano', 110, 'Bezerros por ano para a manutenção',
    'Custo anual da matriz ÷ margem por bezerro.',
    'Quantos bezerros por ano só para pagar o custo dela.',
    '0,15 bezerro por ano.',
    'Ler como bezerros para pagar a compra.'),
  ('agro.mercado.cria.custo_novilha_propria', 111, 'Custo da novilha própria no 1º parto',
    'Valor da bezerra na desmama (que a fazenda deixou de vender) + recria até o 1º parto (meses × UA da novilha × custo por UA × dias).',
    'É a entrada da matriz criada em casa.',
    'R$ 3.699 + 26 meses × 0,75 UA × R$ 1,49 = R$ 4.582,76.',
    'Achar que a novilha de casa não custa nada.'),
  ('agro.mercado.cria.tabela', 112, 'Fluxo de caixa ano a ano',
    'Por ano: partos e bezerros esperados, receita de bezerros, descarte, custos, saldo e acumulado. Exportável em Excel.',
    'Mostra o caminho do dinheiro na vida da matriz.',
    'Ano 3: 0,69 bezerro, R$ 2.556 de receita.',
    'Ler partos esperados como inteiros.'),
  ('agro.mercado.cria.sensibilidade', 113, 'Sensibilidade (Cria)',
    'Preço máximo por cabeça para prenhez de 60% a 90% e preço do bezerro −10%, atual e +10%.',
    'Mostra o quanto o preço máximo depende da prenhez e do bezerro.',
    'Prenhez 60% e bezerro −10% → R$ 8.803.',
    'Decidir só pelo cenário central.'),
  ('agro.mercado.cria.comparar', 114, 'Cria × Engorda',
    'O preço máximo do mesmo animal para cria (taxa mínima) e para engorda (margem desejada, com o GMD e a venda do modelo Engorda).',
    'Diz para qual objetivo o animal paga mais.',
    'Para cria R$ 11.326; para engorda R$ 4.400.',
    'Comparar sem preencher a venda no modelo Engorda.')
),
atualizadas AS (
  UPDATE public.erp_ajuda_campo a
     SET rotulo = v.rotulo, o_que_preencher = v.o_que_preencher, para_que_serve = v.para_que_serve,
         exemplo = v.exemplo, erro_comum = v.erro_comum, versao = a.versao + 1, atualizado_em = now()
    FROM v
   WHERE a.chave = v.chave AND a.rota = '/dashboard/agro/mercado'
     AND (a.rotulo, a.o_que_preencher, a.para_que_serve, a.exemplo, a.erro_comum)
         IS DISTINCT FROM (v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum)
  RETURNING a.chave
)
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/agro/mercado', 'Simulador de compra', 'agro', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
  FROM v
 WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave AND a.rota = '/dashboard/agro/mercado');

UPDATE public.system_screens
   SET descricao_funcional = 'Simulador de compra de gado com dois objetivos. Engorda: preço máximo por kg, por cabeça e por arroba para a margem desejada, memória de cálculo, cascata e sensibilidade. Cria (novilha/matriz): fluxo de caixa mensal por matriz, VPL, TIR, payback, preço máximo que zera o VPL à taxa mínima, tabela ano a ano, sensibilidade prenhez × preço do bezerro, Cria × Engorda e quantos bezerros pagam a matriz (comprada × criada em casa). Base do financeiro da GE e do rebanho por fn_agro_simulador_base; simulações salvas em erp_pec_simulacao_compra (objetivo engorda ou cria).',
       atualizado_em = now()
 WHERE id = 'dashboard.agro_mercado';
