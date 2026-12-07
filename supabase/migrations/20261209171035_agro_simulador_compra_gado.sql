-- Simulador de compra de gado (CEO 07/12, P0 · vertical Agro · tela /dashboard/agro/mercado). Code: code-desenvolvedor-3.
--
-- 1. fn_agro_simulador_base(p_company_id, p_meses = 12) → jsonb com a base do simulador, lida do financeiro da GE e do
--    rebanho da própria empresa, nos últimos p_meses meses FECHADOS (ex.: em 07/12/2026 com 12 → 01/12/2025 a 30/11/2026):
--    a) custo por cabeça por dia: erp_pagar (sem excluídos) por data_competencia, ou data_vencimento sem ela;
--         direto         = grupo 2 (custo da pecuária) menos 2.06 (compra de animais, que sai separado);
--         administrativo = grupo 4 menos 4.07.03 (multas);
--         fora da conta  = grupo 5 (investimento) e grupo 6 (distribuição);
--         rebanho médio  = média das cabeças ativas no último dia de cada mês (data_entrada ≤ fim e
--                          data_saida vazia ou > fim, em erp_pec_animal); nascidos da carga inicial (a data_entrada
--                          com mais animais) contam desde o início do período, com aviso na tela (CEO 07/12);
--         custo_cab_dia_direto = direto / (rebanho médio × dias do período);
--         custo_cab_dia_total  = (direto + administrativo) / (rebanho médio × dias do período);
--         totais por categoria com a descrição de erp_plano_contas (para a tela mostrar a origem).
--    b) preço de venda de referência por categoria: Σ valor / Σ kg (média ponderada), kg médio por cabeça e nº de vendas,
--       de erp_pec_movimentacao tipo 'venda', sem estornadas nem excluídas.
--    c) GMD medido por lote e categoria: erp_pec_pesagem, primeira × última pesagem do animal no período, só com 2+
--       pesagens e 21+ dias de intervalo; GMD do grupo = Σ ganho / Σ dias. Sem pesagem válida → null, "sem pesagens".
--    d) alertas: alimentação (2.01) < 2% do direto; animais comprados sem valor; despesas sem atividade.
-- 2. erp_pec_simulacao_compra: simulações salvas (entradas e resultado em jsonb), RLS por empresa.
-- 3. fn_agro_simulacao_salvar / _listar (paginada) / _excluir — leitura nunca solta (PostgREST corta em 1.000 linhas).
-- 4. "?" (RD-95) de cada campo, indicador e ação (agro.mercado.*) e o registro da tela em system_screens.
--
-- Prova (Umuarama, só leitura, 12/2025–11/2026): direto R$ 366.017,13; administrativo R$ 541.374,72; carga 24/06/2026;
-- rebanho médio 765,8; R$ 1,31 e R$ 3,25 por cabeça por dia; bezerro R$ 18,80/kg (70 vendas, 197 kg); matriz R$ 13,62/kg
-- (47 vendas, 483 kg).
--
-- Guarda: fn__guarda_empresa em toda RPC (quem não é da empresa recebe 42501). EXECUTE só para authenticated.
-- Leitura em agregação única por bloco (sem função por linha), período curto: seguro para rodar em produção.

-- ───────────────────────────── 1) Base do simulador ─────────────────────────────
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
  SELECT t.direto, t.adm, t.compra, t.multas, t.invest, t.distrib, t.alim, t.sem_ativ_n, t.sem_ativ_v,
         (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'codigo', pc.cat, 'descricao', COALESCE(d.descricao, 'Sem descrição no plano de contas'),
                    'classe', pc.classe, 'total', round(pc.total, 2), 'lancamentos', pc.n)
                  ORDER BY pc.cat), '[]'::jsonb)
            FROM porcat pc LEFT JOIN desc_cat d ON d.codigo = pc.cat)
    INTO v_direto, v_adm, v_compra, v_multas, v_invest, v_distrib, v_alim, v_sem_ativ_n, v_sem_ativ_v, v_cats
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
  ), an AS (
    SELECT a.id, a.data_saida,
           CASE WHEN v_carga IS NOT NULL AND a.origem = 'nascido' AND a.data_entrada = v_carga
                THEN LEAST(a.data_entrada, v_ini) ELSE a.data_entrada END AS entrada,
           (v_carga IS NOT NULL AND a.origem = 'nascido' AND a.data_entrada = v_carga AND v_carga > v_ini) AS estimado
      FROM erp_pec_animal a
     WHERE a.company_id = p_company_id
  ), cont AS (
    SELECT m.fim, count(an.id) AS cabecas, count(an.id) FILTER (WHERE an.estimado AND m.fim < v_carga) AS estimadas
      FROM meses m
      LEFT JOIN an ON an.entrada <= m.fim AND (an.data_saida IS NULL OR an.data_saida > m.fim)
     GROUP BY m.fim
  )
  SELECT avg(cabecas),
         jsonb_agg(jsonb_build_object('mes', to_char(fim, 'YYYY-MM'), 'fim', fim, 'cabecas', cabecas, 'estimadas', estimadas) ORDER BY fim),
         COALESCE(sum(estimadas), 0)
    INTO v_rebanho, v_serie, v_estimadas
    FROM cont;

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
      'categorias', COALESCE(v_cats, '[]'::jsonb)),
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

-- ───────────────────────────── 2) Simulações salvas ─────────────────────────────
CREATE TABLE IF NOT EXISTS public.erp_pec_simulacao_compra (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  criado_por  uuid NULL DEFAULT auth.uid(),
  categoria   text NULL,
  fornecedor  text NULL,
  observacao  text NULL,
  entradas    jsonb NOT NULL,
  resultado   jsonb NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS erp_pec_simulacao_compra_empresa_idx ON public.erp_pec_simulacao_compra (company_id, criado_em DESC);

ALTER TABLE public.erp_pec_simulacao_compra ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS erp_pec_simulacao_compra_ler ON public.erp_pec_simulacao_compra;
CREATE POLICY erp_pec_simulacao_compra_ler ON public.erp_pec_simulacao_compra FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));
DROP POLICY IF EXISTS erp_pec_simulacao_compra_incluir ON public.erp_pec_simulacao_compra;
CREATE POLICY erp_pec_simulacao_compra_incluir ON public.erp_pec_simulacao_compra FOR INSERT TO authenticated
  WITH CHECK (company_id IN (SELECT public.get_user_company_ids()));
DROP POLICY IF EXISTS erp_pec_simulacao_compra_excluir ON public.erp_pec_simulacao_compra;
CREATE POLICY erp_pec_simulacao_compra_excluir ON public.erp_pec_simulacao_compra FOR DELETE TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));
REVOKE ALL ON public.erp_pec_simulacao_compra FROM anon, PUBLIC;
REVOKE ALL ON public.erp_pec_simulacao_compra FROM authenticated;
GRANT SELECT, INSERT, DELETE ON public.erp_pec_simulacao_compra TO authenticated;

-- ───────────────────────────── 3) RPCs das simulações ─────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agro_simulacao_salvar(
  p_company_id uuid, p_entradas jsonb, p_resultado jsonb, p_fornecedor text DEFAULT NULL, p_observacao text DEFAULT NULL)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_entradas IS NULL OR jsonb_typeof(p_entradas) <> 'object' OR p_resultado IS NULL OR jsonb_typeof(p_resultado) <> 'object' THEN
    RAISE EXCEPTION 'Simulação incompleta: calcule antes de salvar.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO erp_pec_simulacao_compra (company_id, criado_por, categoria, fornecedor, observacao, entradas, resultado)
  VALUES (p_company_id, auth.uid(), NULLIF(btrim(p_entradas->>'categoria'), ''),
          NULLIF(btrim(p_fornecedor), ''), NULLIF(btrim(p_observacao), ''), p_entradas, p_resultado)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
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
           'id', s.id, 'categoria', s.categoria, 'fornecedor', s.fornecedor, 'observacao', s.observacao,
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

CREATE OR REPLACE FUNCTION public.fn_agro_simulacao_excluir(p_company_id uuid, p_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_n integer;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  DELETE FROM erp_pec_simulacao_compra WHERE id = p_id AND company_id = p_company_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', v_n > 0, 'excluidas', v_n);
END
$function$;

REVOKE ALL ON FUNCTION public.fn_agro_simulacao_salvar(uuid, jsonb, jsonb, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_agro_simulacao_listar(uuid, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_agro_simulacao_excluir(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agro_simulacao_salvar(uuid, jsonb, jsonb, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_agro_simulacao_listar(uuid, integer, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_agro_simulacao_excluir(uuid, uuid) TO authenticated, service_role;

-- ───────────────────────────── 4) Ajuda de campo "?" (RD-95) e registro da tela ─────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/agro/mercado', 'Simulador de compra', 'agro', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('agro.mercado.tela', 1, 'Simulador de compra',
    'Preencha o lote que está sendo oferecido (categoria, peso, preço) e as premissas da engorda. O custo e o preço de venda já vêm do seu financeiro e das suas vendas.',
    'Mostra o preço máximo que você pode pagar por kg e por cabeça para ter a margem que deseja, antes de fechar o negócio.',
    'Bezerro de 200 kg a R$ 18,80/kg, vendido com 450 kg a R$ 13,62/kg: o preço máximo para 10% de margem é R$ 22,94/kg.',
    'Usar o resultado sem conferir o quadro "De onde vêm os números": se o financeiro estiver incompleto, o custo por dia sai baixo.'),
  ('agro.mercado.periodo', 2, 'Período da base',
    'Quantos meses fechados para trás o sistema usa para medir custo, vendas e ganho de peso.',
    'Define a janela do custo por cabeça por dia, do preço de venda de referência e do GMD medido.',
    '12 meses em dezembro de 2026 = de 01/12/2025 a 30/11/2026.',
    'Escolher poucos meses numa fazenda com despesa sazonal: o custo por dia oscila. Prefira 12 meses.'),
  ('agro.mercado.categoria', 3, 'Categoria',
    'A categoria dos animais oferecidos (bezerro, garrote, boi magro, novilha...).',
    'Puxa o preço de venda de referência e o GMD medido dessa categoria.',
    'Bezerro desmamado = "bezerro".',
    'Escolher a categoria de venda em vez da de compra: aqui é o que você está comprando.'),
  ('agro.mercado.peso_compra', 4, 'Peso de compra (kg)',
    'Peso médio por cabeça do lote oferecido, em kg vivo.',
    'Base do preço por cabeça e do número de dias até o peso de venda.',
    '200 kg por cabeça.',
    'Informar o peso total do lote: aqui é por cabeça.'),
  ('agro.mercado.preco_pedido', 5, 'Preço pedido',
    'Quanto o vendedor está pedindo, em R$ por kg ou em R$ por cabeça (use a troca ao lado).',
    'É comparado com o preço máximo para dar o veredito da negociação.',
    'R$ 18,80/kg = R$ 3.760,00 por cabeça de 200 kg.',
    'Digitar o preço por cabeça com a troca em R$/kg: o veredito fica absurdo.'),
  ('agro.mercado.preco_unidade', 6, 'R$/kg ou R$/cabeça',
    'Diga em que unidade o preço pedido foi informado.',
    'Converte o preço pedido para R$/kg usando o peso de compra.',
    'Oferta "R$ 3.760 a cabeça" com 200 kg = R$ 18,80/kg.',
    'Trocar a unidade sem trocar o número digitado.'),
  ('agro.mercado.frete', 7, 'Frete por cabeça',
    'Custo do transporte de cada animal até a fazenda, em R$ por cabeça.',
    'Entra na compra e reduz o preço máximo que você pode pagar.',
    'R$ 45,00 por cabeça.',
    'Lançar o frete do caminhão inteiro: divida pelo número de cabeças.'),
  ('agro.mercado.comissao', 8, 'Comissão (%)',
    'Percentual de comissão do corretor sobre o valor da compra.',
    'Aumenta o custo de compra: compra = peso × preço × (1 + comissão) + frete.',
    '3% de corretagem.',
    'Digitar 0,03 em vez de 3: aqui o número é em percentual.'),
  ('agro.mercado.gmd', 9, 'GMD (kg/dia)',
    'Ganho médio diário de peso esperado por cabeça. Vem medido das suas pesagens; sem pesagens, é obrigatório informar e aparece como "estimado".',
    'Define quantos dias o animal fica na fazenda até o peso de venda: dias = (peso de venda − peso de compra) / GMD.',
    '0,45 kg/dia em pasto com suplementação mineral.',
    'Usar o GMD de confinamento numa engorda a pasto: os dias caem e o preço máximo fica alto demais.'),
  ('agro.mercado.custo_dia', 10, 'Custo por cabeça por dia',
    'Quanto custa manter uma cabeça por dia. Escolha "só direto" ou "direto + administrativo" (valores do seu financeiro) ou digite outro.',
    'Multiplica os dias para dar a manutenção: manutenção = dias × custo por dia.',
    'R$ 1,57 só direto; R$ 4,65 direto + administrativo.',
    'Ignorar o administrativo numa decisão de longo prazo: a fazenda paga essas contas também.'),
  ('agro.mercado.custo_modo', 11, 'Só direto ou direto + administrativo',
    'Escolha qual custo do financeiro usar no cálculo.',
    'Só direto = grupo 2 sem compra de animais; direto + administrativo soma o grupo 4 sem multas. Investimentos e distribuição ficam fora.',
    '"Direto + administrativo" para saber se o negócio paga toda a estrutura.',
    'Achar que o botão muda o financeiro: ele só escolhe qual número entra na simulação.'),
  ('agro.mercado.mortalidade', 12, 'Mortalidade (%)',
    'Percentual esperado de perdas do lote até a venda.',
    'Reduz a receita: receita = peso de venda × preço de venda × (1 − mortalidade).',
    '2% em recria a pasto.',
    'Deixar zero: toda engorda tem perda, mesmo pequena.'),
  ('agro.mercado.peso_venda', 13, 'Peso de venda (kg)',
    'Peso por cabeça com que você pretende vender.',
    'Define a receita e os dias de permanência.',
    '450 kg por cabeça.',
    'Informar um peso menor que o de compra.'),
  ('agro.mercado.preco_venda', 14, 'Preço de venda (R$/kg)',
    'Preço por kg que você espera receber. Vem da média das suas vendas da categoria; pode ser alterado.',
    'Define a receita do lote e, com ela, o preço máximo de compra.',
    'R$ 13,62/kg, média ponderada das vendas de matrizes.',
    'Usar o preço de hoje para uma venda daqui a 18 meses sem pensar no ciclo.'),
  ('agro.mercado.margem_desejada', 15, 'Margem desejada (%)',
    'Quanto você quer ganhar sobre o valor investido (compra + manutenção).',
    'O preço máximo é o maior preço de compra que ainda entrega essa margem.',
    '10% sobre o investido.',
    'Confundir com margem sobre a venda: aqui é sobre o investido.'),
  ('agro.mercado.preco_maximo', 16, 'Preço máximo de compra',
    'Indicador calculado: não precisa preencher.',
    'É o teto da negociação: pagar até esse preço garante a margem desejada com as premissas informadas.',
    'R$ 22,94/kg ou R$ 4.588 por cabeça de 200 kg.',
    'Pagar o máximo com GMD estimado otimista: confira a tabela de sensibilidade.'),
  ('agro.mercado.veredito', 17, 'Veredito',
    'Indicador calculado: compara o preço pedido com o preço máximo e com o equilíbrio.',
    'Diz se o negócio atinge a margem, só se paga ou dá prejuízo, e até quanto negociar.',
    '"Dá prejuízo: negocie até R$ 22,94/kg".',
    'Ler o veredito sem olhar o equilíbrio: entre os dois, o negócio se paga mas não dá a margem.'),
  ('agro.mercado.dias', 18, 'Dias e meses',
    'Indicador calculado: tempo até o peso de venda.',
    'dias = (peso de venda − peso de compra) / GMD; quanto mais dias, mais manutenção.',
    '(450 − 200) / 0,45 = 556 dias, cerca de 18 meses.',
    'Esquecer que o GMD muda por época do ano: use a média do ciclo.'),
  ('agro.mercado.manutencao', 19, 'Manutenção',
    'Indicador calculado: custo de manter a cabeça até a venda.',
    'manutenção = dias × custo por cabeça por dia.',
    '556 dias × R$ 1,57 = R$ 872 por cabeça.',
    'Somar a compra aqui: a compra entra no investido, não na manutenção.'),
  ('agro.mercado.investido', 20, 'Investido',
    'Indicador calculado: compra + manutenção, por cabeça.',
    'É a base da margem: margem = resultado / investido.',
    'R$ 3.760 de compra + R$ 872 de manutenção = R$ 4.632.',
    'Esquecer a comissão e o frete, que já estão na compra.'),
  ('agro.mercado.receita', 21, 'Receita',
    'Indicador calculado: o que a venda deve render por cabeça comprada, já descontada a mortalidade.',
    'receita = peso de venda × preço de venda × (1 − mortalidade).',
    '450 × R$ 13,62 × 0,98 = R$ 6.006.',
    'Esperar a receita cheia: a mortalidade já foi descontada.'),
  ('agro.mercado.resultado', 22, 'Resultado',
    'Indicador calculado: receita − investido, em R$ por cabeça e em % do investido.',
    'Mostra quanto o negócio deixa ao preço pedido.',
    'R$ 1.374 por cabeça, 29,7% sobre o investido.',
    'Comparar com a margem desejada sem olhar a sensibilidade.'),
  ('agro.mercado.equilibrio', 23, 'Equilíbrio',
    'Indicador calculado: o preço de compra em que o resultado é zero.',
    'Acima dele o negócio dá prejuízo.',
    'R$ 25,67/kg no cenário de exemplo.',
    'Negociar até o equilíbrio achando que ainda ganha: ali o lucro é zero.'),
  ('agro.mercado.sensibilidade', 24, 'Tabela de sensibilidade',
    'Indicador calculado: o preço máximo de compra para GMD de 80% a 120% e preço de venda de 90% a 110% do informado.',
    'Mostra o risco: se o ganho de peso ou o preço de venda vierem piores, até quanto valia pagar.',
    'Com GMD 20% menor, o preço máximo cai de R$ 22,94 para R$ 20,21/kg.',
    'Olhar só a célula do meio (o cenário atual, em destaque).'),
  ('agro.mercado.origem', 25, 'De onde vêm os números',
    'Quadro de consulta: categorias do financeiro, totais, rebanho médio e alertas usados no cálculo.',
    'Prova a origem do custo por dia e do preço de venda, sem caixa-preta.',
    'Grupo 2 (custo da pecuária) sem 2.06, grupo 4 sem multas; rebanho médio de 424 cabeças.',
    'Ignorar os alertas: alimentação fora do financeiro deixa o custo por dia baixo demais.'),
  ('agro.mercado.rebanho_medio', 26, 'Rebanho médio',
    'Indicador calculado: média das cabeças ativas no último dia de cada mês do período.',
    'Divide o custo do período: custo por dia = custo / (rebanho médio × dias).',
    '424 cabeças em 12 meses.',
    'Cadastrar os animais antigos com a data de hoje como entrada: o rebanho dos meses anteriores fica baixo e o custo por dia sobe.'),
  ('agro.mercado.alertas', 27, 'Alertas',
    'Avisos automáticos sobre a qualidade da base.',
    'Apontam o que pode distorcer o custo: alimentação abaixo de 2% do direto, compras sem valor, despesas sem atividade.',
    '"alimentação/sal mineral possivelmente fora do financeiro".',
    'Seguir com a compra sem corrigir o lançamento apontado.'),
  ('agro.mercado.fornecedor', 28, 'Fornecedor',
    'Quem está vendendo o lote (opcional).',
    'Identifica a simulação na lista de salvas.',
    'Fazenda Santa Rita.',
    'Deixar em branco quando há várias ofertas do mesmo dia.'),
  ('agro.mercado.observacao', 29, 'Observação',
    'Anotação livre sobre a oferta (opcional).',
    'Guarda o contexto da negociação junto com os números.',
    'Lote de 80 cabeças, entrega em 15 dias.',
    'Escrever premissas que já estão nos campos.'),
  ('agro.mercado.salvar', 30, 'Salvar simulação',
    'Grava as entradas e o resultado desta simulação na lista da empresa.',
    'Permite comparar ofertas e reabrir depois.',
    'Salvar cada oferta recebida na semana.',
    'Salvar antes de conferir os campos com o selo "estimado".'),
  ('agro.mercado.salvas', 31, 'Simulações salvas',
    'Lista das simulações gravadas pela empresa, da mais recente para a mais antiga.',
    'Reabra para revisar, duplique para testar outra oferta ou exclua o que não serve.',
    '3 simulações do mesmo fornecedor com preços diferentes.',
    'Editar a salva achando que ela muda: reabrir carrega os números, e salvar cria outra.'),
  ('agro.mercado.reabrir', 32, 'Reabrir',
    'Carrega as entradas da simulação salva no simulador.',
    'Revisa o cálculo com as mesmas premissas.',
    'Reabrir a oferta de ontem para ajustar o frete.',
    'Esperar que o custo do financeiro seja o de hoje: a salva guarda o valor usado na época.'),
  ('agro.mercado.duplicar', 33, 'Duplicar',
    'Grava uma cópia da simulação salva.',
    'Testa outra oferta a partir das mesmas premissas sem perder a original.',
    'Duplicar e trocar só o preço pedido.',
    'Duplicar várias vezes sem trocar nada.'),
  ('agro.mercado.excluir', 34, 'Excluir',
    'Remove a simulação salva da lista.',
    'Mantém a lista só com as ofertas que importam.',
    'Excluir uma oferta que o vendedor retirou.',
    'Excluir achando que desfaz uma compra: a simulação não gera lançamento.'),
  ('agro.mercado.exportar', 35, 'Exportar Excel',
    'Baixa uma planilha com as entradas, os resultados e a tabela de sensibilidade.',
    'Leva a simulação para o sócio, o banco ou o corretor.',
    'Arquivo simulacao-compra-bezerro.xlsx.',
    'Exportar antes de preencher os campos obrigatórios.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave AND a.rota = '/dashboard/agro/mercado'
);

INSERT INTO public.system_screens (id, rota, area, titulo, descricao_funcional, estado_real, prioridade_monitoramento, views_consumidas, rpcs_chamadas, auditavel_robo)
SELECT 'dashboard.agro_mercado', '/dashboard/agro/mercado', 'agro',
       'Agro · Compra e venda › Simulador de compra',
       'Simula a compra de um lote de gado: preço máximo por kg e por cabeça para a margem desejada, veredito, equilíbrio e sensibilidade (GMD × preço de venda). Base lida do financeiro da GE e do rebanho por fn_agro_simulador_base; simulações salvas em erp_pec_simulacao_compra.',
       'pronto', 'alta',
       ARRAY['erp_pagar','erp_plano_contas','erp_pec_animal','erp_pec_movimentacao','erp_pec_pesagem','erp_pec_simulacao_compra']::text[],
       ARRAY['fn_ajuda_campo_listar','fn_agro_simulador_base','fn_agro_simulacao_salvar','fn_agro_simulacao_listar','fn_agro_simulacao_excluir']::text[],
       true
WHERE NOT EXISTS (SELECT 1 FROM public.system_screens s WHERE s.rota = '/dashboard/agro/mercado');
