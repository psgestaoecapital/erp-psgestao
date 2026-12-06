-- RD-107 (CEO 06/12) · Prazos legais com "COMO RESOLVER" · modo TV (/dashboard/dev)
-- F2 da P0: o quadro "Prazos legais" do modo TV passa a trazer, por norma, a proxima acao,
-- o responsavel e o bloqueio (colunas de 20261208190245). Unica mudanca no corpo: a CTE
-- "prazos" seleciona cl.proxima_acao / cl.responsavel / cl.bloqueio; to_jsonb(p) ja os
-- serializa para o payload 'prazos'. Resto da funcao identico ao vivo. A ordenacao
-- "responsavel = CEO sobe ao topo" e feita no front (PrazosLegais.tsx). CREATE OR REPLACE,
-- STABLE SECURITY DEFINER, guarda fn_dev_painel_pode_ver() intacta. Aditiva. Code: auditor_pdca_2.

CREATE OR REPLACE FUNCTION public.fn_dev_tv_graficos()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- ── PRs: primeira de cada evento ───────────────────────────────────────────────────────────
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
  -- ── séries de 30 dias ──────────────────────────────────────────────────────────────────────────────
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
  -- ── pizzas ────────────────────────────────────────────────────────────────────────────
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
  -- ── anéis por vertical ────────────────────────────────────────────────────────────────────────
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
  -- ── barras por Code ────────────────────────────────────────────────────────────────────────────────────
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
  -- ── prazos legais (RD-107: fonte = erp_conformidade_legal) ──────────────────────────────────────────────────
  prazos AS (
    SELECT cl.titulo, cl.prioridade, cl.prazo_erp AS data, (cl.prazo_erp - v_hoje) AS dias,
           cl.proxima_acao, cl.responsavel, cl.bloqueio
    FROM erp_conformidade_legal cl
    WHERE cl.prazo_erp IS NOT NULL AND cl.prazo_erp >= v_hoje - 7
      AND cl.prioridade IN ('critica','alta')
      AND cl.situacao NOT IN ('cumprida','nao_se_aplica'))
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
END $function$;

-- Guarda de funções (check-fn-guards): SECURITY DEFINER sem acesso anônimo.
-- Espelha o estado vivo (authenticated/service_role); idempotente, sem mudança de comportamento.
REVOKE ALL ON FUNCTION public.fn_dev_tv_graficos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_dev_tv_graficos() TO authenticated, service_role;
