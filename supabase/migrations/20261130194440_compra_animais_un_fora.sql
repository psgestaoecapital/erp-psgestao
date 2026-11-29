-- Indústria › Compra de animais — CEO 28/11 (erp_contexto_projeto a435c002): "considerar somente aquilo que entrou no
-- ATAK como animais; o restante fica fora do custo e do pagamento ao produtor".
-- A #6516 entrou na main SEM esse ajuste. Prova em produção (FRIOESTE, nov/26): compra PJ = 49 cab / R$ 189.435,81,
-- porque somava as linhas em unidade 'UN' (mercado/padaria, Rosani, Samiagro: 7 linhas, R$ 43.659) que NÃO são animais.
-- O certo é 32 cab (Três Curvas, 16 CB + 16 KG) / R$ 145.777.
--
-- Correção (RD-38 provado no bi_compra_gado_item_mv, sem reler ind_atak_fato):
--   (a) fn_ind_compra_gado_calc: a linha PJ (T255) em unidade 'UN' NÃO entra no feed de compra — não conta cabeça nem
--       valor. Só CB e KG contam (contra-notas T231/T234 seguem contando pelo QTDE_AUX). Como todo agregado do painel
--       (resumo, custo/cab, R$/@, prazo/pagamento, compra PJ, série mensal, produtores, cidades) soma esse feed, a
--       exclusão vale para TODOS de uma vez.
--   (b) fn_bi_compra_gado_painel: novo bloco 'fora_animais' (linhas, valor, emitentes) lido do bi_compra_gado_item_mv
--       (a MV, nunca o jsonb de ind_atak_fato), para mostrar à parte o que ficou fora.
--   (c) bi_compra_gado_mes_mv é reconstruída (refresh simples, não-CONCURRENTLY — roda dentro da transação da migration;
--       lê só a MV de item de 2,6 MB, não o fato) para a série de 14 meses já sair sem as linhas UN.
-- ADITIVA: só CREATE OR REPLACE de função e um REFRESH da MV pequena. Não altera estrutura, não apaga dado de cliente,
-- não toca ind_atak_fato. RD-104/aviso BI 28/11: sem cron novo, sem REFRESH que releia o fato, sem agregação por linha.

-- ── 1) fn_ind_compra_gado_calc: PJ em 'UN' fica fora (não é animal) ─────────────────────────────────────────────────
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
     -- CEO 28/11 (a435c002): a T255 em unidade 'UN' (serviço/mercadoria avulsa — mercado, padaria, insumo) NÃO é animal;
     -- fica fora do custo e do pagamento. Só CB e KG contam.
     WHERE b.tmv IN ('T231', 'T234')
        OR (b.tmv = 'T255' AND b.finalidade = 'abate' AND b.doc_len = 14 AND b.cod_unidade <> 'UN')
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
         ELSE 0 END,
    CASE WHEN it.finalidade <> 'abate' THEN 0
         WHEN NOT it.pj OR it.cod_unidade = 'KG' THEN it.qpri
         ELSE 0 END,
    it.valor,
    it.prazo,
    it.cond_pgto,
    it.transportador,
    it.pj,
    it.pj AND (it.cod_unidade = 'KG' AND NOT it.kg_ok AND it.kg_est > 0)
  FROM it
$function$;
REVOKE ALL ON FUNCTION public.fn_ind_compra_gado_calc(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ind_compra_gado_calc(uuid, date, date) TO service_role;

-- ── 2) fn_bi_compra_gado_painel: bloco "fora_animais" (linhas UN que não são animais), lido da MV de item ────────────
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
  v_fech := least(v_ate, v_hoje - 1);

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
  pend AS (SELECT *, dia + 3 < v_hoje AS vencida FROM fn_ind_compra_gado_pendencia(p_company_id, v_de, v_ate)),
  -- CEO 28/11: linhas PJ em unidade 'UN' que NÃO são animais (ficam fora do custo/pagamento) — da MV de item, não do fato.
  fora AS (SELECT produtor, max(cidade) AS cidade, count(*) AS linhas, sum(valor) AS valor
             FROM public.bi_compra_gado_item_mv
            WHERE company_id = p_company_id AND dia BETWEEN v_de AND v_ate AND status <> 'C'
              AND tmv = 'T255' AND doc_len = 14 AND cod_unidade = 'UN'
            GROUP BY produtor)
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
    'canceladas', (SELECT jsonb_build_object('linhas', linhas, 'cabecas', round(cabecas), 'valor', round(valor, 2)) FROM canc),
    -- CEO 28/11: o que ficou de fora da compra de animais (linhas PJ em unidade 'UN' — não são animais)
    'fora_animais', (SELECT jsonb_build_object(
        'linhas', coalesce(sum(linhas), 0), 'valor', round(coalesce(sum(valor), 0), 2),
        'emitentes', count(*),
        'lista', coalesce(jsonb_agg(jsonb_build_object('produtor', produtor, 'cidade', cidade, 'linhas', linhas, 'valor', round(valor, 2)) ORDER BY valor DESC), '[]'::jsonb)) FROM fora)
  ) INTO v_out;
  RETURN v_out;
END $function$;
REVOKE ALL ON FUNCTION public.fn_bi_compra_gado_painel(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_compra_gado_painel(uuid, date, date) TO authenticated, service_role;

-- ── 3) Reconstrói a série mensal (refresh simples; lê só a MV de item de 2,6 MB, roda dentro da transação) ───────────
REFRESH MATERIALIZED VIEW public.bi_compra_gado_mes_mv;
ANALYZE public.bi_compra_gado_mes_mv;

-- ── 4) Ajuda "?" (RD-95) do card "Fora da compra de animais" ────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('compra.fora_animais','/dashboard/inteligencia/recepcao','Compra de animais','Fora da compra de animais (unidade UN)',
   'Mostra as notas de emitente PJ lançadas em unidade "UN" (não em cabeça/kg): mercado, padaria, insumos e outros serviços.',
   'Essas linhas NÃO são animais — por decisão não entram no custo por cabeça, no R$/@, no pagamento ao produtor nem na compra PJ. Ficam aqui, à parte, para você conferir.',
   'Nov/26: 7 linhas em UN, R$ 43.659 (Mercado/Padaria, Rosani, Samiagro) — fora das 32 cabeças da compra.',
   'Somar essas notas como compra de gado — inflaria o custo por cabeça e o valor pago ao produtor.',
   'industria',300,1,'publicado')
ON CONFLICT (chave) DO UPDATE SET rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, status = 'publicado';
