-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11, prioridade nº 1 da P&M) — Fatia C, slice de LEITURA.
-- "Fechamento do dia montado pelo sistema, confirmar com 1 toque."
--
-- O QUE ENTREGA: a RPC que o sistema usa para MONTAR o dia da pessoa pronto para confirmar — junta,
-- por job, as horas que o sistema INFERIU (esforço inferido, fatia A2 / tela 135) com as horas que
-- a pessoa JÁ LANÇOU no dia (agency_timesheet), e entrega uma SUGESTÃO por job para o "confirmar com
-- 1 toque". Nenhuma hora é gravada aqui: esta é a metade de LEITURA da fatia C; a gravação da
-- confirmação (origem='confirmada') é slice à parte (depende da coluna origem da fatia D).
--
-- COMO (RD-26 · reúso, zero captura nova): compõe funções/tabelas JÁ EM PRODUÇÃO —
--   • fn_pm_dia_esforco_inferido (horas inferidas por job no dia, sem clique);
--   • agency_timesheet (horas já lançadas no dia pela pessoa).
-- Não cria tabela/coluna/gatilho; não referencia nada ainda não publicado; não altera dado de cliente.
--
-- SEGURANÇA / RD-94.1: ADITIVA — só CREATE de UMA função NOVA somente-leitura. SECURITY DEFINER +
-- guarda de empresa (fn_agency_assert) + REVOKE anon/public + GRANT só a authenticated/service_role.
-- Não expõe custo/salário (só horas).
--
-- ## Base legal (RD-104 · LGPD)
-- Monta o PRÓPRIO dia de trabalho da pessoa para que ela mesma confirme (transparência e controle do
-- titular). Bases: execução de contrato de trabalho/prestação e legítimo interesse do empregador na
-- gestão da operação (LGPD art. 7º, V e IX). Minimização: só horas já inferidas/lançadas no sistema,
-- sem captura de tela/teclas/localização. A pessoa só vê o PRÓPRIO dia; terceiros/equipe só admin.
--
-- RD-38 (prova no PR): lógica provada contra o dado real (company DEMO b0700000-…-0002): o esforço
-- inferido e as horas lançadas do dia são combinados por job (FULL JOIN), com horas_sugerida =
-- lançada quando já há lançamento, senão inferida; totais conferem com as duas fontes.
-- Code: desenvolvedor_4_g

CREATE OR REPLACE FUNCTION public.fn_pm_dia_fechamento(
  p_company_id uuid,
  p_user_id    uuid DEFAULT NULL,   -- NULL = o próprio usuário logado
  p_data       date DEFAULT NULL    -- NULL = hoje (America/Sao_Paulo)
) RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := COALESCE(p_user_id, auth.uid());
  v_data date := COALESCE(p_data, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_esf  jsonb;
  v_out  jsonb;
  v_tot_inf numeric := 0;
  v_tot_lan numeric := 0;
  v_tot_sug numeric := 0;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  -- LGPD: só o próprio dia, exceto admin
  IF v_user IS DISTINCT FROM auth.uid() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'fechamento_dia_so_proprio_dia';
  END IF;

  -- esforço inferido do dia (fatia A2, já em produção)
  v_esf := public.fn_pm_dia_esforco_inferido(p_company_id, v_user, v_data, 15, 8);

  WITH inf AS (
    SELECT (e->>'job_id')::uuid AS job_id,
           e->>'numero'  AS numero,
           e->>'titulo'  AS titulo,
           COALESCE((e->>'horas')::numeric, 0) AS horas_inferida,
           e->>'confianca' AS confianca
      FROM jsonb_array_elements(COALESCE(v_esf->'jobs', '[]'::jsonb)) e
  ),
  lan AS (
    SELECT t.job_id, round(sum(t.horas), 2) AS horas_lancada
      FROM public.agency_timesheet t
     WHERE t.company_id = p_company_id
       AND t.user_id = v_user
       AND t.data = v_data
       AND t.excluido_em IS NULL
       AND t.job_id IS NOT NULL
     GROUP BY t.job_id
  ),
  comb AS (
    SELECT COALESCE(inf.job_id, lan.job_id) AS job_id,
           inf.numero, inf.titulo, inf.confianca,
           COALESCE(inf.horas_inferida, 0) AS horas_inferida,
           COALESCE(lan.horas_lancada, 0)  AS horas_lancada
      FROM inf
      FULL OUTER JOIN lan ON lan.job_id = inf.job_id
  ),
  fin AS (
    SELECT c.job_id,
           COALESCE(c.numero, j.numero) AS numero,
           COALESCE(c.titulo, j.titulo) AS titulo,
           c.horas_inferida,
           c.horas_lancada,
           (c.horas_lancada > 0) AS ja_lancado,
           CASE WHEN c.horas_lancada > 0 THEN c.horas_lancada ELSE c.horas_inferida END AS horas_sugerida,
           COALESCE(c.confianca, 'baixa') AS confianca
      FROM comb c
      JOIN public.agency_jobs j ON j.id = c.job_id AND j.company_id = p_company_id
  )
  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'job_id',         f.job_id,
             'numero',         f.numero,
             'titulo',         f.titulo,
             'horas_inferida', f.horas_inferida,
             'horas_lancada',  f.horas_lancada,
             'horas_sugerida', f.horas_sugerida,
             'ja_lancado',     f.ja_lancado,
             'confianca',      f.confianca
           )
           ORDER BY f.horas_sugerida DESC, f.numero
         ), '[]'::jsonb),
         COALESCE(sum(f.horas_inferida), 0),
         COALESCE(sum(f.horas_lancada), 0),
         COALESCE(sum(f.horas_sugerida), 0)
    INTO v_out, v_tot_inf, v_tot_lan, v_tot_sug
    FROM fin f;

  RETURN jsonb_build_object(
    'ok',            true,
    'company_id',    p_company_id,
    'user_id',       v_user,
    'data',          v_data,
    'total_inferida', round(v_tot_inf, 2),
    'total_lancada',  round(v_tot_lan, 2),
    'total_sugerida', round(v_tot_sug, 2),
    'jobs',          COALESCE(v_out, '[]'::jsonb)
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_dia_fechamento(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_dia_fechamento(uuid, uuid, date) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_dia_fechamento(uuid, uuid, date) IS
  'P&M · Relógio automático C (leitura): monta o dia da pessoa para confirmar — esforço inferido + horas já lançadas por job, com horas_sugerida. Somente-leitura; a gravação da confirmação é slice à parte. LGPD: só o próprio dia (exceto admin).';
