-- Central de Desenvolvimento em MODO TV · PR-2 (gráficos, padrão 30 dias — exigência do CEO 05/12).
-- Code: code-desenvolvedor-3
--
-- Duas leituras agregadas para os gráficos da aba "Ao vivo" de /dashboard/dev:
--   fn_dev_tv_publicacoes(p_janela)  publicações por Code (barras empilhadas) + abertas × publicadas (linha),
--                                    janela 24h (por hora) · 7d · 30d (padrão) · 90d (por dia, fuso de São Paulo)
--   fn_dev_tv_graficos()             séries de 30 dias, pizzas, anéis por vertical, barras por Code e prazos legais
-- SÓ LEITURA: nenhuma escrita, nenhum snapshot (não chama fn_vertical_progresso_serie, que grava), nenhuma função
-- chamada por linha (fn_dev_central_barras é chamada UMA vez). Mesma régua das irmãs: SECURITY DEFINER guardada por
-- fn_dev_painel_pode_ver, REVOKE de PUBLIC/anon, EXECUTE só para authenticated. Aditiva: funções NOVAS + chaves NOVAS
-- de ajuda (ON CONFLICT DO NOTHING).
--
-- Regras de cada número (todas sobre dado gravado; nada estimado):
--   • dia = data em America/Sao_Paulo.
--   • PRs prontas esperando (fim do dia D) = PRs com 'pronta' ≤ D e sem 'publicada'/'fechada' ≤ D (erp_dev_entrega, 150 d).
--   • min de main vermelha/dia = soma dos trechos vermelhos de erp_esteira_portao_hist recortados no dia.
--   • tempo de ciclo/dia = mediana (h) de aberta (ou pronta, se não houve aberta) → publicada das PRs publicadas no dia.
--   • tempo de decisão/dia = mediana (h): revisor = 1ª pronta → 1ª decisão "MERGE AUTORIZADO"/"AJUSTE" da PR
--     (erp_contexto_projeto categoria 'decisao'); sócios = entrada na bandeja → OK (erp_pr_bandeja → erp_pr_aprovacao);
--     OK de núcleo = pedido → OK (erp_agente_mensagem ok_ceo_pedido_em → ok_ceo_em).
--   • retrabalho/dia = % das PRs publicadas no dia que tiveram decisão "AJUSTE(S)" antes de publicar.
--   • essenciais atendidos por vertical/dia = requisitos 'essencial' de blueprint_tela_requisito cujo status no fim do dia
--     é 'atendido': a avaliação mais recente de blueprint_tela_cobertura até ali; sem avaliação, o status_baseline
--     (mesma conta de hoje: Revenda 83,8% · P&M 63,3% · GE 13,7% · Hub 11,0%).
--   • publicado por vertical = publicações do período classificadas pelo título da PR (regra no CASE abaixo).
--   • chamados por carteira = v_chamado_code_responsavel (mesma base de fn_infra_chamados_por_code).
--   • situação das PRs = erp_esteira_pr_estado (≠ mergeada) + decisão "AJUSTE" mais recente.
--   • anéis = % essenciais atendidos (meta 95%) + empresas reais em uso (fn_dev_central_barras.em_uso_empresas) +
--     versão do documento mestre vigente (erp_documento_vertical). Vertical sem blueprint (Oficina) = null → "—".
--   • barras por Code = PRs abertas (último evento aberta/pronta, 90 d) contra o limite 10, publicadas hoje, estado
--     (rodando / parado > 2 h / voltou) por erp_code_execucao_log e o que está fazendo agora (mensagem em andamento).
--   • prazos legais = radar legislativo ativo (tag radar_legislativo, título [RADAR]) crítico/alto com data em refs.vigencia.

CREATE OR REPLACE FUNCTION public.fn_dev_tv_publicacoes(p_janela text DEFAULT '30d')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_agora timestamptz := now();
  v_jan   text := CASE WHEN p_janela IN ('24h','7d','30d','90d') THEN p_janela ELSE '30d' END;
  v_hora  boolean := (p_janela = '24h');
  v_ini   timestamptz;
  v_out   jsonb;
BEGIN
  IF NOT public.fn_dev_painel_pode_ver() THEN
    RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
  END IF;
  v_ini := CASE v_jan
             WHEN '24h' THEN date_trunc('hour', v_agora) - interval '23 hours'
             ELSE (((v_agora AT TIME ZONE 'America/Sao_Paulo')::date
                    - (CASE v_jan WHEN '7d' THEN 6 WHEN '90d' THEN 89 ELSE 29 END))::timestamp AT TIME ZONE 'America/Sao_Paulo')
           END;

  WITH
  baldes AS (
    SELECT b AS ini,
           to_char(CASE WHEN v_hora THEN b AT TIME ZONE 'America/Sao_Paulo' ELSE (b AT TIME ZONE 'America/Sao_Paulo') END,
                   CASE WHEN v_hora THEN 'YYYY-MM-DD"T"HH24' ELSE 'YYYY-MM-DD' END) AS rotulo
    FROM generate_series(v_ini, v_agora, CASE WHEN v_hora THEN interval '1 hour' ELSE interval '1 day' END) b),
  ev AS (
    SELECT DISTINCT ON (pr_numero, evento) pr_numero, evento, coalesce(nullif(code, ''), 'não identificado') AS code, ocorrido_em,
           to_char(CASE WHEN v_hora THEN ocorrido_em AT TIME ZONE 'America/Sao_Paulo' ELSE (ocorrido_em AT TIME ZONE 'America/Sao_Paulo') END,
                   CASE WHEN v_hora THEN 'YYYY-MM-DD"T"HH24' ELSE 'YYYY-MM-DD' END) AS rotulo
    FROM erp_dev_entrega
    WHERE evento IN ('aberta','publicada') AND ocorrido_em >= v_ini AND ocorrido_em <= v_agora
    ORDER BY pr_numero, evento, ocorrido_em),
  por_code AS (
    SELECT rotulo, code, count(*) AS n FROM ev WHERE evento = 'publicada' GROUP BY 1, 2),
  tot AS (
    SELECT rotulo, count(*) FILTER (WHERE evento = 'aberta') AS abertas, count(*) FILTER (WHERE evento = 'publicada') AS publicadas
    FROM ev GROUP BY 1)
  SELECT jsonb_build_object(
    'ok', true,
    'gerado_em', v_agora,
    'janela', v_jan,
    'por_hora', v_hora,
    'codes', coalesce((SELECT jsonb_agg(code ORDER BY n DESC) FROM (SELECT code, sum(n) AS n FROM por_code GROUP BY code) c), '[]'::jsonb),
    'serie', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'rotulo', b.rotulo,
               'abertas', coalesce(t.abertas, 0),
               'publicadas', coalesce(t.publicadas, 0),
               'por_code', coalesce((SELECT jsonb_object_agg(p.code, p.n) FROM por_code p WHERE p.rotulo = b.rotulo), '{}'::jsonb))
             ORDER BY b.ini)
      FROM (SELECT DISTINCT ON (rotulo) rotulo, ini FROM baldes ORDER BY rotulo, ini) b
      LEFT JOIN tot t ON t.rotulo = b.rotulo), '[]'::jsonb),
    'total_publicadas', (SELECT count(*) FROM ev WHERE evento = 'publicada'),
    'total_abertas', (SELECT count(*) FROM ev WHERE evento = 'aberta')
  ) INTO v_out;
  RETURN v_out;
END $$;

REVOKE ALL ON FUNCTION public.fn_dev_tv_publicacoes(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_dev_tv_publicacoes(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_dev_tv_graficos()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_agora timestamptz := now();
  v_hoje  date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_out   jsonb;
  v_barras jsonb;
BEGIN
  IF NOT public.fn_dev_painel_pode_ver() THEN
    RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
  END IF;
  -- empresas reais em uso por vertical: UMA chamada à função existente (só lê)
  BEGIN
    SELECT jsonb_object_agg(area_slug, em_uso_empresas) INTO v_barras FROM public.fn_dev_central_barras() WHERE NOT em_uso_sem_dado;
  EXCEPTION WHEN OTHERS THEN v_barras := '{}'::jsonb;
  END;

  WITH
  dias AS (
    SELECT d::date AS dia,
           (d::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS ini,
           least(((d::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'), v_agora) AS fim
    FROM generate_series(v_hoje - 29, v_hoje, interval '1 day') d),
  -- ── PRs: primeira de cada evento ───────────────────────────────────────────────────────────────────────────
  ev AS (
    SELECT pr_numero,
           min(ocorrido_em) FILTER (WHERE evento = 'aberta') AS aberta,
           min(ocorrido_em) FILTER (WHERE evento = 'pronta') AS pronta,
           min(ocorrido_em) FILTER (WHERE evento = 'publicada') AS publicada,
           min(ocorrido_em) FILTER (WHERE evento IN ('publicada','fechada')) AS fim,
           (array_agg(titulo ORDER BY ocorrido_em DESC))[1] AS titulo
    FROM erp_dev_entrega WHERE ocorrido_em > v_agora - interval '150 days' GROUP BY pr_numero),
  dec AS (
    SELECT pr, tipo, criado_em FROM (
      SELECT coalesce(substring(CASE WHEN jsonb_typeof(refs) = 'object' THEN refs->>'pr' END FROM '([0-9]{3,6})'),
                      substring(titulo FROM '#([0-9]{3,6})'))::int AS pr,
             CASE WHEN titulo ~* '^\s*(MERGE AUTORIZADO|AUTORIZAD[AO])' THEN 'autorizado'
                  WHEN titulo ~* '^\s*AJUSTES?\M' THEN 'ajuste' END AS tipo,
             criado_em
      FROM erp_contexto_projeto
      WHERE categoria = 'decisao' AND criado_em > v_agora - interval '150 days'
        AND ((jsonb_typeof(refs) = 'object' AND refs ? 'pr') OR titulo ~ '#[0-9]{3,6}')) d
    WHERE pr IS NOT NULL AND tipo IS NOT NULL),
  dec1 AS (SELECT pr, min(criado_em) AS primeira FROM dec GROUP BY pr),
  -- ── séries de 30 dias ──────────────────────────────────────────────────────────────────────────────────────
  s_prontas AS (
    SELECT d.dia, count(e.pr_numero) AS n
    FROM dias d LEFT JOIN ev e ON e.pronta <= d.fim AND (e.fim IS NULL OR e.fim > d.fim)
    GROUP BY d.dia),
  portao AS (
    SELECT verde, mudou_em AS ini, coalesce(lead(mudou_em) OVER (ORDER BY mudou_em), v_agora) AS fim
    FROM erp_esteira_portao_hist WHERE mudou_em > v_agora - interval '32 days'),
  s_vermelho AS (
    SELECT d.dia, round(coalesce(sum(EXTRACT(EPOCH FROM (least(p.fim, d.fim) - greatest(p.ini, d.ini))) / 60)
                        FILTER (WHERE p.verde = false AND p.fim > d.ini AND p.ini < d.fim), 0)::numeric, 0) AS min
    FROM dias d LEFT JOIN portao p ON p.fim > d.ini AND p.ini < d.fim
    GROUP BY d.dia),
  pubs AS (
    SELECT e.*, (e.publicada AT TIME ZONE 'America/Sao_Paulo')::date AS dia
    FROM ev e WHERE e.publicada >= (SELECT min(ini) FROM dias)),
  s_ciclo AS (
    SELECT dia, round((percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (publicada - coalesce(aberta, pronta))) / 3600))::numeric, 1) AS h
    FROM pubs WHERE coalesce(aberta, pronta) IS NOT NULL AND coalesce(aberta, pronta) <= publicada GROUP BY dia),
  s_retrab AS (
    SELECT p.dia, round(100.0 * count(*) FILTER (WHERE EXISTS (SELECT 1 FROM dec x WHERE x.pr = p.pr_numero AND x.tipo = 'ajuste' AND x.criado_em <= p.publicada)) / count(*), 1) AS pct
    FROM pubs p GROUP BY p.dia),
  s_dec_rev AS (
    SELECT (d.primeira AT TIME ZONE 'America/Sao_Paulo')::date AS dia,
           round((percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (d.primeira - e.pronta)) / 3600))::numeric, 1) AS h
    FROM dec1 d JOIN ev e ON e.pr_numero = d.pr
    WHERE e.pronta IS NOT NULL AND d.primeira >= e.pronta AND d.primeira >= (SELECT min(ini) FROM dias)
    GROUP BY 1),
  s_dec_soc AS (
    SELECT (a.aprovado_em AT TIME ZONE 'America/Sao_Paulo')::date AS dia,
           round((percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (a.aprovado_em - b.entrou_em)) / 3600))::numeric, 1) AS h
    FROM erp_pr_aprovacao a JOIN erp_pr_bandeja b ON b.pr_numero = a.pr_numero
    WHERE a.aprovado_em >= (SELECT min(ini) FROM dias) AND a.aprovado_em >= b.entrou_em
    GROUP BY 1),
  s_dec_nucleo AS (
    SELECT (m.ok_ceo_em AT TIME ZONE 'America/Sao_Paulo')::date AS dia,
           round((percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (m.ok_ceo_em - m.ok_ceo_pedido_em)) / 3600))::numeric, 1) AS h
    FROM erp_agente_mensagem m
    WHERE m.ok_ceo_em >= (SELECT min(ini) FROM dias) AND m.ok_ceo_pedido_em IS NOT NULL AND m.ok_ceo_em >= m.ok_ceo_pedido_em
    GROUP BY 1),
  -- essenciais atendidos por vertical no fim de cada dia (avaliação mais recente até ali; sem avaliação = baseline)
  req AS (
    SELECT id, vertical, criado_em, status_baseline FROM blueprint_tela_requisito WHERE prioridade = 'essencial'),
  cob AS (
    SELECT c.requisito_id, c.status, c.avaliado_em,
           coalesce(lead(c.avaliado_em) OVER (PARTITION BY c.requisito_id ORDER BY c.avaliado_em), 'infinity'::timestamptz) AS ate
    FROM blueprint_tela_cobertura c JOIN req r ON r.id = c.requisito_id),
  st AS (  -- status de cada requisito avaliado no fim de cada dia (junção por intervalo, sem subconsulta por linha)
    SELECT d.dia, c.requisito_id, c.status FROM dias d JOIN cob c ON c.avaliado_em <= d.fim AND c.ate > d.fim),
  s_ess AS (
    SELECT d.dia, r.vertical,
           count(*) AS total,
           count(*) FILTER (WHERE coalesce(st.status, r.status_baseline) = 'atendido') AS atendidos
    FROM dias d JOIN req r ON r.criado_em <= d.fim
    LEFT JOIN st ON st.dia = d.dia AND st.requisito_id = r.id
    GROUP BY d.dia, r.vertical),
  -- ── pizzas ───────────────────────────────────────────────────────────────────────────────────────────────
  pubs30 AS (
    SELECT CASE
             WHEN lower(titulo) ~ '\m(hub|obras?|projetos|quantitativo|bom)\M' THEN 'Hub'
             WHEN lower(titulo) ~ '(\mpm\M|p&m)' THEN 'P&M'
             WHEN lower(titulo) ~ '\mrevenda' THEN 'Revenda'
             WHEN lower(titulo) ~ '(\mehs\M|\mnr-?[0-9]|compliance)' THEN 'PS EHS'
             WHEN lower(titulo) ~ '(industri|\mmanut)' THEN 'Indústria'
             WHEN lower(titulo) ~ '\moficina' THEN 'Oficina'
             WHEN lower(titulo) ~ '(\mge\M|financeir|fiscal|compras|\mrh\M|folha|orcament|or[çc]amento|nf-?e|nfs-?e|contabil|cadastro)' THEN 'Gestão Empresarial'
             WHEN lower(titulo) ~ '(\mdev\M|esteira|\mfila|gate|e2e|conserto|workflow|\mci\M|aceita[çc][aã]o|quarentena)' THEN 'Esteira e infra'
             ELSE 'Outros' END AS vertical
    FROM pubs),
  situacao AS (
    SELECT CASE
             WHEN x.ajuste THEN 'em ajuste'
             WHEN e.estado = 'esperando' THEN 'prontas'
             WHEN e.estado = 'fora-da-rodada' AND e.motivo ~* '(autoriza|revis|revisor)' THEN 'em revisão'
             WHEN e.estado = 'fora-da-rodada' THEN 'bloqueadas'
             ELSE 'fora (rascunho/não publicar)' END AS situacao
    FROM erp_esteira_pr_estado e
    LEFT JOIN LATERAL (SELECT (SELECT tipo FROM dec WHERE dec.pr = e.pr_numero ORDER BY criado_em DESC LIMIT 1) = 'ajuste' AS ajuste) x ON true
    WHERE e.estado <> 'mergeada'),
  -- ── anéis por vertical ──────────────────────────────────────────────────────────────────────────────────────
  ess_hoje AS (
    SELECT vertical, total, atendidos FROM s_ess WHERE dia = v_hoje),
  aneis AS (
    SELECT v.chave, v.nome, v.doc, v.uso,
           h.total, h.atendidos,
           CASE WHEN h.total > 0 THEN round(100.0 * h.atendidos / h.total, 1) END AS pct,
           (SELECT versao FROM erp_documento_vertical dv WHERE dv.vertical = v.doc AND dv.vigente LIMIT 1) AS doc_versao,
           (SELECT status FROM erp_documento_vertical dv WHERE dv.vertical = v.doc AND dv.vigente LIMIT 1) AS doc_status,
           (v_barras ->> v.uso)::int AS clientes
    FROM (VALUES
      ('revenda_veiculos', 'Revenda', 'revenda_veiculos', 'revenda_veiculos', 1),
      ('pm', 'P&M', 'pm', 'pm', 2),
      ('gestao_empresarial', 'Gestão Empresarial', 'gestao_empresarial', 'gestao_empresarial', 3),
      ('hub_projetos', 'Hub', 'hub', 'hub', 4),
      ('ehs', 'PS EHS', 'compliance', 'compliance', 5),
      ('industria', 'Indústria', 'industria', 'industrial', 6),
      ('oficina', 'Oficina', 'oficina', 'oficina', 7)
    ) AS v(chave, nome, doc, uso, ordem)
    LEFT JOIN ess_hoje h ON h.vertical = v.chave
    ORDER BY v.ordem),
  -- ── barras por Code ─────────────────────────────────────────────────────────────────────────────────────────
  codes AS (
    SELECT agente, nome_exibicao, papel, pausado FROM erp_agente_papel
    UNION
    SELECT c, NULL, 'socio', NULL FROM unnest(ARRAY['jordana-code','rodrigo-code','gilberto-chamados']) c
    WHERE NOT EXISTS (SELECT 1 FROM erp_agente_papel p WHERE p.agente = c)),
  ult_ev AS (
    SELECT DISTINCT ON (pr_numero) pr_numero, coalesce(nullif(code, ''), 'não identificado') AS code, evento
    FROM erp_dev_entrega WHERE ocorrido_em > v_agora - interval '90 days' ORDER BY pr_numero, ocorrido_em DESC),
  abertas AS (SELECT code, count(*) AS n FROM ult_ev WHERE evento IN ('aberta','pronta') GROUP BY code),
  pub_hoje AS (
    SELECT coalesce(nullif(code, ''), 'não identificado') AS code, count(DISTINCT pr_numero) AS n FROM erp_dev_entrega
    WHERE evento = 'publicada' AND ocorrido_em >= (v_hoje::timestamp AT TIME ZONE 'America/Sao_Paulo') GROUP BY 1),
  exec AS (
    SELECT agente, iniciada_em, coalesce(encerrada_em, iniciada_em) AS fim, encerrada_em, o_que_fez,
           lag(coalesce(encerrada_em, iniciada_em)) OVER (PARTITION BY agente ORDER BY iniciada_em) AS fim_ant,
           row_number() OVER (PARTITION BY agente ORDER BY iniciada_em DESC) AS rn
    FROM erp_code_execucao_log WHERE iniciada_em > v_agora - interval '7 days'),
  exec_ult AS (SELECT * FROM exec WHERE rn = 1),
  agora_msg AS (
    SELECT DISTINCT ON (para) para, assunto FROM erp_agente_mensagem
    WHERE status = 'em_andamento' AND NOT coalesce(arquivada, false) ORDER BY para, atualizado_em DESC NULLS LAST),
  barras AS (
    SELECT c.agente, coalesce(c.nome_exibicao, c.agente) AS nome, c.papel, coalesce(c.pausado, false) AS pausado,
           coalesce(a.n, 0) AS abertas, coalesce(p.n, 0) AS publicadas_hoje,
           x.iniciada_em AS ultima_exec, x.encerrada_em,
           CASE
             WHEN x.agente IS NULL THEN 'sem registro'
             WHEN v_agora - x.fim > interval '2 hours' AND (x.encerrada_em IS NOT NULL OR v_agora - x.iniciada_em > interval '2 hours') THEN 'parado'
             WHEN x.fim_ant IS NOT NULL AND x.iniciada_em - x.fim_ant > interval '2 hours' AND v_agora - x.iniciada_em < interval '2 hours' THEN 'voltou'
             ELSE 'rodando' END AS estado,
           left(coalesce(m.assunto, x.o_que_fez), 90) AS fazendo
    FROM codes c
    LEFT JOIN abertas a ON a.code = c.agente
    LEFT JOIN pub_hoje p ON p.code = c.agente
    LEFT JOIN exec_ult x ON x.agente = c.agente
    LEFT JOIN agora_msg m ON m.para = c.agente),
  -- ── prazos legais ──────────────────────────────────────────────────────────────────────────────────────────
  prazos AS (
    SELECT titulo, prioridade, d AS data, (d - v_hoje) AS dias
    FROM (SELECT regexp_replace(c.titulo, '^\[RADAR\]\s*', '') AS titulo, c.prioridade,
                 (substring(c.refs->>'vigencia' FROM '([0-9]{4}-[0-9]{2}-[0-9]{2})'))::date AS d
          FROM erp_contexto_projeto c
          WHERE 'radar_legislativo' = ANY (c.tags) AND c.titulo ILIKE '[RADAR]%' AND c.status = 'ativo'
            AND c.prioridade IN ('critica','alta') AND jsonb_typeof(c.refs) = 'object') z
    WHERE d IS NOT NULL AND d >= v_hoje - 7)
  SELECT jsonb_build_object(
    'ok', true,
    'gerado_em', v_agora,
    'dias', (SELECT jsonb_agg(dia ORDER BY dia) FROM dias),
    'linhas', jsonb_build_object(
      'prontas_esperando', (SELECT jsonb_agg(n ORDER BY dia) FROM s_prontas),
      'min_vermelho', (SELECT jsonb_agg(min ORDER BY dia) FROM s_vermelho),
      'ciclo_h', (SELECT jsonb_agg(c.h ORDER BY d.dia) FROM dias d LEFT JOIN s_ciclo c ON c.dia = d.dia),
      'decisao_revisor_h', (SELECT jsonb_agg(c.h ORDER BY d.dia) FROM dias d LEFT JOIN s_dec_rev c ON c.dia = d.dia),
      'decisao_socios_h', (SELECT jsonb_agg(c.h ORDER BY d.dia) FROM dias d LEFT JOIN s_dec_soc c ON c.dia = d.dia),
      'decisao_nucleo_h', (SELECT jsonb_agg(c.h ORDER BY d.dia) FROM dias d LEFT JOIN s_dec_nucleo c ON c.dia = d.dia),
      'retrabalho_pct', (SELECT jsonb_agg(c.pct ORDER BY d.dia) FROM dias d LEFT JOIN s_retrab c ON c.dia = d.dia),
      'essenciais_pct', coalesce((SELECT jsonb_object_agg(vertical, serie) FROM (
          SELECT vertical, jsonb_agg(CASE WHEN total > 0 THEN round(100.0 * atendidos / total, 1) END ORDER BY dia) AS serie
          FROM s_ess WHERE vertical IN ('revenda_veiculos','pm','gestao_empresarial','hub_projetos','ehs','industria')
          GROUP BY vertical) z), '{}'::jsonb)
    ),
    'pizzas', jsonb_build_object(
      'publicado_por_vertical', coalesce((SELECT jsonb_agg(jsonb_build_object('nome', vertical, 'n', n) ORDER BY n DESC)
                                         FROM (SELECT vertical, count(*) AS n FROM pubs30 GROUP BY 1) z), '[]'::jsonb),
      'chamados_por_carteira', coalesce((SELECT jsonb_agg(jsonb_build_object('nome',
                                           CASE code_responsavel WHEN 'jordana-code' THEN 'Jordana' WHEN 'rodrigo-code' THEN 'Rodrigo' ELSE 'Gilberto' END,
                                           'n', n, 'esperando_ps', esp) ORDER BY n DESC)
                                         FROM (SELECT code_responsavel, count(*) AS n, count(*) FILTER (WHERE esperando_ps) AS esp
                                               FROM v_chamado_code_responsavel GROUP BY 1) z), '[]'::jsonb),
      'situacao_prs', coalesce((SELECT jsonb_agg(jsonb_build_object('nome', situacao, 'n', n) ORDER BY n DESC)
                               FROM (SELECT situacao, count(*) AS n FROM situacao GROUP BY 1) z), '[]'::jsonb)
    ),
    'aneis', coalesce((SELECT jsonb_agg(jsonb_build_object('chave', chave, 'nome', nome, 'pct', pct, 'atendidos', atendidos, 'total', total,
                                         'clientes', clientes, 'doc_versao', doc_versao, 'doc_status', doc_status))
                       FROM aneis), '[]'::jsonb),
    'codes', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.pausado, b.abertas DESC, b.agente) FROM barras b), '[]'::jsonb),
    'limite_prs', 10,
    'prazos', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.data, p.prioridade) FROM prazos p), '[]'::jsonb)
  ) INTO v_out;
  RETURN v_out;
END $$;

REVOKE ALL ON FUNCTION public.fn_dev_tv_graficos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_dev_tv_graficos() TO authenticated;

COMMENT ON FUNCTION public.fn_dev_tv_publicacoes(text) IS
  'Central em modo TV (PR-2): publicações por Code + abertas × publicadas, 24h/7d/30d/90d. Só leitura; equipe PS.';
COMMENT ON FUNCTION public.fn_dev_tv_graficos() IS
  'Central em modo TV (PR-2): séries de 30 dias, pizzas, anéis por vertical, barras por Code e prazos legais. Só leitura; equipe PS.';

-- RD-95: "?" de cada gráfico novo
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('dev.tv.publicacoes', '/dashboard/dev', 'Central ao vivo · gráficos', 'Publicações', 'Escolha o período: 24 h (por hora), 7, 30 ou 90 dias (por dia). O padrão é 30 dias.',
  'Barras: PRs publicadas na main em cada dia, empilhadas por Code. Linha: PRs abertas no mesmo dia. Linha acima das barras por vários dias = entra mais do que sai.',
  '30 dias com 120 publicadas ontem, metade do Dev 5.', 'Contar a mesma PR duas vezes: cada PR conta uma vez, no dia em que publicou.', 'dev', 10, 'publicado'),
 ('dev.tv.linhas', '/dashboard/dev', 'Central ao vivo · gráficos', 'Tendências de 30 dias', 'Nada a preencher.',
  'Uma linha por medida, dia a dia: PRs prontas esperando no fim do dia, minutos de main vermelha, tempo de ciclo (aberta → publicada, mediana), tempo de decisão (revisor, sócios e OK de núcleo, mediana) e retrabalho (% das publicadas que tiveram AJUSTE antes).',
  'Prontas esperando subindo de 90 para 160 em 15 dias.', 'Ler dia sem ponto como zero: sem ponto quer dizer que não houve caso naquele dia.', 'dev', 11, 'publicado'),
 ('dev.tv.essenciais', '/dashboard/dev', 'Central ao vivo · gráficos', 'Essenciais por vertical rumo a 95%', 'Nada a preencher.',
  'Parte dos requisitos essenciais do blueprint de cada vertical que estão atendidos no fim de cada dia (última avaliação até ali; sem avaliação, a situação de partida). A linha tracejada é a meta de 95%.',
  'Revenda 83,8% · P&M 63,3%.', 'Comparar com a nota da tela: aqui é requisito essencial atendido, não nota.', 'dev', 12, 'publicado'),
 ('dev.tv.pizzas', '/dashboard/dev', 'Central ao vivo · gráficos', 'Divisões', 'Nada a preencher.',
  'Publicado por vertical nos últimos 30 dias (pelo título da PR), chamados abertos por carteira (Jordana, Rodrigo, Gilberto) e situação das PRs abertas (prontas, em revisão, em ajuste, bloqueadas, fora).',
  'Chamados: Jordana 48, Rodrigo 43, Gilberto 29.', 'Achar que "Outros" é erro: é PR cujo título não diz a vertical.', 'dev', 13, 'publicado'),
 ('dev.tv.aneis', '/dashboard/dev', 'Central ao vivo · gráficos', 'Verticais', 'Nada a preencher.',
  'Cada anel é uma vertical: % dos requisitos essenciais atendidos (meta 95%), quantas empresas reais usam a vertical e a versão do documento mestre vigente. "—" quando a vertical ainda não tem blueprint.',
  'Hub 11,0% · 3 clientes · documento v32.', 'Ler "—" como 0%: é falta de blueprint, não zero.', 'dev', 14, 'publicado'),
 ('dev.tv.codes', '/dashboard/dev', 'Central ao vivo · gráficos', 'Codes', 'Nada a preencher.',
  'Por Code: PRs abertas contra o limite de 10 (vermelho acima), estado (rodando, parado = mais de 2 h sem rodar, voltou), o que está fazendo agora e quantas publicou hoje. Inclui os Codes dos sócios, o revisor e a esteira.',
  'Dev 3 com 12 abertas (acima do limite), rodando, 4 publicadas hoje.', 'Achar que parado é erro: Code pausado ou sem tarefa também fica parado.', 'dev', 15, 'publicado'),
 ('dev.tv.prazos', '/dashboard/dev', 'Central ao vivo · gráficos', 'Prazos legais', 'Nada a preencher.',
  'Contagem regressiva das leis e normas do radar legislativo marcadas como críticas ou altas que têm data. Vencido aparece em vermelho até 7 dias depois.',
  'NT 2026.005 — faltam 9 dias.', 'Achar que o prazo é da PS: é a data da norma; o que falta fazer está no radar.', 'dev', 16, 'publicado')
ON CONFLICT (chave) DO NOTHING;
