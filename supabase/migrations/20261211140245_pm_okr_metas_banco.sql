-- P&M · Hub (tela 1, rota /dashboard/pm) · req 57ada1ce — Metas/OKRs mensuráveis ligadas ao trabalho,
-- que atualizam com o progresso.
--
-- Fatia BANCO (a tela vem em PR separada): guarda os Objetivos da agência e seus Resultados-chave (KRs).
-- Cada KR tem um ALVO e uma FONTE. A fonte 'manual' usa um valor digitado; as fontes automáticas
-- ('jobs_concluidos', 'horas_apontadas') leem o trabalho VIVO da empresa dentro do período do objetivo —
-- é assim que o OKR "atualiza com o progresso" sem ninguém redigitar.
--
-- SEGURANÇA / RD-94.1: migration ADITIVA (2 tabelas novas + 5 funções novas). RLS por company_id, sem policy
-- permissiva, REVOKE anon e PUBLIC, GRANT SELECT só a authenticated. Toda escrita passa por função
-- SECURITY DEFINER que valida a empresa (get_user_company_ids) e o usuário (auth.uid), e confere que cada id
-- recebido é da própria empresa. Nada retroativo; só leitura do que já existe (jobs, apontamentos).

BEGIN;

-- 1) Objetivo (o "O" do OKR): uma meta da agência num período.
CREATE TABLE IF NOT EXISTS public.agency_okr (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  titulo          text        NOT NULL,
  descricao       text,
  periodo_inicio  date        NOT NULL,
  periodo_fim     date        NOT NULL,
  responsavel_id  uuid,                                   -- membro da agency_equipe (sem FK: equipe tem soft-delete)
  criado_em       timestamptz NOT NULL DEFAULT now(),
  criado_por      uuid        DEFAULT auth.uid(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  excluido_em     timestamptz,
  CONSTRAINT ck_agency_okr_periodo CHECK (periodo_fim >= periodo_inicio),
  CONSTRAINT ck_agency_okr_titulo CHECK (length(btrim(titulo)) > 0)
);

COMMENT ON TABLE public.agency_okr IS
  'P&M Hub (tela 1): Objetivo (OKR) da agência num período. Escrita só via fn_pm_okr_salvar / fn_pm_okr_excluir.';

CREATE INDEX IF NOT EXISTS ix_agency_okr_company
  ON public.agency_okr (company_id, periodo_fim) WHERE excluido_em IS NULL;

-- 2) Resultado-chave (o "KR"): a medida com alvo e fonte do progresso.
CREATE TABLE IF NOT EXISTS public.agency_okr_kr (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  okr_id        uuid        NOT NULL REFERENCES public.agency_okr(id) ON DELETE CASCADE,
  company_id    uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  titulo        text        NOT NULL,
  fonte         text        NOT NULL DEFAULT 'manual',
  cliente_id    uuid,                                     -- filtro opcional das fontes automáticas (sem FK: cliente pode ser erp/agency)
  alvo          numeric     NOT NULL,
  valor_manual  numeric     NOT NULL DEFAULT 0,
  unidade       text,
  ordem         integer     NOT NULL DEFAULT 0,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  excluido_em   timestamptz,
  CONSTRAINT ck_agency_okr_kr_fonte CHECK (fonte IN ('manual', 'jobs_concluidos', 'horas_apontadas')),
  CONSTRAINT ck_agency_okr_kr_alvo CHECK (alvo > 0),
  CONSTRAINT ck_agency_okr_kr_valor CHECK (valor_manual >= 0),
  CONSTRAINT ck_agency_okr_kr_titulo CHECK (length(btrim(titulo)) > 0)
);

COMMENT ON TABLE public.agency_okr_kr IS
  'P&M Hub (tela 1): Resultado-chave de um OKR. fonte manual (valor digitado) ou automática (lê jobs/horas do período). Escrita só via fn_pm_okr_kr_salvar / fn_pm_okr_kr_excluir.';

CREATE INDEX IF NOT EXISTS ix_agency_okr_kr_okr
  ON public.agency_okr_kr (okr_id) WHERE excluido_em IS NULL;

ALTER TABLE public.agency_okr    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agency_okr_kr ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agency_okr_sel ON public.agency_okr;
CREATE POLICY agency_okr_sel
  ON public.agency_okr
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

DROP POLICY IF EXISTS agency_okr_kr_sel ON public.agency_okr_kr;
CREATE POLICY agency_okr_kr_sel
  ON public.agency_okr_kr
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

REVOKE ALL ON public.agency_okr    FROM anon, PUBLIC;
REVOKE ALL ON public.agency_okr_kr FROM anon, PUBLIC;
GRANT SELECT ON public.agency_okr    TO authenticated;
GRANT SELECT ON public.agency_okr_kr TO authenticated;

-- 3) Salvar Objetivo (insert quando p_id nulo, update caso contrário). Só a própria empresa.
CREATE OR REPLACE FUNCTION public.fn_pm_okr_salvar(
  p_company_id     uuid,
  p_id             uuid,
  p_titulo         text,
  p_descricao      text,
  p_periodo_inicio date,
  p_periodo_fim    date,
  p_responsavel_id uuid DEFAULT NULL
) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Entre de novo para salvar o objetivo.'; END IF;
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem permissão nesta empresa.';
  END IF;
  IF p_titulo IS NULL OR length(btrim(p_titulo)) = 0 THEN RAISE EXCEPTION 'Dê um nome ao objetivo.'; END IF;
  IF p_periodo_inicio IS NULL OR p_periodo_fim IS NULL THEN RAISE EXCEPTION 'Informe o período do objetivo.'; END IF;
  IF p_periodo_fim < p_periodo_inicio THEN RAISE EXCEPTION 'O fim do período não pode ser antes do início.'; END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.agency_okr (company_id, titulo, descricao, periodo_inicio, periodo_fim, responsavel_id)
    VALUES (p_company_id, btrim(p_titulo), NULLIF(btrim(COALESCE(p_descricao,'')),''), p_periodo_inicio, p_periodo_fim, p_responsavel_id)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.agency_okr
       SET titulo = btrim(p_titulo),
           descricao = NULLIF(btrim(COALESCE(p_descricao,'')),''),
           periodo_inicio = p_periodo_inicio,
           periodo_fim = p_periodo_fim,
           responsavel_id = p_responsavel_id,
           atualizado_em = now()
     WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
     RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Objetivo não encontrado nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END;
$function$;

-- 4) Salvar Resultado-chave. Confere que o objetivo é da mesma empresa.
CREATE OR REPLACE FUNCTION public.fn_pm_okr_kr_salvar(
  p_company_id   uuid,
  p_id           uuid,
  p_okr_id       uuid,
  p_titulo       text,
  p_fonte        text,
  p_alvo         numeric,
  p_valor_manual numeric DEFAULT 0,
  p_cliente_id   uuid DEFAULT NULL,
  p_unidade      text DEFAULT NULL,
  p_ordem        integer DEFAULT 0
) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Entre de novo para salvar o resultado-chave.'; END IF;
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem permissão nesta empresa.';
  END IF;
  IF p_okr_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.agency_okr WHERE id = p_okr_id AND company_id = p_company_id AND excluido_em IS NULL
  ) THEN
    RAISE EXCEPTION 'Objetivo não encontrado nesta empresa.';
  END IF;
  IF p_titulo IS NULL OR length(btrim(p_titulo)) = 0 THEN RAISE EXCEPTION 'Dê um nome ao resultado-chave.'; END IF;
  IF COALESCE(p_fonte,'manual') NOT IN ('manual','jobs_concluidos','horas_apontadas') THEN
    RAISE EXCEPTION 'Fonte do progresso inválida.';
  END IF;
  IF p_alvo IS NULL OR p_alvo <= 0 THEN RAISE EXCEPTION 'A meta (alvo) precisa ser maior que zero.'; END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.agency_okr_kr (okr_id, company_id, titulo, fonte, cliente_id, alvo, valor_manual, unidade, ordem)
    VALUES (p_okr_id, p_company_id, btrim(p_titulo), COALESCE(p_fonte,'manual'), p_cliente_id, p_alvo,
            GREATEST(COALESCE(p_valor_manual,0),0), NULLIF(btrim(COALESCE(p_unidade,'')),''), COALESCE(p_ordem,0))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.agency_okr_kr
       SET titulo = btrim(p_titulo),
           fonte = COALESCE(p_fonte,'manual'),
           cliente_id = p_cliente_id,
           alvo = p_alvo,
           valor_manual = GREATEST(COALESCE(p_valor_manual,0),0),
           unidade = NULLIF(btrim(COALESCE(p_unidade,'')),''),
           ordem = COALESCE(p_ordem,0)
     WHERE id = p_id AND company_id = p_company_id AND okr_id = p_okr_id AND excluido_em IS NULL
     RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Resultado-chave não encontrado nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END;
$function$;

-- 5) Excluir (soft-delete) objetivo + seus KRs.
CREATE OR REPLACE FUNCTION public.fn_pm_okr_excluir(p_company_id uuid, p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_ok boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Entre de novo para excluir.'; END IF;
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem permissão nesta empresa.';
  END IF;
  UPDATE public.agency_okr SET excluido_em = now(), atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
   RETURNING true INTO v_ok;
  IF v_ok IS NULL THEN RAISE EXCEPTION 'Objetivo não encontrado nesta empresa.'; END IF;
  UPDATE public.agency_okr_kr SET excluido_em = now()
   WHERE okr_id = p_id AND company_id = p_company_id AND excluido_em IS NULL;
  RETURN true;
END;
$function$;

-- 6) Excluir (soft-delete) um KR.
CREATE OR REPLACE FUNCTION public.fn_pm_okr_kr_excluir(p_company_id uuid, p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_ok boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Entre de novo para excluir.'; END IF;
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem permissão nesta empresa.';
  END IF;
  UPDATE public.agency_okr_kr SET excluido_em = now()
   WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
   RETURNING true INTO v_ok;
  IF v_ok IS NULL THEN RAISE EXCEPTION 'Resultado-chave não encontrado nesta empresa.'; END IF;
  RETURN true;
END;
$function$;

-- 7) Listar os objetivos (não excluídos) com seus KRs e o progresso VIVO de cada um.
--    'manual' usa valor_manual; 'jobs_concluidos' conta jobs concluídos no período; 'horas_apontadas'
--    soma as horas do período. O filtro por cliente aplica-se às fontes automáticas quando cliente_id está preenchido.
CREATE OR REPLACE FUNCTION public.fn_pm_okr_listar(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_json jsonb;
BEGIN
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(obj ORDER BY obj->>'periodo_fim' DESC, obj->>'titulo'), '[]'::jsonb)
    INTO v_json
  FROM (
    SELECT jsonb_build_object(
             'id', o.id,
             'titulo', o.titulo,
             'descricao', o.descricao,
             'periodo_inicio', o.periodo_inicio,
             'periodo_fim', o.periodo_fim,
             'responsavel_id', o.responsavel_id,
             'krs', COALESCE((
               SELECT jsonb_agg(
                        jsonb_build_object(
                          'id', k.id,
                          'titulo', k.titulo,
                          'fonte', k.fonte,
                          'cliente_id', k.cliente_id,
                          'unidade', k.unidade,
                          'alvo', k.alvo,
                          'atual', v.atual,
                          'pct', LEAST(100, round((v.atual / k.alvo) * 100)::int)
                        ) ORDER BY k.ordem, k.criado_em
                      )
               FROM public.agency_okr_kr k
               CROSS JOIN LATERAL (
                 SELECT CASE k.fonte
                   WHEN 'jobs_concluidos' THEN (
                     SELECT count(*)::numeric FROM public.agency_jobs j
                      WHERE j.company_id = o.company_id
                        AND j.excluido_em IS NULL
                        AND j.status = 'concluida'
                        AND j.updated_at::date BETWEEN o.periodo_inicio AND o.periodo_fim
                        AND (k.cliente_id IS NULL OR j.cliente_id = k.cliente_id)
                   )
                   WHEN 'horas_apontadas' THEN (
                     SELECT COALESCE(sum(t.horas),0)::numeric FROM public.agency_timesheet t
                      LEFT JOIN public.agency_jobs j ON j.id = t.job_id
                      WHERE t.company_id = o.company_id
                        AND t.excluido_em IS NULL
                        AND t.data BETWEEN o.periodo_inicio AND o.periodo_fim
                        AND (k.cliente_id IS NULL OR j.cliente_id = k.cliente_id)
                   )
                   ELSE k.valor_manual
                 END AS atual
               ) v
               WHERE k.okr_id = o.id AND k.excluido_em IS NULL
             ), '[]'::jsonb)
           ) AS obj
    FROM public.agency_okr o
    WHERE o.company_id = p_company_id AND o.excluido_em IS NULL
  ) s;

  RETURN v_json;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_okr_salvar(uuid, uuid, text, text, date, date, uuid)        FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_okr_kr_salvar(uuid, uuid, uuid, text, text, numeric, numeric, uuid, text, integer) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_okr_excluir(uuid, uuid)                                      FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_okr_kr_excluir(uuid, uuid)                                   FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_okr_listar(uuid)                                             FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_okr_salvar(uuid, uuid, text, text, date, date, uuid)        TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_okr_kr_salvar(uuid, uuid, uuid, text, text, numeric, numeric, uuid, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_okr_excluir(uuid, uuid)                                      TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_okr_kr_excluir(uuid, uuid)                                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_okr_listar(uuid)                                             TO authenticated;

COMMIT;
