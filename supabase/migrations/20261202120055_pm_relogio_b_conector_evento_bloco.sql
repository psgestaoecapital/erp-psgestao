-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11, prioridade nº 1 da P&M) — Fatia B (fundação da ingestão).
-- "Conectores com a conta da PRÓPRIA agência: pasta na nuvem, ferramenta de design, agenda — o
--  trabalho feito fora do sistema vira hora do job, com origem 'conector'. Sem conector ligado,
--  nada quebra."  (Eng. Chefe, caixa desenvolvimento, 28/11)
--
-- CONTEXTO: o REGISTRO do conector já existe (agency_integracao + fn_agency_integracao_conectar/
-- _desconectar/_listar) e agency_timesheet.origem já aceita 'conector' (fatia D, #6559). O que FALTA
-- — e esta migration entrega — é a camada que transforma um EVENTO vindo do conector (um arquivo
-- salvo na pasta do job, uma reunião com o cliente, uma edição de design) num BLOCO DE TEMPO do job,
-- de forma IDEMPOTENTE e com CONSENTIMENTO da pessoa (LGPD). Cada conector concreto (OAuth do Google
-- Drive/OneDrive, Agenda, Canva/Figma) entra depois, uma PR por conector, chamando a função daqui.
--
-- O QUE ENTREGA (tudo ADITIVO):
--   1) agency_integracao.consentimento_em / consentimento_por  (colunas novas, nullable)
--        — a pessoa dona da conta consente que a atividade do conector vire hora/produtividade dela.
--   2) fn_agency_integracao_consentir(p_id, p_consentir)        — registra/retira o consentimento.
--   3) agency_integracao_evento                                — eventos crus do conector (dedup).
--   4) fn_agency_conector_evento_registrar(p_company_id, p_payload) — grava o evento (idempotente por
--        external_ref) e, havendo job + duração + CONSENTIMENTO, materializa UM bloco em
--        agency_timesheet com origem='conector', confianca='media' (a pessoa confirma depois no
--        fechamento do dia, fatia C → 'confirmada'). Sem consentimento: guarda o evento mas NÃO
--        cria hora (consentimento_pendente informado no retorno).
--
-- SEGURANÇA / RD-94.1: ADITIVA — ADD COLUMN novo (nullable, sem default de negócio), CREATE TABLE
-- nova com RLS por empresa + REVOKE anon, e funções NOVAS. NÃO altera coluna existente, não reescreve
-- função existente, não apaga nem atualiza em massa dado de cliente. Escrita em agency_timesheet é de
-- UMA linha por evento, via SECURITY DEFINER com fn_agency_assert (mesma guarda das funções irmãs).
-- Mantém a etiqueta revisao-eng-chefe por tocar LGPD/consentimento: aguarda MERGE AUTORIZADO.
--
-- ## Base legal (RD-104 · LGPD)
-- Finalidade: medir, com transparência, o tempo de trabalho efetivo por job a partir de ferramentas
-- que a PRÓPRIA agência já usa (execução de contrato de trabalho e legítimo interesse na gestão de
-- produtividade — LGPD art. 7º, V e IX). Minimização (art. 6º, III): só se guarda provedor, referência
-- do evento, job, duração e um título; NÃO se captura conteúdo do arquivo, tela, teclas nem
-- localização. Consentimento específico do titular (art. 7º, I e art. 8º): a hora só é gerada a partir
-- do conector APÓS a pessoa consentir (consentimento_em), e o consentimento é revogável a qualquer
-- tempo (fn_agency_integracao_consentir(..., false)); sem consentimento o evento fica cru e não vira
-- hora. Transparência (art. 6º, VI e art. 9º): a origem 'conector' e a confiança 'media' ficam visíveis
-- no painel Confiança das horas (fatia D) e no fechamento do dia (fatia C). Não é controle de ponto.
-- Code: desenvolvedor_5_g

-- 1) CONSENTIMENTO no registro do conector (aditivo, nullable) ------------------------------------
ALTER TABLE public.agency_integracao
  ADD COLUMN IF NOT EXISTS consentimento_em  timestamptz;
ALTER TABLE public.agency_integracao
  ADD COLUMN IF NOT EXISTS consentimento_por uuid;

COMMENT ON COLUMN public.agency_integracao.consentimento_em IS
  'P&M Relógio fatia B (LGPD): quando a pessoa consentiu que a atividade deste conector vire hora de trabalho. NULL = sem consentimento; eventos ficam crus, sem gerar hora.';
COMMENT ON COLUMN public.agency_integracao.consentimento_por IS
  'P&M Relógio fatia B (LGPD): usuário que registrou o consentimento (auth.uid()).';

-- 2) EVENTOS crus do conector (dedup idempotente) -------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agency_integracao_evento (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id),
  integracao_id uuid NOT NULL REFERENCES public.agency_integracao(id),
  provedor      text NOT NULL,
  tipo_evento   text NOT NULL,
  external_ref  text NOT NULL,                       -- id do evento no provedor (idempotência)
  job_id        uuid REFERENCES public.agency_jobs(id),
  user_id       uuid NOT NULL,
  ocorrido_em   timestamptz NOT NULL,
  duracao_min   integer NOT NULL DEFAULT 0 CHECK (duracao_min >= 0),
  titulo        text,
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  bloco_id      uuid REFERENCES public.agency_timesheet(id),  -- hora materializada (ou NULL)
  criado_em     timestamptz NOT NULL DEFAULT now()
);

-- idempotência: um evento por (integração, referência externa)
CREATE UNIQUE INDEX IF NOT EXISTS agency_integracao_evento_dedup
  ON public.agency_integracao_evento (integracao_id, external_ref);
CREATE INDEX IF NOT EXISTS agency_integracao_evento_company_idx
  ON public.agency_integracao_evento (company_id);
CREATE INDEX IF NOT EXISTS agency_integracao_evento_job_idx
  ON public.agency_integracao_evento (job_id);

ALTER TABLE public.agency_integracao_evento ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy WHERE polname = 'agency_integracao_evento_access'
      AND polrelid = 'public.agency_integracao_evento'::regclass
  ) THEN
    CREATE POLICY agency_integracao_evento_access ON public.agency_integracao_evento
      FOR ALL
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $$;

REVOKE ALL ON public.agency_integracao_evento FROM anon;
GRANT SELECT ON public.agency_integracao_evento TO authenticated;

COMMENT ON TABLE public.agency_integracao_evento IS
  'P&M Relógio fatia B: eventos crus trazidos por conectores da agência (Drive/OneDrive, Agenda, Canva/Figma). Deduplicados por (integracao_id, external_ref). Viram hora via fn_agency_conector_evento_registrar quando há job, duração e consentimento.';

-- 3) CONSENTIR / REVOGAR --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_agency_integracao_consentir(p_id uuid, p_consentir boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r public.agency_integracao;
BEGIN
  SELECT * INTO r FROM public.agency_integracao WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'integracao_inexistente'; END IF;
  PERFORM public.fn_agency_assert(r.company_id);

  UPDATE public.agency_integracao SET
    consentimento_em  = CASE WHEN p_consentir THEN now() ELSE NULL END,
    consentimento_por = CASE WHEN p_consentir THEN auth.uid() ELSE NULL END,
    atualizado_em     = now()
  WHERE id = p_id
  RETURNING * INTO r;

  RETURN to_jsonb(r);
END $function$;

-- 4) EVENTO DO CONECTOR → BLOCO DE TEMPO ----------------------------------------------------------
-- p_payload: { provedor, tipo_evento, external_ref, job_id?, user_id, ocorrido_em, duracao_min?, titulo?, dados? }
CREATE OR REPLACE FUNCTION public.fn_agency_conector_evento_registrar(p_company_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_prov     text := NULLIF(btrim(p_payload->>'provedor'),'');
  v_tipo     text := NULLIF(btrim(p_payload->>'tipo_evento'),'');
  v_ref      text := NULLIF(btrim(p_payload->>'external_ref'),'');
  v_job      uuid := NULLIF(p_payload->>'job_id','')::uuid;
  v_user     uuid := NULLIF(p_payload->>'user_id','')::uuid;
  v_quando   timestamptz := COALESCE(NULLIF(p_payload->>'ocorrido_em','')::timestamptz, now());
  v_dur      integer := GREATEST(COALESCE(NULLIF(p_payload->>'duracao_min','')::integer, 0), 0);
  v_titulo   text := NULLIF(btrim(p_payload->>'titulo'),'');
  v_integ    public.agency_integracao;
  v_evt_id   uuid;
  v_bloco    uuid;
  v_novo     boolean := true;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  IF v_prov IS NULL THEN RAISE EXCEPTION 'provedor_obrigatorio'; END IF;
  IF v_tipo IS NULL THEN RAISE EXCEPTION 'tipo_evento_obrigatorio'; END IF;
  IF v_ref  IS NULL THEN RAISE EXCEPTION 'external_ref_obrigatorio'; END IF;
  IF v_user IS NULL THEN RAISE EXCEPTION 'user_id_obrigatorio'; END IF;

  SELECT * INTO v_integ FROM public.agency_integracao
   WHERE company_id = p_company_id AND provedor = v_prov AND desconectado_em IS NULL
   ORDER BY conectado_em DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'conector_nao_conectado' USING errcode='22023'; END IF;

  -- grava o evento cru (idempotente): se já existe (mesma referência), reaproveita
  INSERT INTO public.agency_integracao_evento
    (company_id, integracao_id, provedor, tipo_evento, external_ref, job_id, user_id,
     ocorrido_em, duracao_min, titulo, payload)
  VALUES
    (p_company_id, v_integ.id, v_prov, v_tipo, v_ref, v_job, v_user,
     v_quando, v_dur, v_titulo, COALESCE(p_payload->'dados','{}'::jsonb))
  ON CONFLICT (integracao_id, external_ref) DO NOTHING
  RETURNING id INTO v_evt_id;

  IF v_evt_id IS NULL THEN
    v_novo := false;
    SELECT id, bloco_id INTO v_evt_id, v_bloco
      FROM public.agency_integracao_evento
     WHERE integracao_id = v_integ.id AND external_ref = v_ref;
  END IF;

  -- materializa UM bloco de tempo, apenas se: novo, com job, com duração e COM CONSENTIMENTO
  IF v_novo AND v_bloco IS NULL AND v_job IS NOT NULL AND v_dur > 0
     AND v_integ.consentimento_em IS NOT NULL THEN
    INSERT INTO public.agency_timesheet
      (company_id, job_id, user_id, data, horas, descricao, tipo_atividade,
       inicio_em, fim_em, origem, confianca)
    VALUES
      (p_company_id, v_job, v_user, v_quando::date, round(v_dur::numeric/60.0, 2),
       COALESCE(v_titulo, 'Conector '||v_prov||' · '||v_tipo),
       'conector:'||v_prov,
       v_quando, v_quando + make_interval(mins => v_dur),
       'conector', 'media')
    RETURNING id INTO v_bloco;

    UPDATE public.agency_integracao_evento SET bloco_id = v_bloco WHERE id = v_evt_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'evento_id', v_evt_id,
    'duplicado', (NOT v_novo),
    'bloco_id', v_bloco,
    'consentimento_pendente', (v_integ.consentimento_em IS NULL),
    'hora_gerada', (v_bloco IS NOT NULL)
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_integracao_consentir(uuid, boolean) FROM anon;
REVOKE ALL ON FUNCTION public.fn_agency_conector_evento_registrar(uuid, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_integracao_consentir(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_conector_evento_registrar(uuid, jsonb) TO authenticated;
