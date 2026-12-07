-- P&M · tela 126 (Leads) · req e4923987 · fatia 1 (BANCO) — FORMULÁRIO PÚBLICO DE LEAD: ciclo de vida do token
--
-- O requisito e4923987 pede um formulário PÚBLICO de captura de lead (sem custo, RD-42) que cria o lead no funil
-- com origem 'formulario'. Esta fatia (banco) cria só o CICLO DE VIDA do token por empresa, acessível apenas a
-- usuários AUTENTICADOS (gerar, listar, revogar). O acesso ANÔNIMO (criar lead pelo token, com limite e guarda)
-- vem na fatia 2, e a página pública + UI de gestão na fatia 3 — cada uma em PR própria, revisao-eng-chefe.
--
-- Segurança: RLS por company_id, sem policy permissiva, REVOKE anon/PUBLIC na tabela e nas funções desta fatia
-- (nada aqui é exposto ao anon). Token forte (>= 32 hex). Aditiva e idempotente.

CREATE TABLE IF NOT EXISTS public.agency_lead_form_token (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  token         text NOT NULL UNIQUE,
  ativo         boolean NOT NULL DEFAULT true,
  limite_hora   integer NOT NULL DEFAULT 20 CHECK (limite_hora BETWEEN 1 AND 200),
  rotulo        text,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  revogado_em   timestamptz,
  revogado_por  uuid
);

CREATE INDEX IF NOT EXISTS ix_agency_lead_form_token_company ON public.agency_lead_form_token (company_id);
CREATE INDEX IF NOT EXISTS ix_agency_lead_form_token_ativo   ON public.agency_lead_form_token (company_id) WHERE ativo;

ALTER TABLE public.agency_lead_form_token ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_lead_form_token FROM anon, PUBLIC;

-- Leitura só por membro da empresa (authenticated). Escrita só pelas RPCs SECURITY DEFINER abaixo (sem policy de INSERT/UPDATE).
DROP POLICY IF EXISTS lead_form_token_sel ON public.agency_lead_form_token;
CREATE POLICY lead_form_token_sel ON public.agency_lead_form_token
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- GERAR: cria um token novo e ATIVO para a empresa, desativando os anteriores (um ativo por empresa).
CREATE OR REPLACE FUNCTION public.fn_pm_lead_form_token_gerar(
  p_company_id uuid,
  p_rotulo     text DEFAULT NULL,
  p_limite_hora integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_token  text := encode(gen_random_bytes(24), 'hex'); -- 48 hex, forte
  v_id     uuid;
  v_lim    integer := LEAST(GREATEST(COALESCE(p_limite_hora, 20), 1), 200);
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);  -- membro da empresa (fail-closed)

  UPDATE public.agency_lead_form_token
     SET ativo = false, revogado_em = now(), revogado_por = v_uid
   WHERE company_id = p_company_id AND ativo;

  INSERT INTO public.agency_lead_form_token (company_id, token, ativo, limite_hora, rotulo, criado_por)
  VALUES (p_company_id, v_token, true, v_lim, NULLIF(btrim(COALESCE(p_rotulo, '')), ''), v_uid)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'token', v_token, 'limite_hora', v_lim);
END;
$function$;

-- LISTAR: tokens da empresa (ativo e revogados), do mais novo ao mais antigo.
CREATE OR REPLACE FUNCTION public.fn_pm_lead_form_token_listar(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', t.id, 'token', t.token, 'ativo', t.ativo, 'limite_hora', t.limite_hora,
    'rotulo', t.rotulo, 'criado_em', t.criado_em, 'revogado_em', t.revogado_em
  ) ORDER BY t.criado_em DESC), '[]'::jsonb) INTO v_rows
  FROM public.agency_lead_form_token t
  WHERE t.company_id = p_company_id;

  RETURN jsonb_build_object('ok', true, 'tokens', v_rows);
END;
$function$;

-- REVOGAR: desativa um token da própria empresa.
CREATE OR REPLACE FUNCTION public.fn_pm_lead_form_token_revogar(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_comp uuid;
BEGIN
  IF p_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'id_obrigatorio');
  END IF;

  SELECT company_id INTO v_comp FROM public.agency_lead_form_token WHERE id = p_id;
  IF v_comp IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'token_nao_encontrado');
  END IF;
  PERFORM public.fn_agency_assert(v_comp);  -- só membro da empresa dona do token

  UPDATE public.agency_lead_form_token
     SET ativo = false, revogado_em = now(), revogado_por = v_uid
   WHERE id = p_id AND ativo;

  RETURN jsonb_build_object('ok', true, 'id', p_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_lead_form_token_gerar(uuid, text, integer)  FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_lead_form_token_listar(uuid)                FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_lead_form_token_revogar(uuid)               FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_lead_form_token_gerar(uuid, text, integer)  TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_lead_form_token_listar(uuid)                TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_lead_form_token_revogar(uuid)               TO authenticated;
