-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11, prioridade nº 1 da P&M) — Fatia A, slice A1 (fundação de leitura).
-- "Tempo de etapa pela mudança de situação do job" + "entrada/saída por pessoa responsável".
--
-- O QUE ENTREGA: uma RPC somente-leitura que atribui o TEMPO que cada job passou em cada etapa
-- (status) à PESSOA que colocou o job naquela etapa (quem assumiu a responsabilidade pela etapa),
-- agregando por (pessoa, etapa) numa janela. É a base que as fatias A2 (blocos de esforço),
-- A3 (cronômetro), C (fechamento do dia) e D (origem/confiança da hora) consomem.
--
-- COMO (RD-26 · reúso, nada de captura nova): reaproveita 100% a tabela agency_job_status_hist
-- (#4456/FASE-2B, migration 20261114013435): cada transição já guarda para_status, mudou_em e
-- mudou_por. O intervalo de uma etapa é [entrou_em = mudou_em da transição que ENTROU no status,
-- saiu_em = mudou_em da transição seguinte (ou now() se ainda está na etapa)]. A pessoa responsável
-- pelo intervalo é o mudou_por dessa transição de entrada. Nenhuma tabela, coluna, gatilho ou
-- evento novo; nenhum dado de cliente é alterado.
--
-- SEGURANÇA / RD-94.1: ADITIVA — só CREATE OR REPLACE de UMA função NOVA (não existe hoje). Não
-- altera tabela, RLS, grant, gatilho nem função existente; somente-leitura. SECURITY DEFINER com
-- guarda de empresa (fn_agency_assert) + REVOKE anon/public e GRANT só a authenticated/service_role.
-- Não expõe custo/hora nem salário (fica para slice revisado à parte) — só TEMPO e nome.
--
-- ## Base legal (RD-104 · LGPD)
-- Tratamento de dado pessoal de atividade de trabalho (tempo por etapa por pessoa) para medição de
-- produtividade e custo da própria agência. Bases: execução de contrato de trabalho/prestação e
-- legítimo interesse do empregador na gestão da operação (LGPD art. 7º, V e IX). Minimização: só
-- tempo de calendário já registrado pela mudança de status que a própria pessoa fez — SEM captura
-- de tela, de teclas ou de qualquer sinal fora do sistema. Transparência/titular: a pessoa vê o
-- PRÓPRIO tempo; a visão de equipe (p_user_id de terceiros / todos) só é liberada a administrador
-- (o painel do gestor virá em slice revisado à parte).
--
-- RD-38 (prova no PR): lógica provada contra o dado real (company com 4.782 transições, 33 jobs):
-- a RPC devolve tempo por (pessoa, etapa) coerente com fn_pm_job_tempo_etapa (mesma janela de
-- transições por LEAD), nome resolvido por agency_equipe; intervalos com saiu_em <= entrou_em
-- descartados; empresa sem histórico retorna lista vazia (honesto).
-- Code: desenvolvedor_4_g

CREATE OR REPLACE FUNCTION public.fn_pm_tempo_etapa_pessoa(
  p_company_id uuid,
  p_de         timestamptz DEFAULT NULL,   -- início da janela (NULL = sem limite inferior)
  p_ate        timestamptz DEFAULT NULL,   -- fim da janela (NULL = agora)
  p_user_id    uuid        DEFAULT NULL     -- NULL = todas as pessoas (só admin); não-admin é forçado ao próprio
) RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := p_user_id;
  v_out  jsonb;
BEGIN
  -- guarda de empresa (mesmo contrato das demais RPCs da P&M)
  PERFORM public.fn_agency_assert(p_company_id);

  -- LGPD: não-admin só enxerga a si mesmo (nunca a equipe nem outra pessoa)
  IF NOT public.is_admin() THEN
    v_user := auth.uid();
  END IF;

  WITH trans AS (
    SELECT h.job_id,
           h.para_status AS status,
           h.mudou_por   AS pessoa_id,
           h.mudou_em    AS entrou_em,
           LEAD(h.mudou_em) OVER (PARTITION BY h.job_id ORDER BY h.mudou_em, h.id) AS saiu_em
      FROM public.agency_job_status_hist h
     WHERE h.company_id = p_company_id
  ),
  ivl AS (
    SELECT job_id,
           status,
           pessoa_id,
           entrou_em,
           LEAST(COALESCE(saiu_em, now()), COALESCE(p_ate, now())) AS saiu_em
      FROM trans
     WHERE pessoa_id IS NOT NULL
       AND (p_de  IS NULL OR entrou_em >= p_de)
       AND (p_ate IS NULL OR entrou_em <  p_ate)
       AND (v_user IS NULL OR pessoa_id = v_user)
  ),
  dur AS (
    SELECT job_id, status, pessoa_id,
           EXTRACT(EPOCH FROM (saiu_em - entrou_em))::numeric AS segundos
      FROM ivl
     WHERE saiu_em > entrou_em
  ),
  agg AS (
    SELECT d.pessoa_id,
           d.status,
           count(*)                     AS n_intervalos,
           count(DISTINCT d.job_id)     AS n_jobs,
           round(sum(d.segundos), 0)    AS total_segundos,
           round(sum(d.segundos) / 3600.0, 2) AS total_horas
      FROM dur d
     GROUP BY d.pessoa_id, d.status
  )
  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'pessoa_id',      a.pessoa_id,
             'pessoa_nome',    e.nome,
             'status',         a.status,
             'n_intervalos',   a.n_intervalos,
             'n_jobs',         a.n_jobs,
             'total_segundos', a.total_segundos,
             'total_horas',    a.total_horas
           )
           ORDER BY a.total_horas DESC, a.pessoa_id, a.status
         ), '[]'::jsonb)
    INTO v_out
    FROM agg a
    LEFT JOIN public.agency_equipe e
           ON e.user_id = a.pessoa_id
          AND e.company_id = p_company_id
          AND e.excluido_em IS NULL;

  RETURN jsonb_build_object(
    'ok',         true,
    'company_id', p_company_id,
    'de',         p_de,
    'ate',        COALESCE(p_ate, now()),
    'user_id',    v_user,
    'linhas',     COALESCE(v_out, '[]'::jsonb)
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_tempo_etapa_pessoa(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_tempo_etapa_pessoa(uuid, timestamptz, timestamptz, uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_tempo_etapa_pessoa(uuid, timestamptz, timestamptz, uuid) IS
  'P&M · Relógio automático A1: tempo por etapa (status) por pessoa responsável (mudou_por), derivado de agency_job_status_hist. Somente-leitura, guarda por empresa, LGPD (não-admin só vê o próprio).';
