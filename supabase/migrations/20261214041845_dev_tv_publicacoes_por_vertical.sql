-- Central modo TV (CEO 06/12) · aba "Ao vivo" de /dashboard/dev: o gráfico "Publicações por Code" vira
-- "Publicações por VERTICAL". Classificação pelo ESCOPO do título da PR (erp_dev_entrega.titulo), via a nova
-- função pura fn_dev_vertical_da_pr. fn_dev_tv_publicacoes passa a devolver também a série por vertical.
--
-- ADITIVA e IDEMPOTENTE (RD-52): cria 1 função nova (classificador), faz CREATE OR REPLACE da RPC existente
-- (preserva privilégios e a guarda fn_dev_painel_pode_ver) e atualiza 1 linha de AJUDA (RD-95). Não altera
-- estrutura de tabela, RLS nem dado. Code: desenvolvedor_5_g

-- 1) Classificador puro do vertical de uma PR pelo título (IMMUTABLE, testável no gate).
--    Ordem EXATA definida pelo CEO (primeiro casamento vence); sem casar → "Outros".
--    Normaliza acentos com translate (mantém IMMUTABLE — não depende de dicionário externo).
--    Tokens curtos/ambíguos (ge, pm, os, ci, rh, nr, tv, ibs, cbs, rdo, e2e, dev, job, fee) usam fronteira
--    de palavra (\m \M) para não casar dentro de outra palavra (ex.: "os" dentro de "custos").
CREATE OR REPLACE FUNCTION public.fn_dev_vertical_da_pr(p_titulo text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN t ~ '(rd-?107|radar|fiscal|nf-?e|nfs-?e|\mibs\M|\mcbs\M|pgdas|cgsn)'        THEN 'Fiscal e legal'
    WHEN t ~ '(\mhub\M|obra|projeto|permuta|cronograma|\mrdo\M|quantitativo)'          THEN 'Hub'
    WHEN t ~ '(\mge\M|financeiro|receber|pagar|contabil|conciliacao)'                  THEN 'Gestão Empresarial'
    WHEN t ~ '(\mpm\M|agencia|\mjob|\mfee|pauta)'                                      THEN 'P&M'
    WHEN t ~ '(revenda|renave)'                                                        THEN 'Revenda'
    WHEN t ~ '(oficina|\mos\M)'                                                        THEN 'Oficina'
    WHEN t ~ '(industria|frigorifico|\mrh\M|folha|esocial)'                            THEN 'Indústria e RH'
    WHEN t ~ '(\mehs\M|\mnr\M|\msst\M)'                                                THEN 'EHS'
    WHEN t ~ '(fila|merge|esteira|conserto-main|\me2e\M|quarentena|\mci\M)'            THEN 'Esteira'
    WHEN t ~ '(\mdev\M|central|\mtv\M|\magents?\M|blueprint-geral)'                    THEN 'Núcleo'
    ELSE 'Outros'
  END
  FROM (SELECT translate(lower(coalesce(p_titulo,'')),
               'áàâãäéèêëíìîïóòôõöúùûüç',
               'aaaaaeeeeiiiiooooouuuuc') AS t) s;
$function$;

REVOKE ALL ON FUNCTION public.fn_dev_vertical_da_pr(text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_dev_vertical_da_pr(text) TO authenticated;

-- 2) fn_dev_tv_publicacoes: acrescenta a série POR VERTICAL (por_vertical por balde + lista verticais ordenada
--    por volume). Mantém a guarda fn_dev_painel_pode_ver e o restante do contrato (codes/por_code intactos
--    para compatibilidade). CREATE OR REPLACE preserva os privilégios já concedidos.
CREATE OR REPLACE FUNCTION public.fn_dev_tv_publicacoes(p_janela text DEFAULT '30d'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    SELECT DISTINCT ON (pr_numero, evento) pr_numero, evento,
           coalesce(nullif(code, ''), 'não identificado') AS code,
           public.fn_dev_vertical_da_pr(titulo) AS vertical,
           ocorrido_em,
           to_char(CASE WHEN v_hora THEN ocorrido_em AT TIME ZONE 'America/Sao_Paulo' ELSE (ocorrido_em AT TIME ZONE 'America/Sao_Paulo') END,
                   CASE WHEN v_hora THEN 'YYYY-MM-DD"T"HH24' ELSE 'YYYY-MM-DD' END) AS rotulo
    FROM erp_dev_entrega
    WHERE evento IN ('aberta','publicada') AND ocorrido_em >= v_ini AND ocorrido_em <= v_agora
    ORDER BY pr_numero, evento, ocorrido_em),
  por_code AS (
    SELECT rotulo, code, count(*) AS n FROM ev WHERE evento = 'publicada' GROUP BY 1, 2),
  por_vertical AS (
    SELECT rotulo, vertical, count(*) AS n FROM ev WHERE evento = 'publicada' GROUP BY 1, 2),
  tot AS (
    SELECT rotulo, count(*) FILTER (WHERE evento = 'aberta') AS abertas, count(*) FILTER (WHERE evento = 'publicada') AS publicadas
    FROM ev GROUP BY 1)
  SELECT jsonb_build_object(
    'ok', true,
    'gerado_em', v_agora,
    'janela', v_jan,
    'por_hora', v_hora,
    'codes', coalesce((SELECT jsonb_agg(code ORDER BY n DESC) FROM (SELECT code, sum(n) AS n FROM por_code GROUP BY code) c), '[]'::jsonb),
    'verticais', coalesce((SELECT jsonb_agg(vertical ORDER BY n DESC, vertical) FROM (SELECT vertical, sum(n) AS n FROM por_vertical GROUP BY vertical) v), '[]'::jsonb),
    'serie', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'rotulo', b.rotulo,
               'abertas', coalesce(t.abertas, 0),
               'publicadas', coalesce(t.publicadas, 0),
               'por_code', coalesce((SELECT jsonb_object_agg(p.code, p.n) FROM por_code p WHERE p.rotulo = b.rotulo), '{}'::jsonb),
               'por_vertical', coalesce((SELECT jsonb_object_agg(pv.vertical, pv.n) FROM por_vertical pv WHERE pv.rotulo = b.rotulo), '{}'::jsonb))
             ORDER BY b.ini)
      FROM (SELECT DISTINCT ON (rotulo) rotulo, ini FROM baldes ORDER BY rotulo, ini) b
      LEFT JOIN tot t ON t.rotulo = b.rotulo), '[]'::jsonb),
    'total_publicadas', (SELECT count(*) FROM ev WHERE evento = 'publicada'),
    'total_abertas', (SELECT count(*) FROM ev WHERE evento = 'aberta')
  ) INTO v_out;
  RETURN v_out;
END $function$;

-- Guarda da função SECURITY DEFINER (check-fn-guards): CREATE OR REPLACE preserva os privilégios, mas a régua exige
-- o REVOKE explícito na mesma migration. Espelha os privilégios de produção (só authenticated executa).
REVOKE ALL ON FUNCTION public.fn_dev_tv_publicacoes(text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_dev_tv_publicacoes(text) TO authenticated;

-- 3) Ajuda ("?") do gráfico — explica a regra de classificação por vertical (RD-95). Idempotente por chave.
UPDATE public.erp_ajuda_campo SET
  rotulo          = 'Publicações por vertical',
  o_que_preencher = 'Barras empilhadas das PRs publicadas (merge) por vertical, no período escolhido (24 h, 7 d, 30 d ou 90 d). A linha pontilhada são as PRs abertas e a cheia o total de publicadas.',
  para_que_serve  = 'Mostra de qual produto saiu cada entrega. A vertical vem do escopo do TÍTULO da PR, nesta ordem: Fiscal e legal → Hub → Gestão Empresarial → P&M → Revenda → Oficina → Indústria e RH → EHS → Esteira → Núcleo; o que não casa cai em "Outros".',
  erro_comum      = 'Esperar que uma PR de assunto misto apareça em duas verticais: cada PR entra em uma só (a primeira da ordem). Muitas em "Outros" = a regra precisa de mais um termo.',
  atualizado_em   = now()
WHERE chave = 'dev.tv.publicacoes';
