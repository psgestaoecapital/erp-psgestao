-- P&M · RELÓGIO AUTOMÁTICO · Fatia B — ajuste do registrar (aditivo, revisão Eng. Chefe).
--
-- Follow-up da migration 20261201140100 (#6592). O Eng. Chefe apontou: o
-- fn_agency_integracao_desconectar só preenche desconectado_em e DEIXA status='conectado'
-- (provado no dado: a função faz UPDATE SET desconectado_em=now(), desconectado_por=... e NÃO toca
-- status). Por isso um conector JÁ DESCONECTADO ainda passava no fn_agency_conector_evento_registrar,
-- que filtrava só por status='conectado'.
--
-- CORREÇÃO (CREATE OR REPLACE, idêntico em tudo menos a busca do conector): a busca passa a exigir
-- status='conectado' AND desconectado_em IS NULL. Conector desconectado deixa de gerar hora
-- (conector_nao_conectado). Nada de ingestão real chama a função ainda — ajuste sem pressa.
--
-- SENSÍVEL (RD-94.1): CREATE OR REPLACE de função existente → etiqueta revisao-eng-chefe, aguarda
-- MERGE AUTORIZADO. Aditivo: não altera tabela, não apaga/atualiza dado de cliente. Mantém
-- EXECUTE só para service_role (REVOKE anon/PUBLIC/authenticated).
-- Code: code-desenvolvedor-3

-- ci-sem-guarda: fn_agency_conector_evento_registrar — EXECUTE só service_role (REVOKE anon/PUBLIC/authenticated); sem auth.uid() não dá para usar fn__guarda_empresa/fn_agency_assert, então a função confere explicitamente empresa existente, conector conectado e NÃO desconectado da empresa, user_id membro (user_companies) e job_id da própria empresa antes de gravar — guarda equivalente, por registro.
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

  -- conector CONECTADO e NÃO DESCONECTADO para esse provedor na empresa
  SELECT * INTO v_integ FROM public.agency_integracao
   WHERE company_id = p_company_id AND provedor = v_prov
     AND status = 'conectado' AND desconectado_em IS NULL
   ORDER BY conectado_em DESC NULLS LAST LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'conector_nao_conectado' USING errcode='22023'; END IF;

  -- user_id é membro da empresa
  IF NOT EXISTS (SELECT 1 FROM public.user_companies WHERE user_id = v_user AND company_id = p_company_id) THEN
    RAISE EXCEPTION 'user_fora_da_empresa' USING errcode='42501';
  END IF;

  -- job, se informado, é da mesma empresa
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

  -- consentimento ATIVO do PRÓPRIO user_id naquele conector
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

REVOKE ALL ON FUNCTION public.fn_agency_conector_evento_registrar(uuid, jsonb) FROM anon, public, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_conector_evento_registrar(uuid, jsonb) TO service_role;
