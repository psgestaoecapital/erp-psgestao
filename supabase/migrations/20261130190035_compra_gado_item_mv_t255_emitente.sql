-- P0 · Indústria › Inteligência › Recepção (Compra de animais) fora do ar + regra do T255 pelo EMITENTE.
-- Caixa do code-desenvolvedor-3: a6ee1071 (causa medida e correção) e 563cc1db (regra do T255). Um PR só para os dois.
--
-- CAUSA (RD-38, prova 28/11 15h e de novo 28/11 15h20 BRT, authenticated · FRIOESTE · 01/11–28/11):
--   fn_bi_compra_gado_painel estoura o statement_timeout dentro de fn_ind_compra_gado_item (statement 1), mesmo com o
--   índice parcial da #6418. A função lê o jsonb de ind_atak_fato a cada clique e o painel pede 14 meses de item só para
--   desenhar a série mensal.
--
-- CORREÇÃO (padrão do BI Comercial, RD-96 da caixa):
--   1) bi_compra_gado_item_mv — MV TIPADA (company_id, dia, tmv, documento, cf, produtor, cidade, uf, produto,
--      cod_unidade, serie, doc_len, qpri, qaux, qund, valor, prazo, transportador, status), índice (company_id, dia).
--      Lê só T231/T234/T255 de gado de abate/engorda (o índice parcial idx_ind_atak_compra_gado_item cobre o filtro).
--   2) bi_compra_gado_mes_mv — série mensal pré-agregada (mesma regra do item, mês a mês). O painel não recalcula mais
--      14 meses de item: lê o item só do período + período anterior e a série desta MV.
--   3) Refresh no fim do ciclo de ingestão do domínio compra_gado: mesmo gatilho do comercial (fn_atak_refresh_pendentes,
--      a cada 15 min, só quando ind_atak_status_resumo.atualizado_em do compra_gado mudou depois do último refresh).
--      Sem dado novo, não lê ind_atak_fato (lição do incidente de IO de 28/11).
--   4) Regra do T255 pelo EMITENTE (563cc1db):
--      • emitente PF (CPF_CGC com 11 dígitos — a série 910 de CPF é a NF-e do próprio produtor) NUNCA soma cabeça nem
--        valor: o lote é contado pela contra-nota T231. Se passar D+3 sem T231 do mesmo produtor (±3 dias), aparece como
--        PENDÊNCIA "nota do produtor sem contra-nota" (lista com "?"), não como compra.
--      • emitente PJ (CPF_CGC com 14 dígitos, qualquer série — 001/890) = compra PJ. Cabeças por COD_UNIDADE:
--        CB → QTDE_PRI; KG → QTDE_AUX quando dá 120–450 kg/cab, senão kg ÷ carcaça média (cabecas_estimadas);
--        UN → QTDE_UND (cabecas_estimadas até o frigorífico confirmar que UN = animal). kg só da linha em KG.
--      • Sai o filtro "QTDE_PRI > 10 = ajuste" e sai o ±3 dias como critério de compra (fica só na pendência).
--        Linha PJ com QTDE_PRI = 0 e VALOR > 0 (ajuste de valor): o valor entra, a cabeça não.
--   5) Abate do mesmo painel (fn_ind_abate_animal) ganha índice parcial por DATA_ABATE (item 0): 1ª chamada fria 6,3 s.
--   Esperado nov/26 (até 28/11): compra PJ ≈ 32 cab Três Curvas (16 KG + 16 CB) R$ 145.777 + 16 un Mercado/Rosani
--   R$ 36.659 + 1 Samiagro R$ 7.000; nenhuma nota série 910 (CPF) contando cabeça.
--
-- Não altera dado de cliente nem RLS de tabela existente. MVs sem acesso direto (só pelas portas com guarda).
SET LOCAL statement_timeout = '10min';
SET LOCAL lock_timeout = '60s';

-- 0) Abate do mesmo painel (fn_ind_abate_animal, card Compra × abate): filtra miudos_5quarto por DATA_ABATE, mas o único
--    índice que serve é (company_id, dominio) → lê as ~37 mil linhas jsonb do domínio a cada clique. Medido 28/11 na
--    1ª chamada do painel (cache frio): 6,3 s; quente: 0,1 s/mês e 0,45 s/12 meses. Mesmo remédio da #6418: índice
--    parcial casado com o filtro EXATO da função (só índice, zero mudança de função/número).
CREATE INDEX IF NOT EXISTS idx_ind_atak_abate_animal_data
  ON public.ind_atak_fato (company_id, (raw->>'DATA_ABATE'))
  WHERE dominio = 'miudos_5quarto'
    AND raw->>'COD_DOCTO' IN ('RAA', 'RAT');

-- 1) Item tipado -------------------------------------------------------------------------------------------------
CREATE MATERIALIZED VIEW IF NOT EXISTS public.bi_compra_gado_item_mv AS
  SELECT f.company_id,
         f.chave_fato,
         left(f.raw->>'DATA_MOVTO', 10)::date                                              AS dia,
         f.raw->>'COD_TIPO_MV'                                                             AS tmv,
         concat_ws('|', f.raw->>'COD_TIPO_MV', f.raw->>'NUM_DOCTO', f.raw->>'SERIE_SEQ')   AS documento,
         trim(f.raw->>'COD_CLI_FOR')                                                       AS cf,
         left(initcap(trim(coalesce(nullif(f.raw->>'APELIDO', ''), f.raw->>'NOME_CADASTRO'))), 40) AS produtor,
         coalesce(nullif(initcap(trim(f.raw->>'CIDADE')), ''), 'Sem cidade')               AS cidade,
         coalesce(nullif(upper(trim(f.raw->>'UF')), ''), 'Sem UF')                         AS uf,
         trim(f.raw->>'DESC_PRODUTO_EST')                                                  AS produto,
         CASE WHEN f.raw->>'DESC_PRODUTO_EST' ILIKE '%ENGORDA%' THEN 'reposicao' ELSE 'abate' END AS finalidade,
         CASE WHEN f.raw->>'DESC_PRODUTO_EST' ILIKE 'FEMEA%' OR f.raw->>'DESC_PRODUTO_EST' ILIKE 'VACA%' THEN 'F'
              WHEN f.raw->>'DESC_PRODUTO_EST' ILIKE 'MACHO%' OR f.raw->>'DESC_PRODUTO_EST' ILIKE 'BOI%' THEN 'M' END AS sexo,
         f.raw->>'DESC_PRODUTO_EST' ILIKE '%NOTA 10%'                                      AS nota10,
         upper(trim(coalesce(f.raw->>'COD_UNIDADE', '')))                                  AS cod_unidade,
         trim(coalesce(f.raw->>'SERIE_SEQ', ''))                                           AS serie,
         length(regexp_replace(coalesce(f.raw->>'CPF_CGC', ''), '\D', '', 'g'))            AS doc_len,
         coalesce(nullif(trim(f.raw->>'QTDE_PRI'), '')::numeric, 0)                        AS qpri,
         coalesce(nullif(trim(f.raw->>'QTDE_AUX'), '')::numeric, 0)                        AS qaux,
         coalesce(nullif(trim(f.raw->>'QTDE_UND'), '')::numeric, 0)                        AS qund,
         coalesce(nullif(trim(f.raw->>'VALOR_LIQUIDO_ITEM'), '')::numeric, 0)              AS valor,
         nullif(trim(f.raw->>'PRAZO_MEDIO'), '')::numeric                                  AS prazo,
         nullif(trim(f.raw->>'DESC_COND_PGTO'), '')                                        AS cond_pgto,
         coalesce(nullif(left(initcap(trim(f.raw->>'NOME_TRANSPORTADOR')), 40), ''), 'Sem transportador') AS transportador,
         coalesce(trim(f.raw->>'STATUS'), '')                                              AS status
    FROM public.ind_atak_fato f
   WHERE f.dominio = 'compra_gado'
     AND f.raw->>'COD_TIPO_MV' IN ('T231', 'T234', 'T255')
     AND (f.raw->>'DESC_PRODUTO_EST' ILIKE '%ABATE%' OR f.raw->>'DESC_PRODUTO_EST' ILIKE '%ENGORDA%')
  WITH DATA;
CREATE UNIQUE INDEX IF NOT EXISTS ux_bi_compra_gado_item_mv ON public.bi_compra_gado_item_mv (company_id, chave_fato);
CREATE INDEX IF NOT EXISTS ix_bi_compra_gado_item_mv_dia ON public.bi_compra_gado_item_mv (company_id, dia);
CREATE INDEX IF NOT EXISTS ix_bi_compra_gado_item_mv_cn ON public.bi_compra_gado_item_mv (company_id, cf, dia) WHERE tmv = 'T231';
-- estatística já na criação: sem ela o planner escolhe mal (medido: 0,9 s × 11 ms no mesmo período)
ANALYZE public.bi_compra_gado_item_mv;
REVOKE ALL ON public.bi_compra_gado_item_mv FROM PUBLIC, anon, authenticated;
COMMENT ON MATERIALIZED VIEW public.bi_compra_gado_item_mv IS
  'Compra de animais (ATAK compra_gado T231/T234/T255, abate/engorda), tipada. Lida só por fn_ind_compra_gado_calc e pelas portas com guarda. Refresh: fn_bi_compra_gado_refresh (via fn_atak_refresh_pendentes). P0 a6ee1071.';

-- 2) Regra de contagem (interna, sem guarda — só a chamam as portas com guarda e a MV mensal) ------------------------
CREATE OR REPLACE FUNCTION public.fn_ind_compra_gado_calc(p_company_id uuid, p_de date, p_ate date)
 RETURNS TABLE(origem text, dia date, documento text, produtor_cod text, produtor text, cidade text, uf text, finalidade text, categoria text, sexo text, nota10 boolean, cabecas numeric, kg numeric, valor numeric, prazo_dias numeric, cond_pgto text, transportador text, compra_pj boolean, cabecas_estimadas boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH b AS MATERIALIZED (
    SELECT m.* FROM public.bi_compra_gado_item_mv m
     WHERE m.company_id = p_company_id AND m.dia BETWEEN p_de AND p_ate AND m.status <> 'C'
  ),
  -- carcaça média das contra-notas do período (fallback 230 kg) para estimar cabeças da linha PJ em KG sem QTDE_AUX coerente
  cm AS (SELECT coalesce(sum(qpri) / nullif(sum(qaux), 0), 230) AS kg_cab
           FROM b WHERE tmv = 'T231' AND finalidade = 'abate' AND qpri > 0 AND qaux > 0),
  it AS (
    SELECT b.*, b.tmv = 'T255' AS pj,
           (b.cod_unidade = 'KG' AND b.qaux > 0 AND b.qpri / b.qaux BETWEEN 120 AND 450) AS kg_ok,
           round(b.qpri / cm.kg_cab) AS kg_est
      FROM b CROSS JOIN cm
     -- T231/T234 = contra-nota / entrada do produtor PF (contam o lote). T255 só de emitente PJ (CNPJ, 14 dígitos):
     -- a T255 de CPF (série 910, NF-e do próprio produtor) nunca soma — vira pendência se faltar a contra-nota.
     WHERE b.tmv IN ('T231', 'T234')
        OR (b.tmv = 'T255' AND b.finalidade = 'abate' AND b.doc_len = 14)
  )
  SELECT 'atak'::text,
    it.dia,
    it.documento,
    it.cf,
    it.produtor,
    it.cidade,
    it.uf,
    it.finalidade,
    initcap(it.produto),
    it.sexo,
    it.nota10,
    CASE WHEN NOT it.pj THEN it.qaux
         WHEN it.cod_unidade = 'CB' THEN it.qpri
         WHEN it.cod_unidade = 'KG' AND it.kg_ok THEN it.qaux
         WHEN it.cod_unidade = 'KG' THEN greatest(it.kg_est, 0)
         WHEN it.cod_unidade = 'UN' THEN it.qund
         ELSE 0 END,
    CASE WHEN it.finalidade <> 'abate' THEN 0
         WHEN NOT it.pj OR it.cod_unidade = 'KG' THEN it.qpri
         ELSE 0 END,
    it.valor,
    it.prazo,
    it.cond_pgto,
    it.transportador,
    it.pj,
    it.pj AND ((it.cod_unidade = 'KG' AND NOT it.kg_ok AND it.kg_est > 0) OR (it.cod_unidade = 'UN' AND it.qund > 0))
  FROM it
$function$;
REVOKE ALL ON FUNCTION public.fn_ind_compra_gado_calc(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ind_compra_gado_calc(uuid, date, date) TO service_role;

-- 3) Tradutor com guarda (mesma assinatura e colunas de antes) passa a ler a MV ---------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ind_compra_gado_item(p_company_id uuid, p_de date, p_ate date)
 RETURNS TABLE(origem text, dia date, documento text, produtor_cod text, produtor text, cidade text, uf text, finalidade text, categoria text, sexo text, nota10 boolean, cabecas numeric, kg numeric, valor numeric, prazo_dias numeric, cond_pgto text, transportador text, compra_pj boolean, cabecas_estimadas boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Ramo ATAK (bi_compra_gado_item_mv, domínio compra_gado). Outro ERP: novo SELECT com as mesmas colunas, UNION ALL.
  SELECT c.* FROM public.fn_ind_compra_gado_calc(p_company_id, p_de, p_ate) c
  -- guarda de empresa (multi-tenant): SECURITY DEFINER ignora RLS e o UUID da empresa não é segredo.
  WHERE (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
$function$;
REVOKE ALL ON FUNCTION public.fn_ind_compra_gado_item(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ind_compra_gado_item(uuid, date, date) TO service_role;

-- 4) Pendência: nota do produtor PF (T255 de CPF) sem contra-nota T231 do mesmo produtor em ±3 dias -------------------
CREATE OR REPLACE FUNCTION public.fn_ind_compra_gado_pendencia(p_company_id uuid, p_de date, p_ate date)
 RETURNS TABLE(dia date, documento text, produtor_cod text, produtor text, cidade text, uf text, cabecas_informadas numeric, valor numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT n.dia, n.documento, n.cf, n.produtor, n.cidade, n.uf,
         CASE WHEN n.cod_unidade = 'UN' THEN n.qund WHEN n.cod_unidade = 'KG' THEN n.qaux ELSE n.qpri END,
         n.valor
    FROM public.bi_compra_gado_item_mv n
   WHERE n.company_id = p_company_id
     AND (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
     AND n.dia BETWEEN p_de AND p_ate
     AND n.tmv = 'T255' AND n.finalidade = 'abate' AND n.status <> 'C' AND n.doc_len <> 14
     AND NOT EXISTS (SELECT 1 FROM public.bi_compra_gado_item_mv c
                      WHERE c.company_id = n.company_id AND c.tmv = 'T231' AND c.cf = n.cf AND c.status <> 'C'
                        AND c.dia BETWEEN n.dia - 3 AND n.dia + 3)
$function$;
REVOKE ALL ON FUNCTION public.fn_ind_compra_gado_pendencia(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ind_compra_gado_pendencia(uuid, date, date) TO service_role;

-- 5) Canceladas passam a ler a MV (mesmo resultado) ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ind_compra_gado_cancelada(p_company_id uuid, p_de date, p_ate date)
 RETURNS TABLE(linhas bigint, cabecas numeric, valor numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT count(*), coalesce(sum(m.qaux), 0), coalesce(sum(m.valor), 0)
  FROM public.bi_compra_gado_item_mv m
  WHERE m.company_id = p_company_id
    AND (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
    AND m.tmv IN ('T231', 'T234')
    AND m.status = 'C'
    AND m.dia BETWEEN p_de AND p_ate
$function$;
REVOKE ALL ON FUNCTION public.fn_ind_compra_gado_cancelada(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ind_compra_gado_cancelada(uuid, date, date) TO service_role;

-- 6) Série mensal pré-agregada ---------------------------------------------------------------------------------------
CREATE MATERIALIZED VIEW IF NOT EXISTS public.bi_compra_gado_mes_mv AS
  WITH m AS (SELECT DISTINCT company_id, date_trunc('month', dia)::date AS mes FROM public.bi_compra_gado_item_mv)
  SELECT m.company_id, m.mes,
         coalesce(sum(i.cabecas), 0)                                                         AS cab,
         coalesce(sum(i.valor), 0)                                                           AS valor,
         coalesce(sum(i.kg), 0)                                                              AS kg,
         coalesce(sum(i.valor) FILTER (WHERE i.finalidade = 'abate' AND i.kg > 0), 0)        AS valor_abate_kg,
         coalesce(sum(i.kg) FILTER (WHERE i.finalidade = 'abate'), 0)                        AS kg_abate,
         sum(i.prazo_dias * i.valor)                                                         AS prazo_num,
         sum(i.valor) FILTER (WHERE i.prazo_dias IS NOT NULL)                                AS prazo_den,
         count(DISTINCT i.produtor_cod)                                                      AS produtores
    FROM m
    LEFT JOIN LATERAL public.fn_ind_compra_gado_calc(m.company_id, m.mes, (m.mes + interval '1 month' - interval '1 day')::date) i ON true
   GROUP BY m.company_id, m.mes
  WITH DATA;
CREATE UNIQUE INDEX IF NOT EXISTS ux_bi_compra_gado_mes_mv ON public.bi_compra_gado_mes_mv (company_id, mes);
ANALYZE public.bi_compra_gado_mes_mv;
REVOKE ALL ON public.bi_compra_gado_mes_mv FROM PUBLIC, anon, authenticated;
COMMENT ON MATERIALIZED VIEW public.bi_compra_gado_mes_mv IS
  'Série mensal da Compra de animais (mesma regra de fn_ind_compra_gado_calc, mês a mês). Lida só por fn_bi_compra_gado_painel. P0 a6ee1071.';

-- 7) Último refresh (tela mostra "dados atualizados às") -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bi_compra_gado_mv_meta (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  atualizado_em timestamptz,
  linhas bigint
);
ALTER TABLE public.bi_compra_gado_mv_meta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bi_compra_gado_mv_meta FROM PUBLIC, anon, authenticated;
INSERT INTO public.bi_compra_gado_mv_meta (id, atualizado_em, linhas)
VALUES (true, now(), (SELECT count(*) FROM public.bi_compra_gado_item_mv))
ON CONFLICT (id) DO UPDATE SET atualizado_em = EXCLUDED.atualizado_em, linhas = EXCLUDED.linhas;

CREATE OR REPLACE FUNCTION public.fn_bi_compra_gado_refresh()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n bigint;
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.bi_compra_gado_item_mv;
  ANALYZE public.bi_compra_gado_item_mv;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.bi_compra_gado_mes_mv;
  SELECT count(*) INTO v_n FROM public.bi_compra_gado_item_mv;
  INSERT INTO public.bi_compra_gado_mv_meta (id, atualizado_em, linhas) VALUES (true, now(), v_n)
  ON CONFLICT (id) DO UPDATE SET atualizado_em = EXCLUDED.atualizado_em, linhas = EXCLUDED.linhas;
  RETURN jsonb_build_object('ok', true, 'linhas', v_n, 'em', now());
END
$function$;
REVOKE ALL ON FUNCTION public.fn_bi_compra_gado_refresh() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_bi_compra_gado_refresh() TO service_role;

-- 8) Gatilho: fim do ciclo de ingestão do compra_gado (mesmo sob-demanda do comercial, cron 15 min) ------------------
CREATE OR REPLACE FUNCTION public.fn_atak_refresh_pendentes()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_fin_ult timestamptz;
  v_fin_pend boolean;
  v_com_ult timestamptz;
  v_cg_ult timestamptz;
  v_fin text := 'sem_novidade';
  v_com text := 'sem_novidade';
  v_cg text := 'sem_novidade';
  v_res text := 'nao_e_hora';
  v_agora_brt timestamp := (now() AT TIME ZONE 'America/Sao_Paulo');
BEGIN
  -- financeiro → MV dos títulos (BI Financeiro da Diretoria)
  SELECT atualizado_em, pendente INTO v_fin_ult, v_fin_pend FROM public.ind_fin_titulo_mv_meta WHERE id LIMIT 1;
  IF COALESCE(v_fin_pend, false)
     OR v_fin_ult IS NULL
     OR EXISTS (SELECT 1 FROM public.ind_atak_status_resumo
                 WHERE dominio IN ('financeiro_pagar','financeiro_receber') AND atualizado_em > v_fin_ult) THEN
    REFRESH MATERIALIZED VIEW CONCURRENTLY public.ind_fin_titulo_mv;
    UPDATE public.ind_fin_titulo_mv_meta
       SET atualizado_em = now(), linhas = (SELECT count(*) FROM public.ind_fin_titulo_mv), pendente = false
     WHERE id;
    v_fin := 'atualizado';
  END IF;

  -- comercial → MVs do BI comercial
  SELECT max(atualizado_em) INTO v_com_ult FROM public.bi_comercial_item_status;
  IF v_com_ult IS NULL
     OR EXISTS (SELECT 1 FROM public.ind_atak_status_resumo
                 WHERE dominio IN ('comercial_venda_item','comercial_devolucao') AND atualizado_em > v_com_ult) THEN
    PERFORM public.fn_bi_comercial_item_refresh();
    v_com := 'atualizado';
  END IF;

  -- compra de animais → MVs do BI Compra de animais (P0 a6ee1071)
  SELECT atualizado_em INTO v_cg_ult FROM public.bi_compra_gado_mv_meta WHERE id;
  IF v_cg_ult IS NULL
     OR EXISTS (SELECT 1 FROM public.ind_atak_status_resumo
                 WHERE dominio = 'compra_gado' AND atualizado_em > v_cg_ult) THEN
    PERFORM public.fn_bi_compra_gado_refresh();
    v_cg := 'atualizado';
  END IF;

  -- rede de segurança: rebuild total do resumo 1×/dia (03:10–03:24 BRT)
  IF extract(hour FROM v_agora_brt) = 3 AND extract(minute FROM v_agora_brt) BETWEEN 10 AND 24 THEN
    PERFORM public.fn_ind_atak_resumo_refresh_all();
    v_res := 'rebuild_diario';
  END IF;

  RETURN jsonb_build_object('ok', true, 'financeiro', v_fin, 'comercial', v_com, 'compra_gado', v_cg, 'resumo', v_res, 'em', now());
END
$function$;
REVOKE ALL ON FUNCTION public.fn_atak_refresh_pendentes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_atak_refresh_pendentes() TO service_role;

-- 9) Porta da tela: item só do período + anterior; série dos 14 meses da MV mensal; pendência da nota do produtor ----
CREATE OR REPLACE FUNCTION public.fn_bi_compra_gado_painel(p_company_id uuid, p_dt_ini date DEFAULT NULL::date, p_dt_fim date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_role text; v_ate date; v_de date; v_dias int; v_ini_mes date; v_out jsonb;
  v_hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date; v_fech date;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Entre com o seu usuário' USING ERRCODE = '42501'; END IF;
  IF NOT (public.is_admin() OR p_company_id IN (SELECT public.get_user_company_ids())) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;
  -- Preço do gado e produtores: mesma regra do BI da Planta (só direção).
  SELECT uc.role INTO v_role FROM user_companies uc WHERE uc.company_id = p_company_id AND uc.user_id = v_uid LIMIT 1;
  IF NOT (public.is_admin() OR public.fn_owner_pode_gerir_escopo(p_company_id)
          OR v_role IN ('owner','socio','acesso_total','adm','admin','diretor','diretor_area','gerente')
          OR EXISTS (SELECT 1 FROM user_scope us WHERE us.user_id = v_uid AND us.company_id = p_company_id AND us.ativo
                       AND 'TODOS' = ANY(us.dominios))) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_compra_gado',
      'mensagem', 'O BI de Compra de Animais mostra preço pago e produtores e é restrito à direção. Peça acesso ao administrador.');
  END IF;

  v_ate := coalesce(p_dt_fim, current_date);
  v_de := coalesce(p_dt_ini, date_trunc('month', v_ate)::date);
  IF v_de > v_ate THEN v_de := v_ate; END IF;
  v_dias := v_ate - v_de + 1;
  v_ini_mes := (date_trunc('month', v_ate) - interval '14 months')::date;
  -- Compra × abate só compara DIAS FECHADOS: a nota de compra sai depois do abate (RD-38 54cda9a1: 27/11 com 12
  -- abatidos e 0 notas). Período que termina antes de hoje = inteiro fechado.
  v_fech := least(v_ate, v_hoje - 1);

  -- P0 a6ee1071: o item vem só do período + período anterior (a série de 14 meses sai pronta de bi_compra_gado_mes_mv).
  WITH cp AS (SELECT * FROM fn_ind_compra_gado_item(p_company_id, v_de - v_dias, v_ate)),
  c1 AS (SELECT * FROM cp WHERE dia BETWEEN v_de AND v_ate),
  c0 AS (SELECT * FROM cp WHERE dia BETWEEN v_de - v_dias AND v_de - 1),
  ab AS (SELECT * FROM c1 WHERE finalidade = 'abate'),
  abf AS (SELECT * FROM ab WHERE dia <= v_fech),
  a1 AS (SELECT * FROM fn_ind_abate_animal(p_company_id, v_de, v_ate)),
  pr AS (SELECT produtor_cod, max(produtor) AS produtor, max(cidade) AS cidade, max(uf) AS uf,
                sum(cabecas) AS cab, sum(kg) AS kg, sum(valor) AS valor, count(DISTINCT documento) AS notas,
                sum(prazo_dias * valor) / nullif(sum(valor) FILTER (WHERE prazo_dias IS NOT NULL), 0) AS prazo,
                bool_or(nota10) AS nota10, max(dia) AS ult
         FROM c1 GROUP BY produtor_cod),
  prr AS (SELECT *, row_number() OVER (ORDER BY valor DESC) AS r, sum(valor) OVER () AS tot FROM pr),
  canc AS (SELECT * FROM fn_ind_compra_gado_cancelada(p_company_id, v_de, v_ate)),
  -- 563cc1db: nota do produtor PF (T255 de CPF) sem contra-nota T231 em ±3 dias. Passou D+3 → pendência; antes, aguardando.
  pend AS (SELECT *, dia + 3 < v_hoje AS vencida FROM fn_ind_compra_gado_pendencia(p_company_id, v_de, v_ate))
  SELECT jsonb_build_object(
    'ok', true,
    'periodo', jsonb_build_object('de', v_de, 'ate', v_ate, 'dias', v_dias),
    'atualizado_em', (SELECT atualizado_em FROM public.bi_compra_gado_mv_meta WHERE id),
    'resumo', (SELECT jsonb_build_object(
        'cabecas', round(coalesce(sum(cabecas), 0)), 'valor', round(coalesce(sum(valor), 0), 2),
        'kg', round(coalesce(sum(kg), 0)), 'arrobas', round(coalesce(sum(kg), 0) / 15, 1),
        'rs_arroba', round(15 * sum(valor) FILTER (WHERE finalidade = 'abate' AND kg > 0) / nullif(sum(kg) FILTER (WHERE finalidade = 'abate'), 0), 2),
        'rs_kg', round(sum(valor) FILTER (WHERE finalidade = 'abate' AND kg > 0) / nullif(sum(kg) FILTER (WHERE finalidade = 'abate'), 0), 2),
        'custo_cab', round(sum(valor) / nullif(sum(cabecas), 0), 0),
        'carcaca_media', round(sum(kg) FILTER (WHERE finalidade = 'abate') / nullif(sum(cabecas) FILTER (WHERE finalidade = 'abate' AND kg > 0), 0), 1),
        'produtores', count(DISTINCT produtor_cod), 'notas', count(DISTINCT documento),
        'cidades', count(DISTINCT cidade), 'dias_compra', count(DISTINCT dia),
        'prazo_medio', round(sum(prazo_dias * valor) / nullif(sum(valor) FILTER (WHERE prazo_dias IS NOT NULL), 0), 1),
        'reposicao_cab', round(coalesce(sum(cabecas) FILTER (WHERE finalidade = 'reposicao'), 0)),
        'reposicao_valor', round(coalesce(sum(valor) FILTER (WHERE finalidade = 'reposicao'), 0), 2),
        'femeas_pct', round(100 * sum(cabecas) FILTER (WHERE sexo = 'F') / nullif(sum(cabecas), 0), 1),
        'nota10_pct', round(100 * sum(cabecas) FILTER (WHERE nota10) / nullif(sum(cabecas), 0), 1)) FROM c1),
    'anterior', (SELECT jsonb_build_object(
        'de', v_de - v_dias, 'ate', v_de - 1,
        'cabecas', round(coalesce(sum(cabecas), 0)), 'valor', round(coalesce(sum(valor), 0), 2),
        'arrobas', round(coalesce(sum(kg), 0) / 15, 1),
        'rs_arroba', round(15 * sum(valor) FILTER (WHERE finalidade = 'abate' AND kg > 0) / nullif(sum(kg) FILTER (WHERE finalidade = 'abate'), 0), 2),
        'custo_cab', round(sum(valor) / nullif(sum(cabecas), 0), 0),
        'produtores', count(DISTINCT produtor_cod),
        'prazo_medio', round(sum(prazo_dias * valor) / nullif(sum(valor) FILTER (WHERE prazo_dias IS NOT NULL), 0), 1)) FROM c0),
    'concentracao', (SELECT jsonb_build_object(
        'top5_pct', round(100 * sum(valor) FILTER (WHERE r <= 5) / nullif(max(tot), 0), 1),
        'top10_pct', round(100 * sum(valor) FILTER (WHERE r <= 10) / nullif(max(tot), 0), 1),
        'top15_pct', round(100 * sum(valor) FILTER (WHERE r <= 15) / nullif(max(tot), 0), 1),
        'maior_pct', round(100 * max(valor) / nullif(max(tot), 0), 1),
        'produtores_80pct', (SELECT count(*) FROM (SELECT sum(valor) OVER (ORDER BY valor DESC ROWS UNBOUNDED PRECEDING) - valor AS antes, tot FROM prr) z WHERE antes < 0.8 * tot)) FROM prr),
    'meses', (SELECT coalesce(jsonb_agg(jsonb_build_object('mes', m.mes, 'cab', coalesce(x.cab, 0), 'valor', coalesce(x.valor, 0),
                     'arrobas', coalesce(x.arrobas, 0), 'rs_arroba', x.arroba, 'prazo', x.prazo, 'produtores', coalesce(x.pr, 0)) ORDER BY m.mes), '[]'::jsonb)
            FROM (SELECT to_char(g, 'YYYY-MM') AS mes FROM generate_series(v_ini_mes, v_ate, interval '1 month') g) m
            LEFT JOIN (SELECT to_char(s.mes, 'YYYY-MM') AS mes, round(s.cab) AS cab, round(s.valor, 2) AS valor, round(s.kg / 15, 1) AS arrobas,
                              round(15 * s.valor_abate_kg / nullif(s.kg_abate, 0), 2) AS arroba,
                              round(s.prazo_num / nullif(s.prazo_den, 0), 1) AS prazo,
                              s.produtores AS pr
                       FROM public.bi_compra_gado_mes_mv s
                       WHERE s.company_id = p_company_id AND s.mes >= v_ini_mes AND s.mes <= v_ate) x USING (mes)),
    'semanas', (SELECT coalesce(jsonb_agg(jsonb_build_object('semana', s, 'cab', cab, 'arrobas', arr, 'rs_arroba', arroba) ORDER BY s), '[]'::jsonb)
            FROM (SELECT date_trunc('week', dia)::date AS s, round(sum(cabecas)) AS cab, round(sum(kg) / 15, 1) AS arr,
                         round(15 * sum(valor) FILTER (WHERE kg > 0) / nullif(sum(kg), 0), 2) AS arroba
                  FROM ab GROUP BY 1) w),
    'produtores', (SELECT coalesce(jsonb_agg(jsonb_build_object('cod', produtor_cod, 'produtor', produtor, 'cidade', cidade, 'uf', uf,
                     'cab', round(cab), 'arrobas', round(kg / 15, 1), 'valor', round(valor, 2), 'notas', notas,
                     'rs_arroba', round(15 * valor / nullif(kg, 0), 2), 'carcaca_media', round(kg / nullif(cab, 0), 1),
                     'prazo', round(prazo, 1), 'nota10', nota10, 'ult_compra', ult,
                     'participacao', round(100 * valor / nullif(tot, 0), 1)) ORDER BY valor DESC), '[]'::jsonb)
            FROM (SELECT * FROM prr WHERE r <= 15) x),
    'cidades', (SELECT coalesce(jsonb_agg(jsonb_build_object('cidade', cidade, 'uf', uf, 'produtores', npr, 'cab', cab, 'valor', valor,
                     'rs_arroba', arroba, 'participacao', part) ORDER BY valor DESC), '[]'::jsonb)
            FROM (SELECT cidade, max(uf) AS uf, count(DISTINCT produtor_cod) AS npr, round(sum(cabecas)) AS cab, round(sum(valor), 2) AS valor,
                         round(15 * sum(valor) FILTER (WHERE finalidade = 'abate' AND kg > 0) / nullif(sum(kg) FILTER (WHERE finalidade = 'abate'), 0), 2) AS arroba,
                         round(100 * sum(valor) / nullif(sum(sum(valor)) OVER (), 0), 1) AS part
                  FROM c1 GROUP BY cidade ORDER BY sum(valor) DESC LIMIT 15) x),
    'ufs', (SELECT coalesce(jsonb_agg(jsonb_build_object('uf', uf, 'produtores', npr, 'cab', cab, 'valor', valor, 'rs_arroba', arroba) ORDER BY valor DESC), '[]'::jsonb)
            FROM (SELECT uf, count(DISTINCT produtor_cod) AS npr, round(sum(cabecas)) AS cab, round(sum(valor), 2) AS valor,
                         round(15 * sum(valor) FILTER (WHERE finalidade = 'abate' AND kg > 0) / nullif(sum(kg) FILTER (WHERE finalidade = 'abate'), 0), 2) AS arroba
                  FROM c1 GROUP BY uf) x),
    'categorias', (SELECT coalesce(jsonb_agg(jsonb_build_object('categoria', categoria, 'sexo', sexo, 'finalidade', finalidade, 'nota10', nota10,
                     'cab', cab, 'arrobas', arr, 'valor', valor, 'rs_arroba', arroba, 'custo_cab', round(valor / nullif(cab, 0), 0),
                     'carcaca_media', round(kg / nullif(cab, 0), 1)) ORDER BY valor DESC), '[]'::jsonb)
            FROM (SELECT categoria, max(sexo) AS sexo, max(finalidade) AS finalidade, bool_or(nota10) AS nota10,
                         round(sum(cabecas)) AS cab, sum(kg) AS kg, round(sum(kg) / 15, 1) AS arr, round(sum(valor), 2) AS valor,
                         round(15 * sum(valor) FILTER (WHERE kg > 0) / nullif(sum(kg), 0), 2) AS arroba
                  FROM c1 GROUP BY categoria) x),
    'sexo', (SELECT coalesce(jsonb_agg(jsonb_build_object('sexo', coalesce(sexo, '?'), 'cab', cab, 'valor', valor, 'rs_arroba', arroba, 'carcaca_media', cm) ORDER BY valor DESC), '[]'::jsonb)
            FROM (SELECT sexo, round(sum(cabecas)) AS cab, round(sum(valor), 2) AS valor,
                         round(15 * sum(valor) FILTER (WHERE kg > 0) / nullif(sum(kg), 0), 2) AS arroba,
                         round(sum(kg) / nullif(sum(cabecas) FILTER (WHERE kg > 0), 0), 1) AS cm
                  FROM ab GROUP BY sexo) x),
    'transportadores', (SELECT coalesce(jsonb_agg(jsonb_build_object('transportador', transportador, 'cab', cab, 'notas', notas, 'valor', valor,
                     'participacao', part) ORDER BY valor DESC), '[]'::jsonb)
            FROM (SELECT transportador, round(sum(cabecas)) AS cab, count(DISTINCT documento) AS notas, round(sum(valor), 2) AS valor,
                         round(100 * sum(valor) / nullif(sum(sum(valor)) OVER (), 0), 1) AS part
                  FROM c1 GROUP BY transportador ORDER BY sum(valor) DESC LIMIT 10) x),
    'prazos', (SELECT coalesce(jsonb_agg(jsonb_build_object('faixa', faixa, 'ordem', ordem, 'notas', notas, 'valor', valor,
                     'participacao', part) ORDER BY ordem), '[]'::jsonb)
            FROM (SELECT CASE WHEN prazo_dias IS NULL THEN 'Sem prazo' WHEN prazo_dias <= 0 THEN 'À vista'
                              WHEN prazo_dias <= 7 THEN '1 a 7 dias' WHEN prazo_dias <= 15 THEN '8 a 15 dias'
                              WHEN prazo_dias <= 30 THEN '16 a 30 dias' ELSE 'Mais de 30 dias' END AS faixa,
                         CASE WHEN prazo_dias IS NULL THEN 9 WHEN prazo_dias <= 0 THEN 1 WHEN prazo_dias <= 7 THEN 2
                              WHEN prazo_dias <= 15 THEN 3 WHEN prazo_dias <= 30 THEN 4 ELSE 5 END AS ordem,
                         count(DISTINCT documento) AS notas, round(sum(valor), 2) AS valor,
                         round(100 * sum(valor) / nullif(sum(sum(valor)) OVER (), 0), 1) AS part
                  FROM c1 GROUP BY 1, 2) x),
    'abate', (SELECT jsonb_build_object(
        'fechado_ate', CASE WHEN v_fech >= v_de THEN v_fech END,
        'cabecas', count(*) FILTER (WHERE dia <= v_fech),
        'proprias', count(*) FILTER (WHERE dia <= v_fech AND NOT terceiro),
        'terceiros', count(*) FILTER (WHERE dia <= v_fech AND terceiro),
        'carcaca_kg', round(sum(peso) FILTER (WHERE dia <= v_fech AND NOT terceiro)),
        'carcaca_media', round(avg(nullif(peso, 0)) FILTER (WHERE dia <= v_fech AND NOT terceiro), 1),
        'compra_abate_cab', (SELECT round(coalesce(sum(cabecas), 0)) FROM abf),
        'compra_abate_valor', (SELECT round(coalesce(sum(valor), 0), 2) FROM abf),
        'custo_por_cab_abatida', round((SELECT sum(valor) FROM abf) / nullif(count(*) FILTER (WHERE dia <= v_fech AND NOT terceiro), 0), 0),
        'custo_por_kg_carcaca_abatida', round((SELECT sum(valor) FROM abf) / nullif(sum(peso) FILTER (WHERE dia <= v_fech AND NOT terceiro), 0), 2),
        'saldo_cab', (SELECT round(coalesce(sum(cabecas), 0)) FROM abf) - count(*) FILTER (WHERE dia <= v_fech AND NOT terceiro),
        -- parcelas da diferença (card Compra × abate, "?" em cada uma)
        'compra_pj_cab', (SELECT round(coalesce(sum(cabecas), 0)) FROM abf WHERE compra_pj),
        'compra_pj_kg', (SELECT round(coalesce(sum(kg), 0)) FROM abf WHERE compra_pj),
        'compra_pj_valor', (SELECT round(coalesce(sum(valor), 0), 2) FROM abf WHERE compra_pj),
        'compra_pj_estimada', (SELECT coalesce(bool_or(cabecas_estimadas), false) FROM abf WHERE compra_pj),
        'compra_pj_cab_estimadas', (SELECT round(coalesce(sum(cabecas) FILTER (WHERE cabecas_estimadas), 0)) FROM abf WHERE compra_pj),
        'abate_hoje_proprias', count(*) FILTER (WHERE dia > v_fech AND NOT terceiro),
        'compra_hoje_cab', (SELECT round(coalesce(sum(cabecas), 0)) FROM ab WHERE dia > v_fech),
        'notas_pendentes_cab', greatest(count(*) FILTER (WHERE dia > v_fech AND NOT terceiro)
                                        - (SELECT round(coalesce(sum(cabecas), 0)) FROM ab WHERE dia > v_fech), 0),
        'sem_nota_cab', greatest(count(*) FILTER (WHERE dia <= v_fech AND NOT terceiro) - (SELECT round(coalesce(sum(cabecas), 0)) FROM abf), 0)) FROM a1),
    'pendencias', (SELECT jsonb_build_object(
        'notas', count(DISTINCT documento) FILTER (WHERE vencida),
        'valor', round(coalesce(sum(valor) FILTER (WHERE vencida), 0), 2),
        'cabecas_informadas', round(coalesce(sum(cabecas_informadas) FILTER (WHERE vencida), 0)),
        'aguardando_notas', count(DISTINCT documento) FILTER (WHERE NOT vencida),
        'aguardando_valor', round(coalesce(sum(valor) FILTER (WHERE NOT vencida), 0), 2),
        'lista', (SELECT coalesce(jsonb_agg(jsonb_build_object('dia', z.dia, 'documento', z.documento, 'cod', z.produtor_cod,
                         'produtor', z.produtor, 'cidade', z.cidade, 'cabecas_informadas', z.cab, 'valor', z.valor) ORDER BY z.dia DESC, z.valor DESC), '[]'::jsonb)
                  FROM (SELECT dia, documento, max(produtor_cod) AS produtor_cod, max(produtor) AS produtor, max(cidade) AS cidade,
                               round(sum(cabecas_informadas)) AS cab, round(sum(valor), 2) AS valor
                          FROM pend WHERE vencida GROUP BY dia, documento ORDER BY dia DESC, sum(valor) DESC LIMIT 20) z)) FROM pend),
    'canceladas', (SELECT jsonb_build_object('linhas', linhas, 'cabecas', round(cabecas), 'valor', round(valor, 2)) FROM canc)
  ) INTO v_out;
  RETURN v_out;
END $function$;
REVOKE ALL ON FUNCTION public.fn_bi_compra_gado_painel(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_compra_gado_painel(uuid, date, date) TO authenticated, service_role;

-- 10) "?" das novidades da tela (RD-95) -------------------------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'BI Compra de Animais', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/inteligencia/recepcao', 'industria', 'publicado'
FROM (VALUES
 ('compra.abate_pj', 'Compra de pessoa jurídica', 'Nada a preencher.', 'Gado para abate comprado de empresa: nota de entrada com CNPJ do fornecedor. Já está somado nas compradas. As cabeças seguem a unidade da linha: em cabeça (CB) conta a quantidade; em quilo (KG) conta a quantidade de animais quando o peso por cabeça fica entre 120 e 450 kg, senão estima pelo peso ÷ carcaça média; em unidade (UN) conta 1 animal por unidade (estimado até o frigorífico confirmar). A nota que o próprio produtor emite com CPF nunca entra aqui.', 'Nov/26: Fazenda Três Curvas 32 cabeças (16 em quilo + 16 em cabeça), R$ 145.777; Mercado e Padaria e Rosani 16 unidades, R$ 36.659; Samiagro 1, R$ 7.000.', 'Contar a nota do produtor (CPF) como compra de empresa: é o mesmo lote da contra-nota.', 23),
 ('compra.pendencia_produtor', 'Nota do produtor sem contra-nota', 'Nada a preencher. Confira no ERP de origem se a contra-nota do lote foi emitida.', 'Notas que o próprio produtor rural emitiu (com CPF) e que, passados 3 dias, ainda não têm a contra-nota de entrada do mesmo produtor. Ficam FORA das cabeças e do valor comprados: o lote só conta pela contra-nota. Nos 3 primeiros dias a nota aparece como "aguardando".', '2 notas de 26/11, R$ 48.000, sem contra-nota até 30/11.', 'Somar essas notas na compra: quando a contra-nota sair, o lote entra por ela e contaria em dobro.', 25)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO UPDATE SET rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  ordem = EXCLUDED.ordem, rota = EXCLUDED.rota, vertical = EXCLUDED.vertical, status = EXCLUDED.status;
