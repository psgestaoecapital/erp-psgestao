-- Frota · PR-F1 (#6485) · correção pós-carga: km rodado e consumo pelos TRECHOS entre abastecimentos.
-- Na carga inicial da FRIOESTE (01/01–28/11/2026, 1.729 abastecimentos) o "último km − primeiro km" do ano pegou leituras
-- digitadas erradas no posto que se confirmavam entre si (ex.: RXL0D29 com 808.864 km rodados e 173 km/l). Agora:
--   km rodado = soma dos trechos entre dois abastecimentos seguidos do mesmo veículo, valendo só o trecho de 0 a
--   1.500 km + 1.000 km por dia entre eles (salto de leitura errada fica de fora, para cima ou para baixo);
--   consumo (120 dias) = km desses trechos ÷ litros que fecharam esses trechos.
-- Prova (28/11, leitura em produção): caminhões entre 2,4 e 5,4 km/l; carros entre 9,6 e 14,8 km/l; RXL0D29 31.711 km no ano.
-- O km ATUAL não muda (continua a regra da PR-F1: última leitura confirmada + rastreador depois dela).
-- Superset: mesmas chaves e mesma assinatura. Só CREATE OR REPLACE de funções desta mesma PR-F1.

CREATE OR REPLACE FUNCTION public.fn__frota_trechos(p_company_id uuid)
 RETURNS TABLE(veiculo_id uuid, data date, km numeric, litros numeric)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH r AS (
    SELECT c.veiculo_id, c.data_custo AS d, c.hodometro AS h, coalesce(c.litros, 0) AS l,
           lag(c.hodometro) OVER w AS h0, lag(c.data_custo) OVER w AS d0
      FROM public.erp_hub_frota_custo c
     WHERE c.company_id = p_company_id AND c.excluido_em IS NULL AND c.veiculo_id IS NOT NULL AND NOT c.sugerido
       AND c.hodometro >= 100 AND c.data_custo >= current_date - 400
    WINDOW w AS (PARTITION BY c.veiculo_id ORDER BY c.data_custo, c.hodometro, c.id)
  )
  SELECT r.veiculo_id, r.d, r.h - r.h0, r.l
    FROM r
   WHERE r.h0 IS NOT NULL AND r.h - r.h0 >= 0 AND r.h - r.h0 <= 1500 + 1000 * (r.d - r.d0);
$function$;
REVOKE ALL ON FUNCTION public.fn__frota_trechos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__frota_trechos(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_hub_frota_indicadores(p_company_id uuid, p_veiculo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_fonte text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_fonte := public.fn_frota_fonte_financeiro(p_company_id);
  RETURN (
    WITH v AS (
      SELECT x.*, upper(regexp_replace(x.placa, '[^A-Za-z0-9]', '', 'g')) AS placa_n
        FROM public.erp_hub_frota_veiculo x
       WHERE x.company_id = p_company_id AND x.excluido_em IS NULL AND (p_veiculo_id IS NULL OR x.id = p_veiculo_id)
    ),
    viag AS (
      SELECT upper(regexp_replace(placa, '[^A-Za-z0-9]', '', 'g')) AS placa_n, km_inicial, km_final,
             coalesce(periodo_fim, periodo_inicio)::date AS dia
        FROM public.erp_viagem
       WHERE company_id = p_company_id AND excluido_em IS NULL AND placa IS NOT NULL
    ),
    km_viag AS (
      SELECT placa_n,
             max(GREATEST(km_inicial, km_final)) AS km_max, max(dia) AS dia,
             sum(CASE WHEN km_inicial IS NOT NULL AND km_final IS NOT NULL AND km_final >= km_inicial
                      THEN km_final - km_inicial END) AS km_perc
        FROM viag GROUP BY placa_n
    ),
    abast AS (
      SELECT upper(regexp_replace(placa, '[^A-Za-z0-9]', '', 'g')) AS placa_n, hodometro, litros, valor, data
        FROM public.erp_viagem_lancamento
       WHERE company_id = p_company_id AND excluido_em IS NULL AND placa IS NOT NULL
         AND (tipo = 'abastecimento' OR tipo_despesa = 'combustivel')
    ),
    km_abast AS (
      SELECT placa_n, max(hodometro) AS km_max, max(data) FILTER (WHERE hodometro IS NOT NULL) AS dia,
             sum(litros) AS litros, sum(valor) AS custo_comb FROM abast GROUP BY placa_n
    ),
    km_reg AS (
      SELECT veiculo_id, max(km_na_manutencao) AS km_max, max(data) AS dia
        FROM public.erp_hub_frota_manutencao_registro
       WHERE company_id = p_company_id AND excluido_em IS NULL GROUP BY veiculo_id
    ),
    -- custos por veículo: sugeridos (placa parecida, aguardando confirmação) ainda NÃO são do veículo
    custos AS (
      SELECT veiculo_id,
             sum(valor) FILTER (WHERE categoria <> 'combustivel') AS custo_manut,
             sum(valor) FILTER (WHERE categoria = 'combustivel') AS custo_comb,
             sum(litros) FILTER (WHERE categoria = 'combustivel') AS litros
        FROM public.erp_hub_frota_custo
       WHERE company_id = p_company_id AND excluido_em IS NULL AND veiculo_id IS NOT NULL AND NOT sugerido
       GROUP BY veiculo_id
    ),
    hod AS (SELECT * FROM public.fn__frota_hodometros_validos(p_company_id)),
    tr AS (SELECT * FROM public.fn__frota_trechos(p_company_id)),
    -- km rodado pelos abastecimentos = soma dos trechos entre abastecimentos seguidos (nunca último − primeiro:
    -- uma leitura errada no posto inflava o km do ano inteiro)
    hod_tot AS (SELECT t.veiculo_id, sum(t.km) AS km_span_total FROM tr t GROUP BY t.veiculo_id),
    hod_ult AS (
      SELECT DISTINCT ON (veiculo_id) veiculo_id, hodometro AS km, data AS dia FROM hod ORDER BY veiculo_id, data DESC, hodometro DESC
    ),
    -- consumo nos últimos 120 dias: km dos trechos ÷ litros que fecharam esses trechos (tanque cheio a tanque cheio)
    lit_cons AS (
      SELECT t.veiculo_id, sum(t.km) AS km_span, sum(t.litros) AS litros
        FROM tr t WHERE t.data >= current_date - 120 GROUP BY t.veiculo_id
    ),
    gps AS (SELECT * FROM public.fn__frota_km_gps(p_company_id)),
    -- todas as leituras de km com data; a BASE é a mais recente (empate: km informado, depois o maior km)
    leituras AS (
      SELECT v.id AS veiculo_id, v.km_inicial AS km, v.criado_em::date AS dia, 'inicial'::text AS fonte FROM v
      UNION ALL SELECT v.id, v.km_informado, coalesce(v.km_informado_em, v.atualizado_em::date), 'informado' FROM v WHERE v.km_informado IS NOT NULL
      UNION ALL SELECT v.id, kv.km_max, kv.dia, 'viagem' FROM v JOIN km_viag kv ON kv.placa_n = v.placa_n WHERE kv.km_max IS NOT NULL AND kv.dia IS NOT NULL
      UNION ALL SELECT v.id, ka.km_max, ka.dia, 'abastecimento' FROM v JOIN km_abast ka ON ka.placa_n = v.placa_n WHERE ka.km_max IS NOT NULL AND ka.dia IS NOT NULL
      UNION ALL SELECT hu.veiculo_id, hu.km, hu.dia, 'abastecimento' FROM hod_ult hu
      UNION ALL SELECT kr.veiculo_id, kr.km_max, kr.dia, 'manutencao' FROM km_reg kr WHERE kr.km_max IS NOT NULL
    ),
    -- km atual = a maior entre (leitura + km do rastreador depois da data da leitura). Sem rastreador = a maior leitura
    -- (igual a antes). O km informado é correção explícita: leituras ANTERIORES a ele deixam de valer.
    cand AS (
      SELECT l.veiculo_id, l.km, l.dia, l.fonte,
             coalesce((SELECT sum(g.km) FROM gps g WHERE g.veiculo_id = l.veiculo_id AND g.dia > l.dia), 0) AS gps_depois
        FROM leituras l
        JOIN v ON v.id = l.veiculo_id
       WHERE l.km IS NOT NULL
         AND (v.km_informado IS NULL OR l.dia >= coalesce(v.km_informado_em, v.atualizado_em::date))
    ),
    melhor AS (
      SELECT DISTINCT ON (veiculo_id) veiculo_id, km + gps_depois AS km_atual, dia, fonte, gps_depois
        FROM cand
       ORDER BY veiculo_id, km + gps_depois DESC, dia DESC, (fonte = 'informado') DESC
    ),
    km_calc AS (
      SELECT v.id,
             mk.km_atual, mk.dia AS base_dia, mk.fonte AS base_fonte, coalesce(mk.gps_depois, 0) AS km_gps,
             (SELECT max(g.dia) FROM gps g WHERE g.veiculo_id = v.id) AS gps_dia,
             (SELECT sum(g.km) FROM gps g WHERE g.veiculo_id = v.id) AS gps_total,
             kv.km_perc, ka.litros AS litros_viag, ka.custo_comb AS comb_viag,
             cu.custo_manut, cu.custo_comb AS comb_custo, cu.litros AS litros_custo,
             lc.km_span, lc.litros AS litros_span, ht.km_span_total
        FROM v
        LEFT JOIN melhor mk ON mk.veiculo_id = v.id
        LEFT JOIN km_viag kv ON kv.placa_n = v.placa_n
        LEFT JOIN km_abast ka ON ka.placa_n = v.placa_n
        LEFT JOIN km_reg kr ON kr.veiculo_id = v.id
        LEFT JOIN custos cu ON cu.veiculo_id = v.id
        LEFT JOIN lit_cons lc ON lc.veiculo_id = v.id
        LEFT JOIN hod_tot ht ON ht.veiculo_id = v.id
    ),
    base AS (
      SELECT v.id, v.placa, v.modelo, v.marca, v.ano, v.tipo, v.combustivel, v.km_inicial, v.km_informado, v.km_informado_em,
             v.capacidade_kg, v.valor_aquisicao, v.data_entrada, v.vida_util_anos, v.valor_residual, v.uso,
             v.financiamento_parcela, v.financiamento_fim,
             coalesce(k.km_atual, v.km_inicial) AS km_atual,
             CASE WHEN k.km_gps > 0 THEN 'rastreador' ELSE coalesce(k.base_fonte, 'inicial') END AS km_fonte,
             CASE WHEN k.km_gps > 0 THEN GREATEST(k.base_dia, k.gps_dia) ELSE k.base_dia END AS km_atualizado_em,
             coalesce(k.km_perc, 0) + CASE WHEN coalesce(k.km_span_total, 0) > 0 THEN k.km_span_total ELSE coalesce(k.gps_total, 0) END AS km_percorrido,
             coalesce(k.litros_viag, 0) + coalesce(k.litros_custo, 0) AS litros,
             coalesce(k.comb_viag, 0) + coalesce(k.comb_custo, 0) AS custo_combustivel,
             coalesce(k.custo_manut, 0) AS custo_manutencao,
             CASE WHEN coalesce(k.litros_viag, 0) > 0 THEN round(coalesce(k.km_perc, 0) / k.litros_viag, 2)
                  WHEN coalesce(k.litros_span, 0) > 0 AND k.km_span > 0 THEN round(k.km_span / k.litros_span, 2) END AS consumo_km_l
        FROM v
        JOIN km_calc k ON k.id = v.id
    ),
    pl0 AS (
      SELECT p.*, b.km_atual,
             CASE WHEN p.intervalo_km IS NOT NULL THEN p.ultimo_km + p.intervalo_km END AS proxima_km,
             CASE WHEN p.intervalo_km IS NOT NULL THEN (p.ultimo_km + p.intervalo_km) - b.km_atual END AS km_para,
             CASE WHEN p.intervalo_dias IS NOT NULL THEN coalesce(p.ultimo_data, p.criado_em::date) + p.intervalo_dias END AS proxima_data
        FROM public.erp_hub_frota_manutencao_plano p
        JOIN base b ON b.id = p.veiculo_id
       WHERE p.company_id = p_company_id AND p.excluido_em IS NULL
    ),
    pl1 AS (
      SELECT pl0.*, (pl0.proxima_data - current_date) AS dias_para,
             CASE WHEN pl0.km_para <= 0 OR (pl0.proxima_data - current_date) <= 0 THEN 'vermelho'
                  WHEN pl0.km_para <= 0.2 * pl0.intervalo_km OR (pl0.proxima_data - current_date) <= 0.2 * pl0.intervalo_dias THEN 'amarelo'
                  ELSE 'verde' END AS status,
             -- ordem: o que vence antes (km e dias na mesma régua: fração do intervalo que falta)
             LEAST(coalesce(pl0.km_para / nullif(pl0.intervalo_km, 0), 99),
                   coalesce((pl0.proxima_data - current_date)::numeric / nullif(pl0.intervalo_dias, 0), 99)) AS urgencia
        FROM pl0
    ),
    pl AS (
      SELECT veiculo_id,
             jsonb_agg(jsonb_build_object(
               'id', id, 'tipo', tipo, 'intervalo_km', intervalo_km, 'ultimo_km', ultimo_km,
               'proxima_km', proxima_km, 'km_para_proxima', km_para, 'status', status,
               'especificacao', especificacao, 'intervalo_dias', intervalo_dias,
               'ultimo_data', ultimo_data, 'proxima_data', proxima_data, 'dias_para_proxima', dias_para
             ) ORDER BY urgencia, tipo) AS planos,
             count(*) FILTER (WHERE status = 'vermelho') AS vencidos,
             count(*) FILTER (WHERE status = 'amarelo') AS amarelos
        FROM pl1 GROUP BY veiculo_id
    ),
    docs AS (
      SELECT d.veiculo_id,
             jsonb_agg(jsonb_build_object(
               'id', d.id, 'tipo', d.tipo, 'vencimento', d.vencimento, 'valor', d.valor, 'anexo_path', d.anexo_path,
               'dias', d.vencimento - current_date,
               'status', CASE WHEN d.vencimento < current_date THEN 'vermelho'
                              WHEN d.vencimento <= current_date + 30 THEN 'amarelo'
                              ELSE 'verde' END
             ) ORDER BY d.vencimento) AS documentos,
             count(*) FILTER (WHERE d.vencimento < current_date) AS docs_vencidos,
             count(*) FILTER (WHERE d.vencimento >= current_date AND d.vencimento <= current_date + 30) AS docs_amarelos,
             array_agg(DISTINCT d.tipo) AS tipos
        FROM public.erp_hub_frota_documento d
       WHERE d.company_id = p_company_id AND d.excluido_em IS NULL
       GROUP BY d.veiculo_id
    ),
    veic AS (
      SELECT b.*, pl.planos, coalesce(pl.vencidos, 0) AS vencidos, coalesce(pl.amarelos, 0) AS amarelos,
             CASE WHEN coalesce(pl.vencidos, 0) > 0 THEN 'vermelho'
                  WHEN coalesce(pl.amarelos, 0) > 0 THEN 'amarelo'
                  WHEN pl.planos IS NOT NULL THEN 'verde'
                  ELSE 'sem_plano' END AS status_geral,
             dc.documentos, coalesce(dc.docs_vencidos, 0) AS docs_vencidos, coalesce(dc.docs_amarelos, 0) AS docs_amarelos,
             CASE WHEN coalesce(dc.docs_vencidos, 0) > 0 THEN 'vermelho'
                  WHEN coalesce(dc.docs_amarelos, 0) > 0 THEN 'amarelo'
                  WHEN dc.documentos IS NOT NULL THEN 'verde'
                  ELSE 'sem_doc' END AS status_docs,
             (b.custo_manutencao + b.custo_combustivel) AS custo_total,
             CASE WHEN b.km_percorrido > 0 THEN round((b.custo_manutencao + b.custo_combustivel) / b.km_percorrido, 2) END AS custo_por_km,
             -- ficha (1.4): o que falta para os alertas e o custo funcionarem
             (SELECT jsonb_agg(jsonb_build_object('chave', f.chave, 'rotulo', f.rotulo, 'ok', f.ok) ORDER BY f.ordem)
                FROM (VALUES
                  (1, 'km', 'Km atualizado nos últimos 60 dias', b.km_atualizado_em IS NOT NULL AND b.km_atualizado_em >= current_date - 60),
                  (2, 'plano', 'Plano de manutenção', pl.planos IS NOT NULL),
                  (3, 'ipva', 'IPVA', coalesce('ipva' = ANY (dc.tipos), false)),
                  (4, 'licenciamento', 'Licenciamento', coalesce('licenciamento' = ANY (dc.tipos), false)),
                  (5, 'seguro', 'Seguro', coalesce('seguro' = ANY (dc.tipos), false)),
                  (6, 'valor_vida', 'Valor de aquisição e vida útil', b.valor_aquisicao IS NOT NULL AND b.vida_util_anos IS NOT NULL),
                  (7, 'capacidade', 'Capacidade de carga', CASE WHEN b.uso = 'entrega' THEN b.capacidade_kg IS NOT NULL END)
                ) AS f(ordem, chave, rotulo, ok)
               WHERE f.ok IS NOT NULL) AS ficha_itens
        FROM base b
        LEFT JOIN pl ON pl.veiculo_id = b.id
        LEFT JOIN docs dc ON dc.veiculo_id = b.id
    ),
    soltos AS (
      SELECT coalesce(sum(valor) FILTER (WHERE veiculo_id IS NULL), 0) AS sem_veiculo,
             coalesce(sum(valor) FILTER (WHERE sugerido), 0) AS valor_sugerido,
             count(*) FILTER (WHERE sugerido) AS sugeridos,
             count(DISTINCT placa_texto) FILTER (WHERE sugerido) AS placas_sugeridas
        FROM public.erp_hub_frota_custo
       WHERE company_id = p_company_id AND excluido_em IS NULL AND p_veiculo_id IS NULL
    )
    SELECT jsonb_build_object(
      'resumo', jsonb_build_object(
        'total_veiculos', (SELECT count(*) FROM veic),
        'veiculos_vencidos', (SELECT count(*) FROM veic WHERE vencidos > 0),
        'documentos_vencidos', (SELECT count(*) FROM veic WHERE docs_vencidos > 0),
        'consumo_medio_frota', (SELECT round(sum(km_percorrido) / nullif(sum(litros), 0), 2) FROM veic WHERE litros > 0 AND km_percorrido > 0),
        'custo_total_frota', (SELECT coalesce(sum(custo_total), 0) FROM veic) + (SELECT sem_veiculo + valor_sugerido FROM soltos),
        'custo_por_km_frota', (SELECT round(sum(custo_total) / nullif(sum(km_percorrido), 0), 2) FROM veic WHERE km_percorrido > 0),
        'custo_sem_veiculo', (SELECT sem_veiculo FROM soltos),
        'custos_sugeridos', (SELECT sugeridos FROM soltos),
        'placas_sugeridas', (SELECT placas_sugeridas FROM soltos),
        'fonte_custos', v_fonte
      ),
      'veiculos', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', x.id, 'placa', x.placa, 'modelo', x.modelo, 'marca', x.marca, 'ano', x.ano, 'tipo', x.tipo,
          'km_atual', x.km_atual, 'km_percorrido', x.km_percorrido, 'litros', x.litros, 'consumo_km_l', x.consumo_km_l,
          'custo_manutencao', x.custo_manutencao, 'custo_combustivel', x.custo_combustivel,
          'custo_total', x.custo_total, 'custo_por_km', x.custo_por_km,
          'status_geral', x.status_geral, 'vencidos', x.vencidos, 'amarelos', x.amarelos,
          'planos', coalesce(x.planos, '[]'::jsonb),
          'status_docs', x.status_docs, 'docs_vencidos', x.docs_vencidos, 'docs_amarelos', x.docs_amarelos,
          'documentos', coalesce(x.documentos, '[]'::jsonb),
          'km_fonte', x.km_fonte, 'km_atualizado_em', x.km_atualizado_em,
          'km_inicial', x.km_inicial, 'km_informado', x.km_informado, 'km_informado_em', x.km_informado_em,
          'combustivel', x.combustivel, 'capacidade_kg', x.capacidade_kg, 'valor_aquisicao', x.valor_aquisicao,
          'data_entrada', x.data_entrada, 'vida_util_anos', x.vida_util_anos, 'valor_residual', x.valor_residual,
          'uso', x.uso, 'financiamento_parcela', x.financiamento_parcela, 'financiamento_fim', x.financiamento_fim,
          'ficha_pct', CASE WHEN jsonb_array_length(coalesce(x.ficha_itens, '[]'::jsonb)) > 0 THEN
                         round(100.0 * (SELECT count(*) FROM jsonb_array_elements(x.ficha_itens) e WHERE (e->>'ok')::boolean)
                               / jsonb_array_length(x.ficha_itens)) END,
          'ficha', coalesce(x.ficha_itens, '[]'::jsonb)
        ) ORDER BY x.vencidos DESC, x.amarelos DESC, x.docs_vencidos DESC, x.placa)
        FROM veic x
      ), '[]'::jsonb)
    )
  );
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_indicadores(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_indicadores(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_hub_frota_relatorio_consumo(p_company_id uuid, p_de date, p_ate date, p_veiculo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN (
    WITH v AS (
      SELECT id, placa, modelo, upper(regexp_replace(placa, '[^A-Za-z0-9]', '', 'g')) AS pn
        FROM public.erp_hub_frota_veiculo
       WHERE company_id = p_company_id AND excluido_em IS NULL AND (p_veiculo_id IS NULL OR id = p_veiculo_id)
    ),
    km_viag AS (
      SELECT upper(regexp_replace(e.placa, '[^A-Za-z0-9]', '', 'g')) AS pn,
             date_trunc('month', e.periodo_inicio)::date AS mes,
             sum(e.km_final - e.km_inicial) AS km
        FROM public.erp_viagem e
       WHERE e.company_id = p_company_id AND e.excluido_em IS NULL AND e.status <> 'cancelada'
         AND e.placa IS NOT NULL AND e.km_inicial IS NOT NULL AND e.km_final >= e.km_inicial
         AND (p_de IS NULL OR e.periodo_inicio >= p_de) AND (p_ate IS NULL OR e.periodo_inicio <= p_ate)
       GROUP BY 1, 2
    ),
    km_gps AS (
      SELECT v.pn, date_trunc('month', g.dia)::date AS mes, sum(g.km) AS km
        FROM public.fn__frota_km_gps(p_company_id) g JOIN v ON v.id = g.veiculo_id
       WHERE (p_de IS NULL OR g.dia >= p_de) AND (p_ate IS NULL OR g.dia <= p_ate)
       GROUP BY 1, 2
    ),
    km_hod AS (  -- soma dos trechos entre abastecimentos seguidos, no mês em que o trecho fechou
      SELECT v.pn, date_trunc('month', t.data)::date AS mes, sum(t.km) AS km
        FROM public.fn__frota_trechos(p_company_id) t JOIN v ON v.id = t.veiculo_id
       GROUP BY 1, 2
    ),
    km AS (
      -- por veículo e mês: viagens; sem viagem, o rastreador; sem os dois, o hodômetro dos abastecimentos
      SELECT coalesce(a.pn, b.pn, c.pn) AS pn, coalesce(a.mes, b.mes, c.mes) AS mes,
             coalesce(a.km, b.km, c.km) AS km
        FROM km_viag a
        FULL JOIN km_gps b ON b.pn = a.pn AND b.mes = a.mes
        FULL JOIN (SELECT * FROM km_hod WHERE (p_de IS NULL OR mes >= date_trunc('month', p_de)::date)
                                          AND (p_ate IS NULL OR mes <= p_ate)) c
               ON c.pn = coalesce(a.pn, b.pn) AND c.mes = coalesce(a.mes, b.mes)
    ),
    lit AS (
      SELECT pn, mes, sum(litros) AS litros FROM (
        SELECT upper(regexp_replace(l.placa, '[^A-Za-z0-9]', '', 'g')) AS pn, date_trunc('month', l.data)::date AS mes, l.litros
          FROM public.erp_viagem_lancamento l
         WHERE l.company_id = p_company_id AND l.excluido_em IS NULL AND l.placa IS NOT NULL AND l.litros > 0
           AND (l.tipo = 'abastecimento' OR l.tipo_despesa = 'combustivel')
           AND (p_de IS NULL OR l.data >= p_de) AND (p_ate IS NULL OR l.data <= p_ate)
        UNION ALL
        SELECT v.pn, date_trunc('month', c.data_custo)::date, c.litros
          FROM public.erp_hub_frota_custo c JOIN v ON v.id = c.veiculo_id
         WHERE c.company_id = p_company_id AND c.excluido_em IS NULL AND NOT c.sugerido AND c.categoria = 'combustivel' AND c.litros > 0
           AND (p_de IS NULL OR c.data_custo >= p_de) AND (p_ate IS NULL OR c.data_custo <= p_ate)
      ) s GROUP BY 1, 2
    ),
    mensal AS (
      SELECT COALESCE(k.pn, t.pn) AS pn, COALESCE(k.mes, t.mes) AS mes,
             COALESCE(k.km, 0) AS km, COALESCE(t.litros, 0) AS litros
        FROM km k FULL JOIN lit t ON t.pn = k.pn AND t.mes = k.mes
    ),
    por_veic AS (
      SELECT v.id, v.placa, v.modelo, COALESCE(sum(m.km), 0) AS km, COALESCE(sum(m.litros), 0) AS litros
        FROM v LEFT JOIN mensal m ON m.pn = v.pn
       GROUP BY v.id, v.placa, v.modelo
    )
    SELECT jsonb_build_object(
      'de', p_de, 'ate', p_ate,
      'total', (SELECT jsonb_build_object('km', sum(km), 'litros', sum(litros),
                                          'consumo_km_l', round(sum(km) / NULLIF(sum(litros), 0), 2))
                  FROM por_veic),
      'veiculos', COALESCE((SELECT jsonb_agg(jsonb_build_object('veiculo_id', id, 'placa', placa, 'modelo', modelo,
                                 'km', km, 'litros', litros, 'consumo_km_l', round(km / NULLIF(litros, 0), 2))
                                 ORDER BY placa)
                              FROM por_veic), '[]'::jsonb),
      'serie', COALESCE((SELECT jsonb_agg(jsonb_build_object('mes', to_char(m.mes, 'YYYY-MM'), 'placa', v.placa,
                                 'km', m.km, 'litros', m.litros, 'consumo_km_l', round(m.km / NULLIF(m.litros, 0), 2))
                                 ORDER BY m.mes, v.placa)
                              FROM mensal m JOIN v ON v.pn = m.pn), '[]'::jsonb)
    )
  );
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_relatorio_consumo(uuid, date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_relatorio_consumo(uuid, date, date, uuid) TO authenticated, service_role;
