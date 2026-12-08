-- P&M · Tempo exato das sessões de IA vira hora do job (PRIORIDADE 12/12 · a9d6ca83)
-- Toda geração de IA feita DENTRO do sistema (briefing, legenda, rascunho, conferência) já sabe o job e a pessoa.
-- Esta função registra a duração da sessão de trabalho na tela (abrir → aceitar/descartar) como BLOCO DE TEMPO do job
-- em agency_timesheet (a mesma tabela do "Seu dia"/fechamento do dia da #6595), com origem 'sistema' e confiança 'media'.
-- O bloco nasce NÃO aprovado: a pessoa confirma no "Seu dia" (tela do Dev 4). Aqui só GRAVAMOS (INSERT aditivo); não
-- mexemos em estrutura nem na tela de confirmação.
--
-- Segurança: SECURITY DEFINER. Chamada pela rota de IA com o token da pessoa (authenticated) — valida empresa
-- (fn__guarda_empresa) e que a pessoa só registra o PRÓPRIO tempo (user_id = auth.uid()); ou pela conexão de serviço
-- (auth.uid() NULL), como a #6592. Sempre confere empresa existente, pessoa membro da empresa e job da empresa.
-- Idempotente: a mesma sessão (mesmo company/job/user/início/tipo, origem 'sistema') não vira dois blocos.

CREATE OR REPLACE FUNCTION public.fn_agency_sessao_ia_tempo_registrar(
  p_company_id uuid,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_job      uuid := NULLIF(p_payload->>'job_id','')::uuid;
  v_user     uuid := NULLIF(p_payload->>'user_id','')::uuid;
  v_tipo     text := lower(NULLIF(btrim(p_payload->>'tipo'),''));  -- briefing | legenda | rascunho | conferencia
  v_inicio   timestamptz := NULLIF(p_payload->>'inicio_em','')::timestamptz;
  v_fim      timestamptz := NULLIF(p_payload->>'fim_em','')::timestamptz;
  v_dur_min  numeric := NULLIF(p_payload->>'duracao_min','')::numeric;  -- alternativa a fim_em
  v_titulo   text := NULLIF(btrim(p_payload->>'titulo'),'');
  v_cliente  uuid;
  v_min      numeric;
  v_horas    numeric;
  v_bloco    uuid;
  v_novo     boolean := true;
BEGIN
  IF p_company_id IS NULL THEN RAISE EXCEPTION 'company_id_obrigatorio' USING errcode='22023'; END IF;
  IF v_job IS NULL THEN RAISE EXCEPTION 'job_obrigatorio' USING errcode='22023'; END IF;
  IF v_user IS NULL THEN RAISE EXCEPTION 'user_id_obrigatorio' USING errcode='22023'; END IF;
  IF v_tipo IS NULL OR v_tipo NOT IN ('briefing','legenda','rascunho','conferencia') THEN
    RAISE EXCEPTION 'tipo_invalido' USING errcode='22023';
  END IF;
  IF v_inicio IS NULL THEN RAISE EXCEPTION 'inicio_obrigatorio' USING errcode='22023'; END IF;

  -- duração: por fim_em (preferido) ou por duracao_min
  IF v_fim IS NOT NULL THEN
    v_min := round(extract(epoch FROM (v_fim - v_inicio)) / 60.0, 2);
  ELSIF v_dur_min IS NOT NULL THEN
    v_min := round(v_dur_min, 2);
    v_fim := v_inicio + make_interval(secs => (v_min * 60)::int);
  ELSE
    RAISE EXCEPTION 'duracao_obrigatoria' USING errcode='22023';
  END IF;
  IF v_min <= 0 THEN RAISE EXCEPTION 'duracao_precisa_ser_positiva' USING errcode='22023'; END IF;
  v_horas := round(v_min / 60.0, 2);

  -- quando chamada por uma pessoa (API com JWT), valida empresa e que registra o PRÓPRIO tempo
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    PERFORM public.fn__guarda_empresa(p_company_id);
    IF v_user <> auth.uid() THEN
      RAISE EXCEPTION 'so_registra_o_proprio_tempo' USING errcode='42501';
    END IF;
  END IF;

  -- empresa existe
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'empresa_inexistente' USING errcode='22023';
  END IF;
  -- pessoa é membro da empresa
  IF NOT EXISTS (SELECT 1 FROM public.user_companies WHERE user_id = v_user AND company_id = p_company_id) THEN
    RAISE EXCEPTION 'user_fora_da_empresa' USING errcode='42501';
  END IF;
  -- job é da empresa (e pega o cliente do job)
  SELECT cliente_id INTO v_cliente FROM public.agency_jobs WHERE id = v_job AND company_id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job_fora_da_empresa' USING errcode='42501';
  END IF;

  -- idempotência: mesma sessão (company/job/user/início/tipo, origem 'sistema') não duplica
  SELECT id INTO v_bloco FROM public.agency_timesheet
   WHERE company_id = p_company_id AND job_id = v_job AND user_id = v_user
     AND inicio_em = v_inicio AND origem = 'sistema'
     AND tipo_atividade = 'ia:'||v_tipo AND excluido_em IS NULL
   LIMIT 1;

  IF v_bloco IS NOT NULL THEN
    v_novo := false;
  ELSE
    INSERT INTO public.agency_timesheet
      (company_id, job_id, cliente_id, user_id, data, horas, descricao, tipo_atividade,
       inicio_em, fim_em, origem, confianca, aprovado)
    VALUES
      (p_company_id, v_job, v_cliente, v_user, v_inicio::date, v_horas,
       COALESCE(v_titulo, 'Sessão de IA · '||v_tipo), 'ia:'||v_tipo,
       v_inicio, v_fim, 'sistema', 'media', false)
    RETURNING id INTO v_bloco;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'bloco_id', v_bloco,
    'horas', v_horas,
    'duplicado', (NOT v_novo)
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_sessao_ia_tempo_registrar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_sessao_ia_tempo_registrar(uuid, jsonb) TO authenticated, service_role;
