-- P&M · tela 135 · item (2): "esforço pelas ações no sistema ... limitados pela jornada ou pelo ponto
-- e distribuídos entre os jobs do dia" (status_baseline = parcial).
--
-- GAP: a migration 20261203201545 fez o PREVIEW (fn_pm_dia_esforco_inferido) respeitar o teto pela
-- jornada da própria pessoa, mas o caminho que REALMENTE GRAVA os blocos no "Meu dia"
-- (fn_pm_dia_sugerir_esforco) não aplicava teto nenhum: o dia montado podia passar da jornada, ficando
-- incoerente com o preview e com a regra do item (2).
--
-- Esta fatia faz o caminho de GRAVAÇÃO respeitar a MESMA jornada:
--   * jornada = agency_equipe.jornada_horas_dia da pessoa (quando > 0); senão 8h; 0 = sem teto.
--   * o que ainda cabe no dia = jornada − horas já lançadas no dia (qualquer origem, não excluídas).
--   * se os blocos sugeridos passam desse limite, cada bloco é encolhido proporcionalmente (o fim só
--     diminui, então os blocos continuam sem se sobrepor entre si — a distribuição greedy é preservada).
--   * jornada ≤ 0 ou nada a sugerir → comportamento anterior (fator 1,0).
-- A LGPD (só o próprio dia, exceto admin), a guarda de empresa e a idempotência (não sugere sobre hora
-- que já existe) ficam intactas. O retorno ganha jornada_horas e teto_aplicado para a tela/auditoria.
--
-- Aditiva: CREATE OR REPLACE do corpo vivo; mesma assinatura (uuid, uuid, date). Grants reafirmados.

CREATE OR REPLACE FUNCTION public.fn_pm_dia_sugerir_esforco(p_company_id uuid, p_user_id uuid DEFAULT NULL::uuid, p_data date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user        uuid    := COALESCE(p_user_id, auth.uid());
  v_data        date    := COALESCE(p_data, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_criados     int     := 0;
  v_jornada_h   numeric;          -- jornada/dia da pessoa (agency_equipe) ou 8; 0 = sem teto
  v_ja_logado_h numeric;          -- horas já lançadas no dia (qualquer origem, não excluídas)
  v_teto_ok     boolean := false; -- true quando o teto da jornada reduziu as sugestões
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Faça login' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  -- LGPD: só o PRÓPRIO dia, exceto admin (mesma regra de fn_pm_dia_fechamento / _esforco_inferido).
  IF v_user IS DISTINCT FROM auth.uid() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'sugerir_esforco_so_proprio_dia';
  END IF;

  -- TETO PELA JORNADA DA PRÓPRIA PESSOA (item 2): jornada cadastrada manda; sem cadastro → 8h.
  SELECT GREATEST(COALESCE((SELECT e.jornada_horas_dia
                              FROM public.agency_equipe e
                             WHERE e.company_id = p_company_id AND e.user_id = v_user
                             LIMIT 1), 8), 0)
    INTO v_jornada_h;

  -- horas que a pessoa já tem no dia (manual/confirmada/conector/sugestão anterior): o teto é o que SOBRA.
  SELECT COALESCE(SUM(t.horas), 0)
    INTO v_ja_logado_h
    FROM public.agency_timesheet t
   WHERE t.company_id = p_company_id AND t.user_id = v_user
     AND t.excluido_em IS NULL AND t.data = v_data;

  WITH RECURSIVE ev AS (
    -- comentário escrito pela pessoa no job
    SELECT c.job_id, c.criado_em AS ts
      FROM public.agency_job_comentarios c
     WHERE c.company_id = p_company_id AND c.autor_id = v_user
       AND c.excluido_em IS NULL AND c.job_id IS NOT NULL
       AND (c.criado_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data
    UNION ALL
    -- troca de etapa/status do job feita pela pessoa
    SELECT h.job_id, h.mudou_em
      FROM public.agency_job_status_hist h
     WHERE h.company_id = p_company_id AND h.mudou_por = v_user
       AND h.job_id IS NOT NULL
       AND (h.mudou_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data
  ),
  ord AS (
    -- novo bloco quando o intervalo desde a ação anterior (mesmo job) passa de 30 min
    SELECT job_id, ts,
           CASE WHEN LAG(ts) OVER (PARTITION BY job_id ORDER BY ts) IS NULL
                 OR EXTRACT(EPOCH FROM (ts - LAG(ts) OVER (PARTITION BY job_id ORDER BY ts)))/60.0 > 30
                THEN 1 ELSE 0 END AS novo
      FROM ev
  ),
  grp AS (
    SELECT job_id, ts, SUM(novo) OVER (PARTITION BY job_id ORDER BY ts) AS bloco
      FROM ord
  ),
  blocos AS (
    -- início = 1ª ação − 10 min (preparo), fim = última ação
    SELECT job_id, bloco,
           MIN(ts) - interval '10 minutes' AS inicio,
           MAX(ts)                         AS fim,
           COUNT(*)                        AS eventos
      FROM grp
     GROUP BY job_id, bloco
  ),
  -- só mantém o bloco se NÃO há apontamento existente da pessoa (qualquer job) sobrepondo o intervalo
  cand AS (
    SELECT b.job_id, b.inicio, b.fim, b.eventos
      FROM blocos b
     WHERE b.job_id IS NOT NULL
       AND b.fim > b.inicio
       AND NOT EXISTS (
         SELECT 1 FROM public.agency_timesheet t
          WHERE t.company_id = p_company_id AND t.user_id = v_user
            AND t.excluido_em IS NULL
            AND COALESCE(t.inicio_em, t.created_at)           < b.fim
            AND COALESCE(t.fim_em, t.inicio_em, t.created_at) > b.inicio
       )
  ),
  seq AS (
    SELECT c.job_id, c.inicio, c.fim, c.eventos,
           row_number() OVER (ORDER BY c.inicio, c.fim, c.job_id) AS rn
      FROM cand c
  ),
  -- varredura greedy: corta o início de cada bloco para o fim do último já colocado → sem sobreposição
  walk AS (
    SELECT rn, job_id, eventos, inicio, fim,
           inicio AS eff_inicio,
           fim    AS run_max
      FROM seq
     WHERE rn = 1
    UNION ALL
    SELECT s.rn, s.job_id, s.eventos, s.inicio, s.fim,
           GREATEST(s.inicio, w.run_max) AS eff_inicio,
           GREATEST(w.run_max, s.fim)    AS run_max
      FROM walk w
      JOIN seq s ON s.rn = w.rn + 1
  ),
  -- minutos brutos de cada bloco efetivo (já sem sobreposição)
  w2 AS (
    SELECT w.job_id, w.eventos, w.eff_inicio,
           EXTRACT(EPOCH FROM (w.fim - w.eff_inicio))/60.0 AS min_bruto
      FROM walk w
     WHERE w.fim > w.eff_inicio
  ),
  tot AS ( SELECT COALESCE(SUM(min_bruto), 0) AS min_novo FROM w2 ),
  -- fator do teto: encolhe os blocos para caberem no que sobra da jornada (0 = sem teto)
  fator AS (
    SELECT CASE
             WHEN v_jornada_h <= 0 THEN 1.0::numeric
             WHEN (SELECT min_novo FROM tot) <= 0 THEN 1.0::numeric
             ELSE LEAST(1.0, GREATEST(v_jornada_h * 60.0 - v_ja_logado_h * 60.0, 0)
                             / (SELECT min_novo FROM tot))
           END AS f
  ),
  ins AS (
    INSERT INTO public.agency_timesheet
      (company_id, job_id, user_id, data, horas, descricao, inicio_em, fim_em, origem, confianca)
    SELECT p_company_id, w.job_id, v_user, v_data,
           round((w.min_bruto * fat.f) / 60.0, 2),
           'Sugerido pelas ações no sistema (' || w.eventos || ')',
           w.eff_inicio,
           w.eff_inicio + ((w.min_bruto * fat.f) * interval '1 minute'),
           'sistema', 'baixa'
      FROM w2 w CROSS JOIN fator fat
     -- bloco totalmente consumido pelo anterior ou pelo teto (ou curto demais) não vira linha
     WHERE round((w.min_bruto * fat.f) / 60.0, 2) >= 0.01
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM ins), (SELECT f < 1.0 FROM fator)
    INTO v_criados, v_teto_ok;

  RETURN jsonb_build_object(
    'ok',                true,
    'company_id',        p_company_id,
    'user_id',           v_user,
    'data',              v_data,
    'jornada_horas',     v_jornada_h,
    'teto_aplicado',     COALESCE(v_teto_ok, false),
    'sugestoes_criadas', v_criados
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_dia_sugerir_esforco(uuid, uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_dia_sugerir_esforco(uuid, uuid, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_dia_sugerir_esforco(uuid, uuid, date) TO authenticated;
