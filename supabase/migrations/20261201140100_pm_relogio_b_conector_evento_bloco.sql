-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11, prioridade nº 1 da P&M) — Fatia B (fundação da ingestão).
-- "Conectores com a conta da PRÓPRIA agência: pasta na nuvem, ferramenta de design, agenda — o
--  trabalho feito fora do sistema vira hora do job, com origem 'conector'. Sem conector ligado,
--  nada quebra."  (Eng. Chefe, caixa desenvolvimento, 28/11)
--
-- conserto-main (code-desenvolvedor-3, revisão Eng. Chefe · caixa ac26bda1): esta migration SUBSTITUI
-- o arquivo 20261202120055 (merge #6577), que NUNCA foi aplicado em produção (ledger parou em
-- 20261201140045) e cuja versão no FUTURO (02/12) deixou o deploy-migrations da main VERMELHO
-- (run 5105, commit d58c6eb), congelando a fila. Além do renome (01/12 14:01:00, acima do ledger e
-- dentro da janela now+2d), o Eng. Chefe pediu 4 correções de desenho, todas aplicadas abaixo:
--   (1) CONSENTIMENTO POR PESSOA (não por conector): tabela própria agency_integracao_consentimento
--       (integracao_id, company_id, user_id, consentido_em, revogado_em), em vez de colunas em
--       agency_integracao. fn_agency_integracao_consentir grava/revoga só para auth.uid().
--   (2) fn_agency_conector_evento_registrar com EXECUTE só para service_role (REVOKE de authenticated
--       e PUBLIC): é chamada pela camada de ingestão (edge/serviço), nunca pelo cliente. Como roda
--       sob service_role (sem auth.uid()), valida EXPLICITAMENTE o que o fn_agency_assert faria.
--   (3) Valida job_id → p_company_id e user_id membro da empresa (user_companies). A hora só nasce
--       com consentimento ATIVO do PRÓPRIO user_id naquele conector.
--   (4) Na busca do conector, filtra status = 'conectado'.
--
-- CONTEXTO: o REGISTRO do conector já existe (agency_integracao + fn_agency_integracao_conectar/
-- _desconectar/_listar) e agency_timesheet.origem já aceita 'conector' (fatia D, #6559). O que FALTA
-- — e esta migration entrega — é a camada que transforma um EVENTO vindo do conector (um arquivo
-- salvo na pasta do job, uma reunião com o cliente, uma edição de design) num BLOCO DE TEMPO do job,
-- de forma IDEMPOTENTE e com CONSENTIMENTO da pessoa (LGPD). Cada conector concreto (OAuth do Google
-- Drive/OneDrive, Agenda, Canva/Figma) entra depois, uma PR por conector, chamando a função daqui.
--
-- O QUE ENTREGA (tudo ADITIVO — nenhuma coluna existente alterada, nenhuma função existente
-- reescrita, nenhum dado de cliente apagado/atualizado em massa):
--   1) agency_integracao_consentimento — consentimento LGPD por (conector, pessoa), revogável.
--   2) fn_agency_integracao_consentir(p_integracao_id, p_consentir) — registra/retira o consentimento
--        do PRÓPRIO auth.uid() (nunca de outra pessoa).
--   3) agency_integracao_evento — eventos crus do conector (dedup por integracao_id + external_ref).
--   4) fn_agency_conector_evento_registrar(p_company_id, p_payload) — grava o evento (idempotente) e,
--        havendo conector conectado + job da empresa + duração + CONSENTIMENTO ATIVO do próprio
--        user_id, materializa UM bloco em agency_timesheet (origem='conector', confianca='media').
--        Sem consentimento: guarda o evento mas NÃO cria hora (consentimento_pendente no retorno).
--
-- ## Base legal (RD-104 · LGPD)
-- Finalidade: medir, com transparência, o tempo de trabalho efetivo por job a partir de ferramentas
-- que a PRÓPRIA agência já usa (execução de contrato de trabalho e legítimo interesse na gestão de
-- produtividade — LGPD art. 7º, V e IX). Minimização (art. 6º, III): só se guarda provedor, referência
-- do evento, job, duração e um título; NÃO se captura conteúdo do arquivo, tela, teclas nem
-- localização. Consentimento específico do titular (art. 7º, I e art. 8º): a hora só é gerada a partir
-- do conector APÓS a PRÓPRIA pessoa consentir, e o consentimento é revogável a qualquer tempo
-- (fn_agency_integracao_consentir(..., false)); sem consentimento ativo o evento fica cru e não vira
-- hora. Transparência (art. 6º, VI e art. 9º): a origem 'conector' e a confiança 'media' ficam visíveis
-- no painel Confiança das horas (fatia D) e no fechamento do dia (fatia C). Não é controle de ponto.
-- Code: code-desenvolvedor-3

-- 1) CONSENTIMENTO POR PESSOA (aditivo) -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agency_integracao_consentimento (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id),
  integracao_id uuid NOT NULL REFERENCES public.agency_integracao(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  consentido_em timestamptz,
  revogado_em   timestamptz,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agency_integracao_consentimento_uk UNIQUE (integracao_id, user_id)
);

CREATE INDEX IF NOT EXISTS agency_integracao_consentimento_company_idx
  ON public.agency_integracao_consentimento (company_id);

ALTER TABLE public.agency_integracao_consentimento ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy WHERE polname = 'agency_integracao_consentimento_access'
      AND polrelid = 'public.agency_integracao_consentimento'::regclass
  ) THEN
    CREATE POLICY agency_integracao_consentimento_access ON public.agency_integracao_consentimento
      FOR ALL
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $$;

REVOKE ALL ON public.agency_integracao_consentimento FROM anon;
GRANT SELECT ON public.agency_integracao_consentimento TO authenticated;

COMMENT ON TABLE public.agency_integracao_consentimento IS
  'P&M Relógio fatia B (LGPD): consentimento POR PESSOA para que a atividade de um conector vire hora de trabalho dela. Uma linha por (integracao_id, user_id). consentido_em preenchido e revogado_em NULL = consentimento ativo; sem linha ativa, eventos do conector ficam crus e não geram hora.';

-- 2) CONSENTIR / REVOGAR (só o PRÓPRIO auth.uid()) ------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_agency_integracao_consentir(p_integracao_id uuid, p_consentir boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_integ public.agency_integracao;
  v_uid   uuid := auth.uid();
  v_row   public.agency_integracao_consentimento;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'nao_autenticado' USING errcode='42501'; END IF;

  SELECT * INTO v_integ FROM public.agency_integracao WHERE id = p_integracao_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'integracao_inexistente'; END IF;
  PERFORM public.fn_agency_assert(v_integ.company_id);

  INSERT INTO public.agency_integracao_consentimento
    (company_id, integracao_id, user_id, consentido_em, revogado_em, atualizado_em)
  VALUES
    (v_integ.company_id, p_integracao_id, v_uid,
     CASE WHEN p_consentir THEN now() ELSE NULL END,
     CASE WHEN p_consentir THEN NULL ELSE now() END,
     now())
  ON CONFLICT (integracao_id, user_id) DO UPDATE SET
    consentido_em = CASE WHEN p_consentir THEN COALESCE(public.agency_integracao_consentimento.consentido_em, now()) ELSE public.agency_integracao_consentimento.consentido_em END,
    revogado_em   = CASE WHEN p_consentir THEN NULL ELSE now() END,
    atualizado_em = now()
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'ok', true,
    'integracao_id', p_integracao_id,
    'user_id', v_uid,
    'consentido', (v_row.consentido_em IS NOT NULL AND v_row.revogado_em IS NULL)
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_integracao_consentir(uuid, boolean) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_agency_integracao_consentir(uuid, boolean) TO authenticated, service_role;

-- 3) EVENTOS crus do conector (dedup idempotente) -------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agency_integracao_evento (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id),
  integracao_id uuid NOT NULL REFERENCES public.agency_integracao(id) ON DELETE CASCADE,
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
  'P&M Relógio fatia B: eventos crus trazidos por conectores da agência (Drive/OneDrive, Agenda, Canva/Figma). Deduplicados por (integracao_id, external_ref). Viram hora via fn_agency_conector_evento_registrar quando há conector conectado, job da empresa, duração e consentimento ativo da pessoa.';

-- 4) EVENTO DO CONECTOR → BLOCO DE TEMPO (só service_role; valida tudo explicitamente) -------------
-- Chamada pela camada de ingestão (edge function / serviço que fala com o provedor OAuth), NUNCA
-- pelo cliente. Por isso EXECUTE só para service_role: roda sem auth.uid() e valida à mão o acesso.
-- p_payload: { provedor, tipo_evento, external_ref, job_id?, user_id, ocorrido_em, duracao_min?, titulo?, dados? }
-- ci-sem-guarda: fn_agency_conector_evento_registrar — EXECUTE só service_role (REVOKE anon/PUBLIC/authenticated); sem auth.uid() não dá para usar fn__guarda_empresa/fn_agency_assert, então a função confere explicitamente empresa existente, conector status='conectado' da empresa, user_id membro (user_companies) e job_id da própria empresa antes de gravar — guarda equivalente, por registro.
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
  v_consent  boolean;
BEGIN
  -- obrigatórios
  IF p_company_id IS NULL THEN RAISE EXCEPTION 'company_id_obrigatorio'; END IF;
  IF v_prov IS NULL THEN RAISE EXCEPTION 'provedor_obrigatorio'; END IF;
  IF v_tipo IS NULL THEN RAISE EXCEPTION 'tipo_evento_obrigatorio'; END IF;
  IF v_ref  IS NULL THEN RAISE EXCEPTION 'external_ref_obrigatorio'; END IF;
  IF v_user IS NULL THEN RAISE EXCEPTION 'user_id_obrigatorio'; END IF;

  -- empresa existe
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'empresa_inexistente' USING errcode='22023';
  END IF;

  -- (4) conector CONECTADO para esse provedor na empresa
  SELECT * INTO v_integ FROM public.agency_integracao
   WHERE company_id = p_company_id AND provedor = v_prov AND status = 'conectado'
   ORDER BY conectado_em DESC NULLS LAST LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'conector_nao_conectado' USING errcode='22023'; END IF;

  -- (3) user_id é membro da empresa
  IF NOT EXISTS (SELECT 1 FROM public.user_companies WHERE user_id = v_user AND company_id = p_company_id) THEN
    RAISE EXCEPTION 'user_fora_da_empresa' USING errcode='42501';
  END IF;

  -- (3) job, se informado, é da mesma empresa
  IF v_job IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.agency_jobs WHERE id = v_job AND company_id = p_company_id
  ) THEN
    RAISE EXCEPTION 'job_fora_da_empresa' USING errcode='42501';
  END IF;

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

  -- (3) consentimento ATIVO do PRÓPRIO user_id naquele conector
  v_consent := EXISTS (
    SELECT 1 FROM public.agency_integracao_consentimento
     WHERE integracao_id = v_integ.id AND user_id = v_user
       AND consentido_em IS NOT NULL AND revogado_em IS NULL
  );

  -- materializa UM bloco de tempo, apenas se: novo, com job da empresa, com duração e COM CONSENTIMENTO
  IF v_novo AND v_bloco IS NULL AND v_job IS NOT NULL AND v_dur > 0 AND v_consent THEN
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
    'consentimento_pendente', (NOT v_consent),
    'hora_gerada', (v_bloco IS NOT NULL)
  );
END $function$;

-- (2) só a camada de serviço chama (nunca o cliente)
REVOKE ALL ON FUNCTION public.fn_agency_conector_evento_registrar(uuid, jsonb) FROM anon, public, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_conector_evento_registrar(uuid, jsonb) TO service_role;
