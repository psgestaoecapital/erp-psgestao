-- Central de Desenvolvimento em MODO TV · PR-1 (topo + ação + feed) — aprovado pelo CEO 05/12.
-- Code: code-desenvolvedor-3
--
-- UMA leitura agregada para o topo do painel de parede (/dashboard/dev, aba "Ao vivo"): última publicação, faixa da
-- main no tempo (24 h · 7 d · 30 d), faixa de ação ("espera você" / "espera os sócios"), os 4 mostradores e o feed
-- "Acontecendo agora". SÓ LEITURA: nenhuma escrita, nenhum snapshot, nenhuma função chamada por linha.
-- Mesma régua das irmãs (fn_esteira_saude / fn_esteira_diagnostico): SECURITY DEFINER guardada por
-- fn_dev_painel_pode_ver (equipe PS ativa), REVOKE de PUBLIC/anon, EXECUTE só para authenticated.
-- Aditiva: função NOVA + chaves NOVAS de ajuda (ON CONFLICT DO NOTHING). Sem DDL em objeto existente.
--
-- Fontes (todas já existentes):
--   erp_dev_entrega ............ publicações (evento='publicada'), entrada da PR (aberta/pronta)
--   erp_esteira_portao_hist .... cor da main no tempo (verde/vermelho + spec que falhou); antes do 1º registro = sem dado
--   erp_dev_main_teste (id=1) .. cor ATUAL da main
--   erp_esteira_pr_estado ...... fila (esperando) e bandeja do revisor reservada ao CEO (estado 'aguardando_ceo')
--   erp_contexto_projeto ....... decisões (categoria 'decisao': "MERGE AUTORIZADO #N", "AJUSTE(S) …", "RECUSADA/REPROVADA/NÃO AUTORIZADA …")
--                                e radar legislativo (tag 'radar_legislativo')
--   erp_pr_bandeja / erp_pr_aprovacao  bandeja dos sócios (mesmo critério de fn_pr_bandeja_listar)
--   erp_agente_mensagem ........ pedidos de OK de sócio/CEO abertos (mesmo critério de fn_pr_bandeja_listar.nucleo)
--   erp_documento_vertical ..... documento mestre vigente em rascunho (= para aprovar)
--   v_chamado_code_responsavel . chamados abertos por carteira (mesma base de fn_infra_chamados_por_code)
--   sugestoes / sugestao_mensagem  chamado novo / respondido (feed; sem chamado interno e sem empresa DEMO — os chamados
--                                que a aceitação cria na DEMO não poluem o feed)
--   erp_code_execucao_log ...... Code parou (> 2 h sem execução) / voltou; robô travou

CREATE OR REPLACE FUNCTION public.fn_dev_tv_topo(p_janela text DEFAULT '24h')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_agora  timestamptz := now();
  v_int    interval := CASE p_janela WHEN '7d' THEN interval '7 days' WHEN '30d' THEN interval '30 days' ELSE interval '24 hours' END;
  v_ini    timestamptz;
  v_out    jsonb;
BEGIN
  IF NOT public.fn_dev_painel_pode_ver() THEN
    RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
  END IF;
  v_ini := v_agora - v_int;

  WITH
  -- ── publicações ──────────────────────────────────────────────────────────────────────────────────────────────
  ult_pub AS (
    SELECT pr_numero, titulo, code, ocorrido_em FROM erp_dev_entrega
    WHERE evento = 'publicada' ORDER BY ocorrido_em DESC LIMIT 1),
  pubs_jan AS (
    SELECT DISTINCT ON (pr_numero) pr_numero, ocorrido_em, titulo, code FROM erp_dev_entrega
    WHERE evento = 'publicada' AND ocorrido_em > v_ini ORDER BY pr_numero, ocorrido_em DESC),
  pubs_24 AS (
    SELECT DISTINCT ON (pr_numero) pr_numero, ocorrido_em, titulo, code FROM erp_dev_entrega
    WHERE evento = 'publicada' AND ocorrido_em > v_agora - interval '24 hours' ORDER BY pr_numero, ocorrido_em DESC),
  gaps AS (
    SELECT EXTRACT(EPOCH FROM (ocorrido_em - lag(ocorrido_em) OVER (ORDER BY ocorrido_em))) / 60 AS gap FROM erp_dev_entrega
    WHERE evento = 'publicada' AND ocorrido_em > v_agora - interval '24 hours'),
  -- ── main no tempo (janela escolhida) ─────────────────────────────────────────────────────────────────────────
  -- o estado no início da janela é o último registro ANTES dela (sem registro = sem dado, cinza)
  ev AS (
    SELECT v_ini AS mudou_em,
           (SELECT h.verde FROM erp_esteira_portao_hist h WHERE h.mudou_em <= v_ini ORDER BY h.mudou_em DESC LIMIT 1) AS verde,
           (SELECT h.spec_falha FROM erp_esteira_portao_hist h WHERE h.mudou_em <= v_ini ORDER BY h.mudou_em DESC LIMIT 1) AS spec_falha
    UNION ALL
    SELECT mudou_em, verde, spec_falha FROM erp_esteira_portao_hist WHERE mudou_em > v_ini),
  ev_mud AS (  -- funde registros repetidos da mesma cor num segmento só
    SELECT mudou_em, verde, spec_falha,
           (verde IS DISTINCT FROM lag(verde) OVER (ORDER BY mudou_em)) AS muda
    FROM ev),
  seg_raw AS (
    SELECT mudou_em, verde, spec_falha, sum(CASE WHEN muda THEN 1 ELSE 0 END) OVER (ORDER BY mudou_em) AS grp FROM ev_mud),
  seg AS (
    SELECT min(mudou_em) AS ini, verde, (array_agg(spec_falha ORDER BY mudou_em) FILTER (WHERE spec_falha IS NOT NULL))[1] AS spec_falha, grp
    FROM seg_raw GROUP BY grp, verde),
  seg_fim AS (
    SELECT ini, coalesce(lead(ini) OVER (ORDER BY ini), v_agora) AS fim, verde, spec_falha FROM seg),
  -- registros vermelhos da janela (cada um é uma rodada do teste da main que voltou vermelha)
  red_rows AS (
    SELECT mudou_em, spec_falha, (lag(verde) OVER (ORDER BY mudou_em) IS DISTINCT FROM false) AS queda
    FROM ev WHERE mudou_em > v_ini OR verde IS NOT NULL),
  -- 24 h fixas para os mostradores (mesma conta de fn_esteira_saude: minutos vermelhos nas últimas 24 h)
  ev24 AS (
    SELECT v_agora - interval '24 hours' AS mudou_em,
           (SELECT h.verde FROM erp_esteira_portao_hist h WHERE h.mudou_em <= v_agora - interval '24 hours' ORDER BY h.mudou_em DESC LIMIT 1) AS verde
    UNION ALL
    SELECT mudou_em, verde FROM erp_esteira_portao_hist WHERE mudou_em > v_agora - interval '24 hours'),
  seg24 AS (SELECT verde, mudou_em, coalesce(lead(mudou_em) OVER (ORDER BY mudou_em), v_agora) AS ate FROM ev24),
  verm24 AS (
    SELECT coalesce(sum(EXTRACT(EPOCH FROM (ate - mudou_em)) / 60) FILTER (WHERE verde = false), 0) AS min_v,
           coalesce(sum(EXTRACT(EPOCH FROM (ate - mudou_em)) / 60) FILTER (WHERE verde IS NULL), 0) AS min_sem
    FROM seg24),
  quedas24 AS (SELECT count(*) AS registros FROM erp_esteira_portao_hist WHERE verde = false AND mudou_em > v_agora - interval '24 hours'),
  -- ── fila e chamados ──────────────────────────────────────────────────────────────────────────────────────────
  fila AS (
    SELECT count(*) AS esperando,
           (SELECT min(d.ocorrido_em) FROM erp_dev_entrega d
             WHERE d.evento IN ('aberta','pronta') AND d.pr_numero IN (SELECT pr_numero FROM erp_esteira_pr_estado WHERE estado = 'esperando')) AS mais_antiga
    FROM erp_esteira_pr_estado WHERE estado = 'esperando'),
  cham AS (
    SELECT count(*) AS abertos, count(*) FILTER (WHERE esperando_ps) AS esperando_ps FROM v_chamado_code_responsavel),
  -- ── decisões (o que o Eng. Chefe já autorizou ou devolveu) ───────────────────────────────────────────────────
  dec AS (
    SELECT DISTINCT ON (pr) pr, tipo, titulo, criado_em, patch_id FROM (
      SELECT coalesce(substring(CASE WHEN jsonb_typeof(refs) = 'object' THEN refs->>'pr' END FROM '([0-9]{3,6})'),
                      substring(titulo FROM '#([0-9]{3,6})'))::int AS pr,
             CASE WHEN titulo ~* '^\s*MERGE AUTORIZADO' OR titulo ~* '^\s*AUTORIZAD[AO]' THEN 'autorizado'
                  WHEN titulo ~* '^\s*AJUSTES?\M' THEN 'ajuste'
                  WHEN titulo ~* '^\s*(RECUSADA|REPROVADA|N[AÃ]O AUTORIZADA)' THEN 'recusado'
                  ELSE NULL END AS tipo,
             titulo, criado_em, refs->>'patch_id' AS patch_id
      FROM erp_contexto_projeto
      WHERE categoria = 'decisao' AND criado_em > v_agora - interval '30 days'
        AND ((jsonb_typeof(refs) = 'object' AND refs ? 'pr') OR titulo ~ '#[0-9]{3,6}')) d
    WHERE pr IS NOT NULL AND tipo IS NOT NULL
    ORDER BY pr, criado_em DESC),
  -- PR ainda aberta = tem entrada em erp_dev_entrega e nenhum 'publicada'/'fechada'
  pr_fim AS (
    SELECT DISTINCT pr_numero FROM erp_dev_entrega
    WHERE evento IN ('publicada','fechada') AND pr_numero IN (SELECT pr FROM dec)),
  pr_tit AS (
    SELECT DISTINCT ON (pr_numero) pr_numero, titulo, url, code FROM erp_dev_entrega
    WHERE pr_numero IN (SELECT pr FROM dec) ORDER BY pr_numero, ocorrido_em DESC),
  -- ── bandeja dos sócios (mesmo critério de fn_pr_bandeja_listar) ──────────────────────────────────────────────
  bandeja AS (
    SELECT b.pr_numero, b.titulo, b.code, b.url, b.entrou_em, b.patch_id,
           d.tipo AS marca, d.criado_em AS marca_em
    FROM erp_pr_bandeja b
    LEFT JOIN dec d ON d.pr = b.pr_numero
    WHERE b.situacao = 'aguardando'
      AND NOT EXISTS (SELECT 1 FROM erp_pr_aprovacao a WHERE a.pr_numero = b.pr_numero)),
  pedidos AS (
    SELECT m.id, m.para, m.assunto, m.criado_em, m.chamado_numero
    FROM erp_agente_mensagem m
    LEFT JOIN sugestoes s ON s.id = m.sugestao_id OR (m.sugestao_id IS NULL AND s.numero = m.chamado_numero)
    WHERE m.requer_ok_ceo AND m.ok_ceo_em IS NULL AND NOT coalesce(m.arquivada, false)
      AND m.status NOT IN ('concluida','recusada')
      AND (m.ok_ceo_pedido_em IS NOT NULL OR m.pedido_ok_socio IS NOT NULL)
      AND coalesce(s.status, '') NOT IN ('concluida','arquivada','duplicada')),
  -- ── feed "Acontecendo agora" (últimas 24 h) ──────────────────────────────────────────────────────────────────
  exec24 AS (
    SELECT agente, iniciada_em, coalesce(encerrada_em, iniciada_em) AS fim, resultado, motivo_parada, erro,
           lead(iniciada_em) OVER (PARTITION BY agente ORDER BY iniciada_em) AS prox
    FROM erp_code_execucao_log WHERE iniciada_em > v_agora - interval '26 hours'),
  feed AS (
    SELECT 'publicacao'::text AS tipo, ocorrido_em AS em,
           '#' || pr_numero || ' publicada' AS titulo, left(titulo, 110) AS detalhe, false AS critico, 'cadencia'::text AS ligado
    FROM pubs_24
    UNION ALL
    SELECT CASE WHEN verde THEN 'main_verde' ELSE 'main_vermelha' END, mudou_em,
           CASE WHEN verde THEN 'Main voltou ao verde' ELSE 'Main ficou vermelha' END,
           CASE WHEN verde THEN NULL ELSE coalesce(spec_falha, 'spec não informada') END,
           NOT verde, 'main'
    FROM (SELECT mudou_em, verde, spec_falha, lag(verde) OVER (ORDER BY mudou_em) AS ant FROM erp_esteira_portao_hist
          WHERE mudou_em > v_agora - interval '25 hours') t
    WHERE mudou_em > v_agora - interval '24 hours' AND verde IS DISTINCT FROM ant
    UNION ALL
    SELECT 'chamado_novo', s.created_at, 'Chamado #' || s.numero || ' aberto', left(s.titulo, 110),
           s.prioridade = 'critica', 'chamados'
    FROM sugestoes s LEFT JOIN companies co ON co.id = s.company_id
    WHERE s.created_at > v_agora - interval '24 hours' AND NOT coalesce(s.interno, false) AND NOT coalesce(co.is_demo, false)
    UNION ALL
    SELECT 'chamado_respondido', x.criado_em, 'Chamado #' || x.numero || ' respondido pela PS', left(x.titulo, 110), false, 'chamados'
    FROM (SELECT DISTINCT ON (m.sugestao_id) m.criado_em, s.numero, s.titulo FROM sugestao_mensagem m
          JOIN sugestoes s ON s.id = m.sugestao_id
          LEFT JOIN companies co ON co.id = s.company_id
          WHERE m.criado_em > v_agora - interval '24 hours' AND m.papel = 'ps' AND NOT coalesce(m.nota_interna, false)
            AND NOT coalesce(s.interno, false) AND NOT coalesce(co.is_demo, false)
          ORDER BY m.sugestao_id, m.criado_em DESC) x
    UNION ALL
    SELECT 'radar', c.criado_em, 'Radar legislativo · ' || c.prioridade, left(regexp_replace(c.titulo, '^\[RADAR\]\s*', ''), 130),
           c.prioridade = 'critica', NULL
    FROM erp_contexto_projeto c
    WHERE 'radar_legislativo' = ANY (c.tags) AND c.titulo ILIKE '[RADAR]%' AND c.criado_em > v_agora - interval '24 hours'
    UNION ALL
    SELECT 'decisao', c.criado_em, 'Decisão', left(c.titulo, 130), false, 'fila'
    FROM erp_contexto_projeto c WHERE c.categoria = 'decisao' AND c.criado_em > v_agora - interval '24 hours'
    UNION ALL
    SELECT 'decisao_socio', a.aprovado_em, 'OK de sócio · #' || a.pr_numero, a.aprovado_nome || ' · ' || a.decisao, false, 'fila'
    FROM erp_pr_aprovacao a WHERE a.aprovado_em > v_agora - interval '24 hours'
    UNION ALL
    SELECT 'code_voltou', prox, coalesce(p.nome_exibicao, e.agente) || ' voltou',
           'parado ' || round(EXTRACT(EPOCH FROM (prox - fim)) / 3600, 1) || ' h', false, NULL
    FROM exec24 e LEFT JOIN erp_agente_papel p ON p.agente = e.agente
    WHERE prox IS NOT NULL AND prox - fim > interval '2 hours' AND prox > v_agora - interval '24 hours'
    UNION ALL
    SELECT 'code_parou', fim + interval '2 hours', coalesce(p.nome_exibicao, e.agente) || ' parou',
           'sem execução há ' || round(EXTRACT(EPOCH FROM (v_agora - fim)) / 3600, 1) || ' h', true, NULL
    FROM exec24 e LEFT JOIN erp_agente_papel p ON p.agente = e.agente
    WHERE prox IS NULL AND v_agora - fim > interval '2 hours' AND coalesce(p.pausado, false) = false
      AND fim + interval '2 hours' > v_agora - interval '24 hours'
    UNION ALL
    SELECT 'robo_falhou', fim, coalesce(p.nome_exibicao, e.agente) || ' travou',
           left(coalesce(e.motivo_parada, e.erro, 'sem motivo registrado'), 130), true, NULL
    FROM exec24 e LEFT JOIN erp_agente_papel p ON p.agente = e.agente
    WHERE e.resultado = 'travou' AND e.fim > v_agora - interval '24 hours'
  )
  SELECT jsonb_build_object(
    'ok', true,
    'gerado_em', v_agora,
    'janela', CASE p_janela WHEN '7d' THEN '7d' WHEN '30d' THEN '30d' ELSE '24h' END,
    'janela_ini', v_ini,
    'ultima_pub', (SELECT jsonb_build_object('pr', pr_numero, 'titulo', titulo, 'code', code, 'em', ocorrido_em) FROM ult_pub),
    'main', jsonb_build_object(
      'atual', (SELECT jsonb_build_object('verde', verde, 'desde', desde, 'spec_falha', spec_falha) FROM erp_dev_main_teste WHERE id = 1),
      'segmentos', coalesce((SELECT jsonb_agg(jsonb_build_object('ini', ini, 'fim', fim, 'verde', verde, 'spec_falha', spec_falha) ORDER BY ini) FROM seg_fim), '[]'::jsonb),
      'vermelhos', coalesce((SELECT jsonb_agg(jsonb_build_object('em', mudou_em, 'spec_falha', spec_falha, 'queda', queda) ORDER BY mudou_em)
                             FROM red_rows WHERE mudou_em > v_ini AND mudou_em IN (SELECT mudou_em FROM erp_esteira_portao_hist WHERE verde = false AND mudou_em > v_ini)), '[]'::jsonb),
      'publicacoes', coalesce((SELECT jsonb_agg(jsonb_build_object('em', ocorrido_em, 'pr', pr_numero) ORDER BY ocorrido_em) FROM pubs_jan), '[]'::jsonb),
      'min_vermelho', round((SELECT coalesce(sum(EXTRACT(EPOCH FROM (fim - ini)) / 60) FILTER (WHERE verde = false), 0) FROM seg_fim)::numeric, 0),
      'min_sem_dado', round((SELECT coalesce(sum(EXTRACT(EPOCH FROM (fim - ini)) / 60) FILTER (WHERE verde IS NULL), 0) FROM seg_fim)::numeric, 0)
    ),
    'mostradores', jsonb_build_object(
      'pubs_24h', (SELECT count(*) FROM pubs_24),
      'cadencia_min', round((SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY gap) FROM gaps WHERE gap IS NOT NULL)::numeric, 0),
      'min_vermelho_24h', round((SELECT min_v FROM verm24)::numeric, 0),
      'min_sem_dado_24h', round((SELECT min_sem FROM verm24)::numeric, 0),
      'main_verde_pct_24h', round((100.0 * (1 - (SELECT min_v FROM verm24) / 1440.0))::numeric, 1),
      'registros_vermelhos_24h', (SELECT registros FROM quedas24),
      'quedas_24h', (SELECT count(*) FROM (SELECT verde, lag(verde) OVER (ORDER BY mudou_em) AS ant, mudou_em FROM ev24) q
                      WHERE verde = false AND ant IS DISTINCT FROM false AND mudou_em > v_agora - interval '24 hours'),
      'fila_esperando', (SELECT esperando FROM fila),
      'fila_mais_antiga_em', (SELECT mais_antiga FROM fila),
      'fila_mais_antiga_dias', (SELECT round((EXTRACT(EPOCH FROM (v_agora - mais_antiga)) / 86400)::numeric, 1) FROM fila),
      'chamados_abertos', (SELECT abertos FROM cham),
      'chamados_esperando_ps', (SELECT esperando_ps FROM cham)
    ),
    'acao', jsonb_build_object(
      'merge_autorizado', coalesce((SELECT jsonb_agg(jsonb_build_object('pr', d.pr, 'titulo', coalesce(t.titulo, d.titulo), 'url', t.url,
                              'patch_id', d.patch_id, 'em', d.criado_em) ORDER BY d.criado_em)
                            FROM dec d LEFT JOIN pr_tit t ON t.pr_numero = d.pr
                            WHERE d.tipo = 'autorizado' AND d.criado_em > v_agora - interval '7 days'
                              AND d.pr NOT IN (SELECT pr_numero FROM pr_fim)
                              AND EXISTS (SELECT 1 FROM erp_esteira_pr_estado e WHERE e.pr_numero = d.pr AND e.estado <> 'mergeada')), '[]'::jsonb),
      'para_fechar', coalesce((SELECT jsonb_agg(jsonb_build_object('pr', d.pr, 'titulo', coalesce(t.titulo, d.titulo), 'url', t.url, 'em', d.criado_em) ORDER BY d.criado_em)
                            FROM dec d LEFT JOIN pr_tit t ON t.pr_numero = d.pr
                            WHERE d.tipo = 'recusado' AND d.pr NOT IN (SELECT pr_numero FROM pr_fim)
                              AND EXISTS (SELECT 1 FROM erp_esteira_pr_estado e WHERE e.pr_numero = d.pr AND e.estado <> 'mergeada')), '[]'::jsonb),
      'aguardando_ceo', coalesce((SELECT jsonb_agg(jsonb_build_object('pr', e.pr_numero, 'motivo', left(e.motivo, 140), 'em', e.atualizado_em) ORDER BY e.atualizado_em)
                            FROM erp_esteira_pr_estado e WHERE e.estado = 'aguardando_ceo'), '[]'::jsonb),
      'docs_aprovar', coalesce((SELECT jsonb_agg(jsonb_build_object('vertical', vertical, 'versao', versao, 'titulo', titulo, 'em', criado_em) ORDER BY criado_em)
                            FROM erp_documento_vertical WHERE vigente AND status = 'rascunho'), '[]'::jsonb),
      'bandeja_socios', coalesce((SELECT jsonb_agg(jsonb_build_object('pr', pr_numero, 'titulo', titulo, 'code', code, 'url', url,
                              'entrou_em', entrou_em, 'marca', marca, 'marca_em', marca_em) ORDER BY entrou_em) FROM bandeja), '[]'::jsonb),
      'pedidos_ok', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'para', para, 'assunto', left(assunto, 120),
                              'em', criado_em, 'chamado', chamado_numero) ORDER BY criado_em) FROM pedidos), '[]'::jsonb)
    ),
    'feed', coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.critico DESC, f.em DESC)
                      FROM (SELECT * FROM feed WHERE em <= v_agora ORDER BY em DESC LIMIT 80) f), '[]'::jsonb)
  ) INTO v_out;
  RETURN v_out;
END $$;

REVOKE ALL ON FUNCTION public.fn_dev_tv_topo(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_dev_tv_topo(text) TO authenticated;

COMMENT ON FUNCTION public.fn_dev_tv_topo(text) IS
  'Central de Desenvolvimento em modo TV (PR-1): topo, faixa da main, faixa de ação, mostradores e feed. Só leitura; equipe PS (fn_dev_painel_pode_ver).';

-- RD-95: "?" de cada indicador novo da aba "Ao vivo"
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('dev.tv.ultima_pub', '/dashboard/dev', 'Central ao vivo', 'Última PR publicada', 'Nada a preencher.',
  'Tempo corrido desde a última PR que entrou na main. Verde até 15 min, amarelo de 15 a 45 min, vermelho acima de 45 min: vermelho quer dizer que a esteira parou de publicar. Zera e pisca quando entra publicação nova.',
  '#7705 publicada há 6 min: verde.', 'Achar que vermelho é erro da última PR: é tempo sem publicar, a causa costuma estar na fila ou na main.', 'dev', 1, 'publicado'),
 ('dev.tv.faixa_main', '/dashboard/dev', 'Central ao vivo', 'Main no tempo', 'Escolha o período: 24 h, 7 dias ou 30 dias.',
  'Cada trecho da barra é a cor da main naquele horário: verde = teste da main passando, vermelho = teste da main quebrado, cinza = sem registro. Tracinho em cima = uma publicação; marca embaixo = rodada vermelha (passe o mouse ou toque para ver a spec que falhou).',
  '24 h com 3 trechos vermelhos somando 500 min.', 'Confundir cinza com verde: cinza é falta de registro, não é main saudável.', 'dev', 2, 'publicado'),
 ('dev.tv.acao', '/dashboard/dev', 'Central ao vivo', 'Faixa de ação', 'Nada a preencher.',
  'Só aparece quando alguém precisa agir. "Espera você": autorização de merge pronta para colar, PR para fechar, PR reservada ao CEO e documento mestre para aprovar. "Espera os sócios": PRs da bandeja e pedidos de OK. Cada PR mostra se o Eng. Chefe já autorizou ou devolveu para ajuste, para ninguém aprovar duas vezes.',
  '16 PRs esperando OK de sócio, 3 já autorizadas.', 'Aprovar de novo uma PR já marcada como autorizada.', 'dev', 3, 'publicado'),
 ('dev.tv.cadencia', '/dashboard/dev', 'Central ao vivo', 'Cadência', 'Nada a preencher.',
  'Minutos entre uma publicação e a seguinte (mediana das últimas 24 h). Quanto menor, mais rápido a esteira entrega.',
  '9 min entre publicações, 119 publicadas em 24 h.', 'Ler como tempo de uma PR do começo ao fim: é só o intervalo entre publicações.', 'dev', 4, 'publicado'),
 ('dev.tv.main_verde', '/dashboard/dev', 'Central ao vivo', '% main verde (24 h)', 'Nada a preencher.',
  'Parte das últimas 24 h em que o teste da main não estava vermelho: 1 − minutos vermelhos ÷ 1440.',
  '500 min vermelhos → 65,3% verde.', 'Achar que 100% quer dizer zero erro de tela: mede só o teste da main.', 'dev', 5, 'publicado'),
 ('dev.tv.fila', '/dashboard/dev', 'Central ao vivo', 'Fila esperando', 'Nada a preencher.',
  'PRs prontas que a fila de publicação ainda não pegou, e há quantos dias está a mais antiga delas.',
  '108 esperando, a mais antiga há 29 dias.', 'Somar com as PRs fora da rodada: aqui só entram as que esperam a vez.', 'dev', 6, 'publicado'),
 ('dev.tv.chamados', '/dashboard/dev', 'Central ao vivo', 'Chamados abertos', 'Nada a preencher.',
  'Chamados de cliente ainda não concluídos (sem os internos) e, deles, quantos esperam a PS agir.',
  '120 abertos, 14 esperando a PS.', 'Contar chamado interno: ele não entra aqui.', 'dev', 7, 'publicado'),
 ('dev.tv.feed', '/dashboard/dev', 'Central ao vivo', 'Acontecendo agora', 'Nada a preencher.',
  'Tudo o que aconteceu nas últimas 24 h, mais novo em cima: publicação, chamado novo ou respondido, item do radar legislativo, decisão, Code que parou (mais de 2 h sem rodar) ou voltou, robô que travou e mudança de cor da main. Evento crítico sobe para o topo e faz piscar o mostrador ligado a ele.',
  'Main ficou vermelha · spec financeiro/baixa.spec.ts.', 'Esperar o feed recarregar a página: ele se atualiza sozinho a cada 30 s.', 'dev', 8, 'publicado')
ON CONFLICT (chave) DO NOTHING;
