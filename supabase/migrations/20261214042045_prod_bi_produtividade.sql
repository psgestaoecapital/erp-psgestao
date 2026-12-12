-- Produção · P5 do épico do CEO (07/12): BI DE PRODUTIVIDADE E OCIOSIDADE.
-- Depende de: 20261209190045 (P1, passos) e 20261209190245 (P3, custo/hora pela folha).
-- Uma função base por período (fn_bi_produtividade_base), no molde do fn_bi_comercial_base: toda a conta no banco,
-- só agregados, sem nome de pessoa. Por passo (o posto que o usuário vê) e por mês:
--   capacidade (h)  = pessoas do passo × horas pagas por pessoa do cargo no mês (retrato da folha; sem folha, 220 h "estimado");
--                     passo "a medir" fica de fora (contado à parte)
--   carga (h)       = peças do mês × segundos por peça × pessoas ÷ 3600   (passagem e "a medir" não carregam)
--   ociosidade      = capacidade − carga  (h, e R$ pelo custo/hora do cargo no mês)
--   utilização      = carga ÷ capacidade
--   gargalo da linha = o passo com o MAIOR ciclo (s por peça) da origem → fluxo máximo = 3600 ÷ ciclo (peças/h)
--   perda de balanceamento = Σ (ciclo do gargalo − ciclo do passo) × pessoas × peças ÷ 3600
-- Peças: passo COMUM usa as peças de ENTRADA da origem; passo PRÓPRIO usa as peças de SAÍDA do produto, repartidas
-- entre as origens do produto pela entrada de cada uma no mês. Fonte: prod_volume_mes — informado à mão, ou importado
-- todo dia do sistema de produção (saída: desossa, só a ÚLTIMA foto de cada documento; entrada: entrada na desossa).
-- Níveis: planta → sala → linha (origem) → produto → passo. O nível pessoa fica para o ponto (só RH).
-- "Interpretar com IA": a tela manda só o resumo agregado; o pedido fica registrado (quem, quando, o resumo e a resposta).
-- ADITIVA: 2 tabelas novas, funções novas com guarda; o card "Produtividade" do hub de BI passa a abrir esta tela.

-- ============================================================================================================
-- 1) Estrutura
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS public.prod_volume_mes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id       uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  produto_id     uuid NOT NULL REFERENCES public.prod_produto(id) ON DELETE CASCADE,
  competencia    date NOT NULL CHECK (competencia = date_trunc('month', competencia)::date),
  tipo           text NOT NULL CHECK (tipo IN ('entrada','saida')),
  pecas          numeric NOT NULL CHECK (pecas >= 0),
  fonte          text NOT NULL DEFAULT 'manual' CHECK (fonte IN ('manual','importado','conector')),
  atualizado_por uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_prod_volume_mes UNIQUE (company_id, plant_id, produto_id, competencia, tipo)
);
ALTER TABLE public.prod_volume_mes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_volume_mes FROM PUBLIC, anon;
GRANT SELECT ON public.prod_volume_mes TO authenticated;
DROP POLICY IF EXISTS prod_volume_mes_sel ON public.prod_volume_mes;
CREATE POLICY prod_volume_mes_sel ON public.prod_volume_mes FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

CREATE TABLE IF NOT EXISTS public.prod_bi_ia_pedido (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id     uuid REFERENCES public.industrial_plants(id) ON DELETE SET NULL,
  pedido_por   uuid,
  pedido_em    timestamptz NOT NULL DEFAULT now(),
  mes_ini      date,
  mes_fim      date,
  resumo       jsonb NOT NULL,
  resposta     jsonb,
  modelo       text
);
CREATE INDEX IF NOT EXISTS ix_prod_bi_ia_pedido_emp ON public.prod_bi_ia_pedido (company_id, pedido_em DESC);
ALTER TABLE public.prod_bi_ia_pedido ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_bi_ia_pedido FROM PUBLIC, anon;
GRANT SELECT ON public.prod_bi_ia_pedido TO authenticated;
DROP POLICY IF EXISTS prod_bi_ia_pedido_sel ON public.prod_bi_ia_pedido;
CREATE POLICY prod_bi_ia_pedido_sel ON public.prod_bi_ia_pedido FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

-- ============================================================================================================
-- 2) Volumes por produto e mês do sistema de produção (internas; sem EXECUTE para usuário)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION public.fn__prod_volumes_atak(p_company_id uuid, p_plant_id uuid, p_ini date, p_fim date)
 RETURNS TABLE (produto_id uuid, mes date, entrada numeric, saida numeric)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  WITH prods AS (
    SELECT DISTINCT x.id FROM prod_passo pa, LATERAL (VALUES (pa.origem_produto_id), (pa.produto_id)) x(id)
     WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL AND x.id IS NOT NULL),
  codes AS (
    SELECT p.id AS produto_id, btrim(p.chave_externa) AS codigo FROM prod_produto p JOIN prods ON prods.id = p.id
     WHERE NULLIF(btrim(p.chave_externa), '') IS NOT NULL
    UNION
    SELECT ce.produto_id, btrim(ce.codigo) FROM prod_produto_codigo_externo ce JOIN prods ON prods.id = ce.produto_id WHERE ce.ativo),
  arr AS (SELECT COALESCE(array_agg(DISTINCT codigo), ARRAY[]::text[]) AS a FROM codes),
  -- saída do produto: desossa, só a última foto de cada documento (a fonte guarda fotos acumuladas)
  sai_doc AS (
    SELECT DISTINCT ON (f.raw->>'CHAVE_FATO', f.raw->>'COD_PRODUTO')
           f.raw->>'COD_PRODUTO' AS cod, left(f.raw->>'DATA_ESTOQUE', 10)::date AS dia, (f.raw->>'QTDE_INTERNA')::numeric AS pc
      FROM ind_atak_fato f, arr
     WHERE f.company_id = p_company_id AND f.dominio = 'desossa_rendimento' AND f.raw->>'COD_TIPO_MV' = 'F621'
       AND f.raw->>'DATA_ESTOQUE' >= to_char(p_ini, 'YYYY-MM-DD') AND f.raw->>'DATA_ESTOQUE' < to_char(p_fim, 'YYYY-MM-DD')
       AND f.raw->>'COD_PRODUTO' = ANY (arr.a)
     ORDER BY f.raw->>'CHAVE_FATO', f.raw->>'COD_PRODUTO', (f.raw->>'QTDE_PRI')::numeric DESC, f.imported_at DESC),
  sai AS (SELECT c.produto_id, date_trunc('month', d.dia)::date AS mes, sum(d.pc) AS saida FROM sai_doc d JOIN codes c ON c.codigo = d.cod GROUP BY 1, 2),
  -- entrada da origem: produção, entrada na desossa (peças)
  ent_reg AS (
    SELECT f.raw->>'COD_PRODUTO' AS cod, left(f.raw->>'DATA_ESTOQUE', 10)::date AS dia, (f.raw->>'QTDE_UN')::numeric AS un
      FROM ind_atak_fato f, arr
     WHERE f.company_id = p_company_id AND f.dominio = 'producao_frigorifico' AND f.raw->>'COD_TIPO_MV' = 'F630' AND f.raw->>'PERFIL_TMV' = 'PCP0301'
       AND f.raw->>'DATA_ESTOQUE' >= to_char(p_ini, 'YYYY-MM-DD') AND f.raw->>'DATA_ESTOQUE' < to_char(p_fim, 'YYYY-MM-DD')
       AND f.raw->>'COD_PRODUTO' = ANY (arr.a)),
  ent AS (SELECT c.produto_id, date_trunc('month', d.dia)::date AS mes, sum(d.un) AS entrada FROM ent_reg d JOIN codes c ON c.codigo = d.cod GROUP BY 1, 2),
  k AS (SELECT e.produto_id, e.mes FROM ent e UNION SELECT s.produto_id, s.mes FROM sai s)
  SELECT k.produto_id, k.mes, e.entrada, s.saida
    FROM k LEFT JOIN ent e ON e.produto_id = k.produto_id AND e.mes = k.mes
           LEFT JOIN sai s ON s.produto_id = k.produto_id AND s.mes = k.mes;
$fn$;
REVOKE ALL ON FUNCTION public.fn__prod_volumes_atak(uuid, uuid, date, date) FROM PUBLIC, anon, authenticated;

-- 2.1) Traz os volumes do sistema de produção para prod_volume_mes (fonte 'importado'); o informado à mão ('manual')
--      nunca é sobrescrito. O BI lê só prod_volume_mes: rápido, sem varrer o histórico do sistema a cada clique.
CREATE OR REPLACE FUNCTION public.fn__prod_volumes_importar(p_company_id uuid, p_plant_id uuid, p_ini date, p_fim date)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE n int;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);  -- sem sessão (rotina diária) passa; com sessão, só a empresa do usuário
  WITH a AS (SELECT * FROM public.fn__prod_volumes_atak(p_company_id, p_plant_id, p_ini, p_fim)),
  t AS (SELECT a.produto_id, a.mes, 'entrada'::text AS tipo, a.entrada AS pecas FROM a WHERE a.entrada IS NOT NULL
        UNION ALL SELECT a.produto_id, a.mes, 'saida', a.saida FROM a WHERE a.saida IS NOT NULL)
  INSERT INTO prod_volume_mes (company_id, plant_id, produto_id, competencia, tipo, pecas, fonte, atualizado_por)
  SELECT p_company_id, p_plant_id, t.produto_id, t.mes, t.tipo, t.pecas, 'importado', auth.uid() FROM t
  ON CONFLICT (company_id, plant_id, produto_id, competencia, tipo) DO UPDATE
     SET pecas = EXCLUDED.pecas, updated_at = now(), atualizado_por = EXCLUDED.atualizado_por
   WHERE prod_volume_mes.fonte <> 'manual' AND prod_volume_mes.pecas IS DISTINCT FROM EXCLUDED.pecas;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $fn$;
REVOKE ALL ON FUNCTION public.fn__prod_volumes_importar(uuid, uuid, date, date) FROM PUBLIC, anon, authenticated;

-- 2.2) Rotina diária: plantas com passos montados. Primeira vez: 12 meses; depois: mês atual e anterior.
CREATE OR REPLACE FUNCTION public.fn__prod_volumes_rotina()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE r record; v_ini date; n int := 0;
BEGIN
  FOR r IN SELECT DISTINCT pa.company_id, pa.plant_id FROM prod_passo pa WHERE pa.excluido_em IS NULL LOOP
    v_ini := CASE WHEN EXISTS (SELECT 1 FROM prod_volume_mes v WHERE v.company_id = r.company_id AND v.plant_id = r.plant_id AND v.fonte = 'importado')
                  THEN (date_trunc('month', current_date) - interval '1 month')::date
                  ELSE (date_trunc('month', current_date) - interval '12 months')::date END;
    BEGIN
      n := n + public.fn__prod_volumes_importar(r.company_id, r.plant_id, v_ini, (date_trunc('month', current_date) + interval '1 month')::date);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'volumes da produção: empresa % planta %: %', r.company_id, r.plant_id, SQLERRM;
    END;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'linhas', n);
END $fn$;
REVOKE ALL ON FUNCTION public.fn__prod_volumes_rotina() FROM PUBLIC, anon, authenticated;

-- ============================================================================================================
-- 3) Função base do BI (guarda de planta). Período em meses: p_mes_ini..p_mes_fim (padrão: último mês fechado).
--    Devolve também a série dos 12 meses que terminam em p_mes_fim.
-- ============================================================================================================
CREATE OR REPLACE FUNCTION public.fn_bi_produtividade_base(p_company_id uuid, p_plant_id uuid, p_mes_ini date DEFAULT NULL, p_mes_fim date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_fim date := date_trunc('month', COALESCE(p_mes_fim, (current_date - interval '1 month')::date))::date;
  v_ini date; v_serie_ini date; v_vol jsonb; v_ch jsonb; v_out jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  v_ini := date_trunc('month', COALESCE(p_mes_ini, v_fim))::date;
  IF v_ini > v_fim THEN RETURN jsonb_build_object('ok', false, 'erro', 'O mês inicial vem depois do final.'); END IF;
  IF v_ini < (v_fim - interval '23 months')::date THEN RETURN jsonb_build_object('ok', false, 'erro', 'Escolha no máximo 24 meses.'); END IF;
  v_serie_ini := LEAST(v_ini, (v_fim - interval '11 months')::date);

  -- volumes do período (prod_volume_mes: informado à mão ou importado do sistema de produção pela rotina diária)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('produto_id', v.produto_id, 'mes', v.competencia,
           'entrada', v.entrada, 'saida', v.saida, 'fonte', v.fonte)), '[]'::jsonb) INTO v_vol
    FROM (SELECT produto_id, competencia, max(pecas) FILTER (WHERE tipo = 'entrada') AS entrada, max(pecas) FILTER (WHERE tipo = 'saida') AS saida,
                 CASE WHEN bool_or(fonte = 'manual') THEN 'informado' ELSE 'producao' END AS fonte
            FROM prod_volume_mes
           WHERE company_id = p_company_id AND plant_id = p_plant_id AND competencia BETWEEN v_serie_ini AND v_fim
           GROUP BY produto_id, competencia) v;

  -- custo/hora e horas pagas por pessoa de cada cargo, mês a mês (retrato da folha; sem ele, 220 h estimadas)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('cargo_id', c.cargo_id, 'mes', m.mes,
           'ch', (public.fn__prod_cargo_custo_hora(p_company_id, p_plant_id, c.cargo_id, m.mes)->>'valor')::numeric,
           'h_pessoa', (SELECT round(k.horas_pagas / NULLIF(k.pessoas, 0), 2) FROM prod_cargo_custo_hora k
                         WHERE k.cargo_id = c.cargo_id AND k.fonte = 'folha' AND k.competencia = m.mes))), '[]'::jsonb) INTO v_ch
    FROM (SELECT DISTINCT pa.cargo_id FROM prod_passo pa
           WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL AND pa.cargo_id IS NOT NULL) c
    CROSS JOIN (SELECT generate_series(v_serie_ini, v_fim, interval '1 month')::date AS mes) m;

  WITH meses AS (SELECT generate_series(v_serie_ini, v_fim, interval '1 month')::date AS mes),
  vol AS (SELECT * FROM jsonb_to_recordset(v_vol) AS x(produto_id uuid, mes date, entrada numeric, saida numeric, fonte text)),
  chx AS (SELECT * FROM jsonb_to_recordset(v_ch) AS x(cargo_id uuid, mes date, ch numeric, h_pessoa numeric)),
  ps AS (
    SELECT pa.id, pa.nome, pa.ordem, pa.origem_produto_id, pa.produto_id, pa.cargo_id, pa.pessoas, pa.seg_por_peca AS ciclo, pa.passagem,
           mo.setor_id, COALESCE(st.nome, 'Sem sala') AS sala, op.codigo AS origem_codigo, op.nome AS origem_nome,
           pp.codigo AS produto_codigo, pp.nome AS produto_nome
      FROM prod_passo pa
      JOIN prod_produto op ON op.id = pa.origem_produto_id
      LEFT JOIN prod_produto pp ON pp.id = pa.produto_id
      LEFT JOIN prod_montagem_origem mo ON mo.company_id = pa.company_id AND mo.plant_id = pa.plant_id AND mo.origem_produto_id = pa.origem_produto_id
      LEFT JOIN prod_setor st ON st.id = mo.setor_id
     WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL
       AND (pa.produto_id IS NULL OR EXISTS (SELECT 1 FROM prod_estrutura e WHERE e.company_id = pa.company_id AND e.plant_id = pa.plant_id
                                               AND e.produto_id = pa.produto_id AND e.origem_produto_id = pa.origem_produto_id AND e.ativo))),
  orig_prod AS (SELECT DISTINCT produto_id, origem_produto_id FROM ps WHERE produto_id IS NOT NULL),
  share AS (
    SELECT op.produto_id, op.origem_produto_id, m.mes,
           CASE WHEN sum(COALESCE(ve.entrada, 0)) OVER w > 0 THEN COALESCE(ve.entrada, 0) / sum(COALESCE(ve.entrada, 0)) OVER w
                ELSE 1.0 / count(*) OVER w END AS fr
      FROM orig_prod op CROSS JOIN meses m
      LEFT JOIN vol ve ON ve.produto_id = op.origem_produto_id AND ve.mes = m.mes
    WINDOW w AS (PARTITION BY op.produto_id, m.mes)),
  pm AS (
    SELECT ps.*, m.mes,
           CASE WHEN ps.produto_id IS NULL THEN COALESCE(ve.entrada, 0) ELSE COALESCE(vs.saida, 0) * COALESCE(sh.fr, 1) END AS pecas,
           ch.ch, COALESCE(ch.h_pessoa, 220) AS h_pessoa, ch.h_pessoa IS NULL AS h_estimada
      FROM ps CROSS JOIN meses m
      LEFT JOIN vol ve ON ve.produto_id = ps.origem_produto_id AND ve.mes = m.mes
      LEFT JOIN vol vs ON vs.produto_id = ps.produto_id AND vs.mes = m.mes
      LEFT JOIN share sh ON sh.produto_id = ps.produto_id AND sh.origem_produto_id = ps.origem_produto_id AND sh.mes = m.mes
      LEFT JOIN chx ch ON ch.cargo_id = ps.cargo_id AND ch.mes = m.mes),
  calc AS (
    SELECT pm.*,
           (pm.passagem OR pm.pessoas = 0) AS sem_gente,
           -- passo "a medir" fica fora da capacidade: sem tempo, não dá para dizer quanto da hora dele é ociosa
           CASE WHEN pm.passagem OR pm.pessoas = 0 OR pm.ciclo IS NULL THEN 0 ELSE pm.pessoas * pm.h_pessoa END AS cap_h,
           CASE WHEN pm.passagem OR pm.pessoas = 0 OR pm.ciclo IS NULL THEN 0 ELSE pm.pecas * pm.ciclo * pm.pessoas / 3600.0 END AS carga_h,
           max(CASE WHEN NOT pm.passagem AND pm.pessoas > 0 THEN pm.ciclo END) OVER (PARTITION BY pm.origem_produto_id, pm.mes) AS ciclo_garg
      FROM pm),
  c2 AS (
    SELECT calc.*,
           CASE WHEN calc.sem_gente OR calc.ciclo IS NULL OR calc.ciclo_garg IS NULL THEN 0
                ELSE (calc.ciclo_garg - calc.ciclo) * calc.pessoas * calc.pecas / 3600.0 END AS perda_h
      FROM calc),
  per AS (SELECT * FROM c2 WHERE c2.mes BETWEEN v_ini AND v_fim),
  postos AS (
    SELECT p.id, max(p.nome) AS nome, max(p.ordem) AS ordem, max(p.sala) AS sala, max(p.setor_id::text) AS setor_id,
           max(p.origem_produto_id::text) AS origem_id, max(p.origem_codigo) AS origem_codigo, max(p.origem_nome) AS origem_nome,
           max(p.produto_id::text) AS produto_id, max(p.produto_codigo) AS produto_codigo, max(p.produto_nome) AS produto_nome,
           max(p.pessoas) AS pessoas, max(p.ciclo) AS ciclo, bool_or(p.passagem) AS passagem, max(p.cargo_id::text) AS cargo_id,
           sum(p.pecas) AS pecas, sum(p.cap_h) AS cap_h, sum(p.carga_h) AS carga_h, sum(p.perda_h) AS perda_h,
           sum((p.cap_h - p.carga_h) * COALESCE(p.ch, 0)) AS ocios_rs,
           bool_or(p.ch IS NULL AND NOT p.sem_gente) AS sem_custo_hora, bool_or(p.h_estimada AND NOT p.sem_gente) AS horas_estimadas,
           bool_or(NOT p.sem_gente AND p.ciclo IS NOT NULL AND p.ciclo = p.ciclo_garg AND p.mes = v_fim) AS gargalo
      FROM per p GROUP BY p.id),
  serie AS (
    SELECT c2.mes, sum(c2.cap_h) AS cap_h, sum(c2.carga_h) AS carga_h, sum(c2.perda_h) AS perda_h,
           sum((c2.cap_h - c2.carga_h) * COALESCE(c2.ch, 0)) AS ocios_rs
      FROM c2 GROUP BY c2.mes),
  linhas AS (
    SELECT p.origem_produto_id AS id, max(p.origem_codigo) AS codigo, max(p.origem_nome) AS nome, max(p.sala) AS sala,
           sum(p.cap_h) AS cap_h, sum(p.carga_h) AS carga_h, sum(p.perda_h) AS perda_h,
           max(p.ciclo_garg) FILTER (WHERE p.mes = v_fim) AS ciclo_garg,
           (SELECT sum(COALESCE(v.entrada, 0)) FROM vol v WHERE v.produto_id = p.origem_produto_id AND v.mes BETWEEN v_ini AND v_fim) AS pecas_entrada
      FROM per p GROUP BY p.origem_produto_id)
  SELECT jsonb_build_object(
    'ok', true, 'mes_ini', v_ini, 'mes_fim', v_fim,
    'kpis', (SELECT jsonb_build_object(
        'cap_h', round(COALESCE(sum(cap_h), 0), 1), 'carga_h', round(COALESCE(sum(carga_h), 0), 1),
        'ocios_h', round(COALESCE(sum(cap_h - carga_h), 0), 1), 'ocios_rs', round(COALESCE(sum(ocios_rs), 0), 2),
        'perda_h', round(COALESCE(sum(perda_h), 0), 1),
        'util_pct', CASE WHEN sum(cap_h) > 0 THEN round(100 * sum(carga_h) / sum(cap_h), 1) END,
        'pessoas', COALESCE(sum(pessoas) FILTER (WHERE NOT passagem AND ciclo IS NOT NULL), 0),
        'pessoas_a_medir', COALESCE(sum(pessoas) FILTER (WHERE NOT passagem AND ciclo IS NULL), 0), 'passos', count(*),
        'a_medir', count(*) FILTER (WHERE ciclo IS NULL AND NOT passagem),
        'horas_estimadas', COALESCE(bool_or(horas_estimadas), false), 'sem_custo_hora', COALESCE(bool_or(sem_custo_hora), false))
      FROM postos),
    'volume_fonte', (SELECT COALESCE(jsonb_agg(DISTINCT v.fonte), '[]'::jsonb) FROM vol v WHERE v.mes BETWEEN v_ini AND v_fim),
    'sem_volume', NOT EXISTS (SELECT 1 FROM vol v WHERE v.mes BETWEEN v_ini AND v_fim AND (COALESCE(v.entrada, 0) > 0 OR COALESCE(v.saida, 0) > 0)),
    'postos', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', id, 'nome', nome, 'ordem', ordem, 'sala', sala, 'setor_id', setor_id,
        'origem_id', origem_id, 'origem_codigo', origem_codigo, 'origem_nome', origem_nome,
        'produto_id', produto_id, 'produto_codigo', produto_codigo, 'produto_nome', produto_nome, 'comum', produto_id IS NULL,
        'pessoas', pessoas, 'ciclo', ciclo, 'passagem', passagem, 'a_medir', ciclo IS NULL AND NOT passagem,
        'pecas', round(pecas, 0), 'cap_h', round(cap_h, 2), 'carga_h', round(carga_h, 2), 'ocios_h', round(cap_h - carga_h, 2),
        'ocios_rs', round(ocios_rs, 2), 'perda_h', round(perda_h, 2),
        'util_pct', CASE WHEN cap_h > 0 THEN round(100 * carga_h / cap_h, 1) END,
        'fluxo_max_pc_h', CASE WHEN ciclo > 0 AND NOT passagem THEN round(3600.0 / ciclo, 1) END,
        'gargalo', COALESCE(gargalo, false), 'sem_custo_hora', sem_custo_hora, 'horas_estimadas', horas_estimadas)
        ORDER BY origem_codigo, (produto_id IS NOT NULL), produto_codigo, ordem), '[]'::jsonb) FROM postos),
    'linhas', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', l.id, 'codigo', l.codigo, 'nome', l.nome, 'sala', l.sala, 'pecas_entrada', round(COALESCE(l.pecas_entrada, 0), 0),
        'cap_h', round(l.cap_h, 1), 'carga_h', round(l.carga_h, 1), 'perda_h', round(l.perda_h, 1),
        'util_pct', CASE WHEN l.cap_h > 0 THEN round(100 * l.carga_h / l.cap_h, 1) END,
        'ciclo_gargalo', l.ciclo_garg, 'fluxo_max_pc_h', CASE WHEN l.ciclo_garg > 0 THEN round(3600.0 / l.ciclo_garg, 1) END,
        'gargalo', (SELECT p.nome FROM postos p WHERE p.origem_id = l.id::text AND p.gargalo ORDER BY p.ciclo DESC LIMIT 1))
        ORDER BY l.codigo), '[]'::jsonb) FROM linhas l),
    'serie', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'mes', s.mes, 'cap_h', round(s.cap_h, 1), 'carga_h', round(s.carga_h, 1), 'ocios_h', round(s.cap_h - s.carga_h, 1),
        'ocios_rs', round(s.ocios_rs, 2), 'perda_h', round(s.perda_h, 1),
        'util_pct', CASE WHEN s.cap_h > 0 THEN round(100 * s.carga_h / s.cap_h, 1) END) ORDER BY s.mes), '[]'::jsonb)
        FROM serie s WHERE s.mes >= (v_fim - interval '11 months')::date)
  ) INTO v_out;
  RETURN v_out;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_bi_produtividade_base(uuid, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_produtividade_base(uuid, uuid, date, date) TO authenticated, service_role;

-- 3.1) Volume do mês informado à mão (para quem não tem o sistema de produção ligado, ou para corrigir)
CREATE OR REPLACE FUNCTION public.fn_prod_volume_mes_salvar(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_competencia date, p_tipo text, p_pecas numeric)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_comp date := date_trunc('month', p_competencia)::date;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_tipo NOT IN ('entrada','saida') THEN RETURN jsonb_build_object('ok', false, 'erro', 'Tipo inválido: use entrada ou saída.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM prod_produto WHERE id = p_produto_id AND company_id = p_company_id AND plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Produto não encontrado nesta planta.'); END IF;
  IF p_pecas IS NULL THEN
    DELETE FROM prod_volume_mes WHERE company_id = p_company_id AND plant_id = p_plant_id AND produto_id = p_produto_id AND competencia = v_comp AND tipo = p_tipo;
    RETURN jsonb_build_object('ok', true, 'removido', true);
  END IF;
  IF p_pecas < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'A quantidade não pode ser negativa.'); END IF;
  INSERT INTO prod_volume_mes (company_id, plant_id, produto_id, competencia, tipo, pecas, fonte, atualizado_por)
  VALUES (p_company_id, p_plant_id, p_produto_id, v_comp, p_tipo, p_pecas, 'manual', auth.uid())
  ON CONFLICT (company_id, plant_id, produto_id, competencia, tipo) DO UPDATE
     SET pecas = EXCLUDED.pecas, fonte = 'manual', atualizado_por = auth.uid(), updated_at = now();
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_volume_mes_salvar(uuid, uuid, uuid, date, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_volume_mes_salvar(uuid, uuid, uuid, date, text, numeric) TO authenticated, service_role;

-- 3.15) Botão "Atualizar volumes": importa agora (12 meses na primeira vez; depois, mês atual e anterior)
CREATE OR REPLACE FUNCTION public.fn_prod_volume_atualizar(p_company_id uuid, p_plant_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_ini date; n int;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  v_ini := CASE WHEN EXISTS (SELECT 1 FROM prod_volume_mes v WHERE v.company_id = p_company_id AND v.plant_id = p_plant_id AND v.fonte = 'importado')
                THEN (date_trunc('month', current_date) - interval '1 month')::date
                ELSE (date_trunc('month', current_date) - interval '12 months')::date END;
  n := public.fn__prod_volumes_importar(p_company_id, p_plant_id, v_ini, (date_trunc('month', current_date) + interval '1 month')::date);
  RETURN jsonb_build_object('ok', true, 'linhas', n, 'desde', v_ini);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_volume_atualizar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_volume_atualizar(uuid, uuid) TO authenticated, service_role;

-- 3.2) Registro do "Interpretar com IA": quem pediu, quando, o resumo agregado enviado e a resposta
CREATE OR REPLACE FUNCTION public.fn_prod_bi_ia_registrar(p_company_id uuid, p_plant_id uuid, p_mes_ini date, p_mes_fim date,
  p_resumo jsonb, p_resposta jsonb, p_modelo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_id uuid;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_resumo IS NULL OR length(p_resumo::text) > 12000 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Resumo ausente ou grande demais.'); END IF;
  INSERT INTO prod_bi_ia_pedido (company_id, plant_id, pedido_por, mes_ini, mes_fim, resumo, resposta, modelo)
  VALUES (p_company_id, p_plant_id, auth.uid(), p_mes_ini, p_mes_fim, p_resumo, p_resposta, left(p_modelo, 60))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_bi_ia_registrar(uuid, uuid, date, date, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_bi_ia_registrar(uuid, uuid, date, date, jsonb, jsonb, text) TO authenticated, service_role;

-- Rotina diária dos volumes (04:50; nunca :00/:30)
DO $cronblk$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prod-volumes-diario') THEN PERFORM cron.unschedule('prod-volumes-diario'); END IF;
    PERFORM cron.schedule('prod-volumes-diario', '50 4 * * *', $cron$ SELECT public.fn__prod_volumes_rotina(); $cron$);
  END IF;
END $cronblk$;

-- ============================================================================================================
-- 4) Menu, tela, card do hub e "?" (RD-95)
-- ============================================================================================================
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups) VALUES
  ('producao_bi_produtividade', 'BI de Produtividade', '/dashboard/inteligencia/produtividade', 'industrial', 'producao', 'Gauge', 4, true, true, NULL, ARRAY[]::text[])
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('bi_produtividade', '/dashboard/inteligencia/produtividade', 'industria', 'BI de Produtividade e Ociosidade',
   'Capacidade (pessoas × horas pagas) × carga (peças × tempo padrão) por passo, com ociosidade em horas e R$, utilização, gargalo e fluxo máximo por linha, perda de balanceamento; níveis planta → sala → linha → produto → passo; mapa da sala, mapa de calor produto × passo, ranking de gargalos, cascata de horas e 12 meses; diagnóstico (riscos, oportunidades, ações) e "Interpretar com IA" só ao clicar, com registro de quem pediu.',
   'produtividade', 'pronto', 'alta',
   ARRAY['fn_bi_produtividade_base','fn_prod_bi_ia_registrar','fn_prod_volume_mes_salvar','fn_prod_volume_atualizar']::text[], true, NULL)
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional, modulo = EXCLUDED.modulo,
  estado_real = EXCLUDED.estado_real, prioridade_monitoramento = EXCLUDED.prioridade_monitoramento, rpcs_chamadas = EXCLUDED.rpcs_chamadas,
  auditavel_robo = EXCLUDED.auditavel_robo, motivo_nao_auditavel = EXCLUDED.motivo_nao_auditavel, atualizado_em = now();

-- o card "Produtividade" do hub de BI (catálogo global) passa a abrir o BI novo
UPDATE public.ind_bi_tema
   SET rota_detalhe = '/dashboard/inteligencia/produtividade', nome = 'Produtividade e ociosidade',
       subtitulo = 'Capacidade, carga, gargalo e ociosidade por passo'
 WHERE codigo = 'produtividade' AND rota_detalhe IS DISTINCT FROM '/dashboard/inteligencia/produtividade';

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'BI de Produtividade', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/inteligencia/produtividade', 'industria', 'publicado'
FROM (VALUES
  ('producao.bi.tela', 'BI de Produtividade', 'Mostra quanto da hora paga virou trabalho e onde a linha trava.', 'Achar ociosidade e gargalo com número, por sala, linha, produto e passo.', 'Desossa · nov/2026', 'Ler a ociosidade sem conferir se as horas e os volumes são reais ou estimados.', 1),
  ('producao.bi.planta', 'Planta', 'Escolha a planta.', 'Tudo na tela é desta planta.', 'Planta principal', 'Olhar a planta errada.', 2),
  ('producao.bi.mes', 'Mês', 'O último mês do período.', 'Os números do período terminam neste mês; a série mostra os 12 meses até ele.', 'nov/2026', 'Escolher o mês corrente, ainda incompleto.', 3),
  ('producao.bi.periodo', 'Período', 'Quantos meses somar (1, 3 ou 12).', 'Compara um mês com um trimestre ou um ano.', '3 meses', 'Comparar períodos de tamanhos diferentes.', 4),
  ('producao.bi.capacidade', 'Capacidade', 'Calculado: pessoas de cada passo × horas pagas por pessoa no mês.', 'É o tempo que a empresa pagou para os passos.', '1.320 h', 'Esquecer que sem folha a hora é estimada em 220 h por pessoa.', 5),
  ('producao.bi.carga', 'Carga', 'Calculado: peças × segundos por peça × pessoas ÷ 3600.', 'É o tempo que o volume do mês realmente pediu.', '940 h', 'Passos "a medir" não entram: meça para completar.', 6),
  ('producao.bi.ociosidade', 'Ociosidade', 'Calculado: capacidade − carga, em horas e em reais (custo/hora do cargo).', 'Mostra quanto se pagou sem trabalho medido.', '380 h · R$ 10.176', 'Ociosidade negativa: o passo está sobrecarregado ou o tempo padrão está alto.', 7),
  ('producao.bi.utilizacao', 'Utilização', 'Calculado: carga ÷ capacidade.', 'Abaixo de 70% há folga; acima de 100%, sobrecarga.', '71%', 'Comparar utilização com tempos ainda provisórios.', 8),
  ('producao.bi.gargalo', 'Gargalo', 'O passo de maior ciclo (segundos por peça) da linha.', 'Define o fluxo máximo da linha: 3600 ÷ ciclo.', 'Pistão 45 s → 80 peças/h', 'Achar que mais gente no passo errado aumenta o fluxo.', 9),
  ('producao.bi.perda', 'Perda de balanceamento', 'Calculado: soma de (ciclo do gargalo − ciclo do passo) × pessoas × peças.', 'Tempo que os passos rápidos esperam pelo gargalo.', '120 h', 'Confundir com ociosidade: aqui a espera é por desenho da linha.', 10),
  ('producao.bi.nivel', 'Nível', 'Clique numa sala, linha ou produto para descer; use o caminho no topo para voltar.', 'Do total da planta até o passo.', 'Planta › Desossa › 284', 'Procurar pessoa: esse nível é do ponto (RH).', 11),
  ('producao.bi.mapa_sala', 'Mapa da sala', 'Cada linha é uma origem; cada quadro, um passo na ordem da linha, com a cor da utilização.', 'Ver de uma vez onde sobra e onde falta gente.', 'Pistão escuro = muito usado', 'Ler cor sem passar o mouse para ver o número.', 12),
  ('producao.bi.calor', 'Mapa de calor produto × passo', 'Horas de carga de cada produto em cada passo.', 'Mostra que produto ocupa cada passo.', 'Coxão mole · Refile 8 h', 'Somar passos comuns em todos os produtos: eles são da origem.', 13),
  ('producao.bi.ranking', 'Ranking de gargalos', 'Os passos de maior ciclo, com o fluxo máximo de cada um.', 'Onde atacar primeiro.', '1º Pistão · 80 peças/h', 'Olhar o passo sem gente (passagem): ele não limita o fluxo.', 14),
  ('producao.bi.cascata', 'Cascata de horas', 'Das horas pagas até a ociosidade: carga, perda de balanceamento e o que sobra.', 'Separa o que é volume, desenho da linha e folga.', 'Pagas 1.320 → carga 940 → perda 120 → ociosas 260', 'Ler a sobra como "gente demais" sem olhar o volume.', 15),
  ('producao.bi.serie', 'Últimos 12 meses', 'A ociosidade de cada mês, em horas.', 'Ver se a folga é do mês ou de sempre.', 'jan–nov/2026', 'Comparar meses com volume informado e meses com volume do sistema.', 16),
  ('producao.bi.diagnostico', 'Diagnóstico', 'Riscos, oportunidades e ações tirados dos números da tela, por regra fixa.', 'Dá o próximo passo sem depender da IA.', 'Risco: pistão acima de 95%', 'Tratar ação como ordem: confira a premissa.', 17),
  ('producao.bi.ia', 'Interpretar com IA', 'Envia só os números agregados (sem nome de pessoa) e pede de 3 a 5 ações com ganho e premissa.', 'Uma segunda leitura, só quando você pede; fica registrado quem pediu e quando.', '3 ações com ganho em R$', 'Pedir sem volume do mês: a IA também não terá base.', 18),
  ('producao.bi.tabela', 'Tabela dos passos', 'Os números de cada passo do nível atual.', 'Conferir a conta passo a passo.', 'Refile · 2 pessoas · 10 s', 'Ordenar por ociosidade em horas e esquecer o custo/hora.', 19)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
