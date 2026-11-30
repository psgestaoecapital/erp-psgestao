-- PRIORIDADE 04/07 · Relógio automático da P&M — Cronômetro esquecido (fatia 1: detector)
--
-- Cronômetro que passou das 20h ainda rodando: na próxima abertura do sistema pela
-- pessoa, o "Seu dia" (#6234) mostra o aviso "Seu cronômetro ficou ligado desde HH:MM"
-- com as opções: parar na hora da última ação (sugerido), parar agora, informar a hora.
--
-- Esta PR entrega só a LEITURA (detector). O aviso na tela e a ação de parar com a hora
-- escolhida (escrita no agency_timesheet) vêm em PR separada, para não misturar leitura
-- com fluxo de confirmação. Sem cron: a checagem é na abertura da tela (RD-94.1 aditiva).
--
-- Regra de segurança do bloco: nunca mais de 12h num bloco sem a pessoa confirmar — por
-- isso tanto a sugestão quanto o "parar agora" são limitados a inicio_em + 12h, e o flag
-- `limite_12h` avisa a tela de que o relógio já passou do teto de 12h.

CREATE OR REPLACE FUNCTION public.fn_pm_cronometro_esquecido(
  p_company_id uuid,
  p_user_id    uuid        DEFAULT NULL,
  p_agora      timestamptz DEFAULT now()
) RETURNS TABLE(
  timesheet_id   uuid,
  job_id         uuid,
  job_titulo     text,
  inicio_em      timestamptz,
  ultima_acao    timestamptz,
  parar_sugerido timestamptz,
  horas_sugeridas numeric,
  parar_agora    timestamptz,
  horas_agora    numeric,
  limite_12h     boolean,
  motivo         text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_uid uuid;
BEGIN
  -- guarda de empresa (membro ou admin), igual às irmãs do relógio
  PERFORM public.fn_agency_assert(p_company_id);

  -- LGPD: a pessoa só vê o PRÓPRIO cronômetro. Admin pode olhar o de outra pessoa;
  -- qualquer usuário comum tem o p_user_id forçado para o seu próprio id.
  v_uid := COALESCE(p_user_id, auth.uid());
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() AND v_uid IS DISTINCT FROM auth.uid() THEN
    v_uid := auth.uid();
  END IF;
  IF v_uid IS NULL THEN
    RETURN;  -- sem usuário identificado, nada a mostrar
  END IF;

  RETURN QUERY
  WITH rodando AS (
    -- cronômetro aberto (tem início, não tem fim) e já esquecido: começou num dia
    -- anterior OU já passou das 20h do próprio dia de início.
    SELECT t.id, t.job_id, t.inicio_em
    FROM agency_timesheet t
    WHERE t.company_id = p_company_id
      AND t.user_id    = v_uid
      AND t.inicio_em IS NOT NULL
      AND t.fim_em    IS NULL
      AND t.excluido_em IS NULL
      AND ( t.inicio_em::date < p_agora::date
            OR p_agora >= date_trunc('day', t.inicio_em) + interval '20 hours' )
  ),
  acoes AS (
    -- última ação da pessoa no mesmo job depois do início do cronômetro
    -- (mesmos logs usados pela fatia A2: comentários e troca de status).
    SELECT r.id AS ts_id, max(a.ts) AS ultima
    FROM rodando r
    JOIN LATERAL (
      SELECT c.criado_em AS ts
        FROM agency_job_comentarios c
       WHERE c.job_id = r.job_id AND c.autor_id = v_uid AND c.excluido_em IS NULL
         AND c.criado_em >= r.inicio_em AND c.criado_em <= p_agora
      UNION ALL
      SELECT h.mudou_em
        FROM agency_job_status_hist h
       WHERE h.job_id = r.job_id AND h.mudou_por = v_uid
         AND h.mudou_em >= r.inicio_em AND h.mudou_em <= p_agora
    ) a ON true
    GROUP BY r.id
  )
  SELECT
    r.id,
    r.job_id,
    j.titulo,
    r.inicio_em,
    ac.ultima AS ultima_acao,
    -- parar sugerido = última ação (ou o próprio início, se não houve ação),
    -- limitado a +12h e a agora.
    LEAST(COALESCE(ac.ultima, r.inicio_em), r.inicio_em + interval '12 hours', p_agora) AS parar_sugerido,
    round(EXTRACT(epoch FROM (
      LEAST(COALESCE(ac.ultima, r.inicio_em), r.inicio_em + interval '12 hours', p_agora) - r.inicio_em
    )) / 3600.0, 2) AS horas_sugeridas,
    -- parar agora = momento atual, também limitado a +12h (nunca grava mais de 12h).
    LEAST(p_agora, r.inicio_em + interval '12 hours') AS parar_agora,
    round(EXTRACT(epoch FROM (
      LEAST(p_agora, r.inicio_em + interval '12 hours') - r.inicio_em
    )) / 3600.0, 2) AS horas_agora,
    (p_agora > r.inicio_em + interval '12 hours') AS limite_12h,
    CASE WHEN r.inicio_em::date < p_agora::date
         THEN 'ligado desde ' || to_char(r.inicio_em, 'DD/MM HH24:MI')
         ELSE 'ligado desde ' || to_char(r.inicio_em, 'HH24:MI')
    END AS motivo
  FROM rodando r
  LEFT JOIN acoes ac       ON ac.ts_id = r.id
  LEFT JOIN agency_jobs j  ON j.id = r.job_id
  ORDER BY r.inicio_em;
END;
$fn$;

COMMENT ON FUNCTION public.fn_pm_cronometro_esquecido(uuid, uuid, timestamptz) IS
  'P&M relógio automático 04/07: detecta cronômetro aberto esquecido (passou das 20h ou de dia anterior) e sugere parar na última ação, limitado a 12h. Só leitura, só o próprio cronômetro (LGPD).';

REVOKE ALL ON FUNCTION public.fn_pm_cronometro_esquecido(uuid, uuid, timestamptz) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_cronometro_esquecido(uuid, uuid, timestamptz) TO authenticated;
