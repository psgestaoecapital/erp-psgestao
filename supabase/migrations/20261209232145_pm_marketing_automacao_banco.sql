-- P&M · tela 126 (Automação de marketing) · reqs 17247ee6 + ebbdf06b · fatia 1 (BANCO)
--
-- Requisitos (blueprint_tela_requisito, essenciais, ausentes):
--   17247ee6 — "E-mail marketing personalizado por contato usando dados do CRM."
--   ebbdf06b — "Fluxos de automação e nutrição de leads por comportamento."
--
-- Esta fatia cria SÓ a base de dados da automação de marketing: a SEQUÊNCIA (fluxo de nutrição) e seus PASSOS
-- (e-mails com campos do CRM, atraso por comportamento). O envio real NÃO acontece aqui: RD-42 (estado honesto)
-- — enquanto o provedor do próprio cliente não está conectado (provedor_conectado = false) a sequência fica
-- como rascunho/espera e NADA é disparado. A conexão real do provedor (credencial + vault) é fatia posterior,
-- SENSÍVEL. A UI (tela 126) é a fatia 2, em PR própria.
--
-- Segurança: RLS por company_id, sem policy permissiva, REVOKE anon/PUBLIC nas tabelas e funções (nada exposto
-- ao anon). Escrita só pelas RPCs SECURITY DEFINER, que validam a empresa (fn_agency_assert, fail-closed) e cada
-- id recebido. Aditiva e idempotente. Sem UPDATE/DELETE em dado de cliente final (só a config da própria agência).

-- ============================ TABELAS ============================

-- Sequência = um fluxo de automação/nutrição por empresa, com o GATILHO que elege os leads por comportamento.
CREATE TABLE IF NOT EXISTS public.agency_marketing_sequencia (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  nome               text NOT NULL,
  objetivo           text,
  -- gatilho por COMPORTAMENTO do lead (req ebbdf06b): ao chegar numa etapa, por origem, ou disparo manual.
  gatilho_tipo       text NOT NULL DEFAULT 'manual' CHECK (gatilho_tipo IN ('etapa_lead', 'origem', 'manual')),
  gatilho_valor      text,
  -- RD-42 estado honesto: sem provedor conectado, nada é enviado.
  provedor           text NOT NULL DEFAULT 'nenhum',
  provedor_conectado boolean NOT NULL DEFAULT false,
  ativo              boolean NOT NULL DEFAULT true,
  criado_por         uuid,
  criado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_em      timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  deleted_by         uuid,
  deleted_motivo     text
);

CREATE INDEX IF NOT EXISTS ix_agency_mkt_seq_company ON public.agency_marketing_sequencia (company_id) WHERE deleted_at IS NULL;

-- Passo = um e-mail da sequência, com atraso (dias) e corpo personalizável com campos do CRM (req 17247ee6).
CREATE TABLE IF NOT EXISTS public.agency_marketing_passo (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  sequencia_id  uuid NOT NULL REFERENCES public.agency_marketing_sequencia(id) ON DELETE CASCADE,
  ordem         integer NOT NULL DEFAULT 1 CHECK (ordem BETWEEN 1 AND 100),
  atraso_dias   integer NOT NULL DEFAULT 0 CHECK (atraso_dias BETWEEN 0 AND 365),
  assunto       text NOT NULL,
  corpo         text NOT NULL DEFAULT '',
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_agency_mkt_passo_seq ON public.agency_marketing_passo (sequencia_id, ordem);

ALTER TABLE public.agency_marketing_sequencia ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agency_marketing_passo     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_marketing_sequencia FROM anon, PUBLIC;
REVOKE ALL ON public.agency_marketing_passo     FROM anon, PUBLIC;

-- Leitura só por membro da empresa (authenticated). Escrita só pelas RPCs SECURITY DEFINER (sem policy de INSERT/UPDATE/DELETE).
DROP POLICY IF EXISTS mkt_seq_sel ON public.agency_marketing_sequencia;
CREATE POLICY mkt_seq_sel ON public.agency_marketing_sequencia
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

DROP POLICY IF EXISTS mkt_passo_sel ON public.agency_marketing_passo;
CREATE POLICY mkt_passo_sel ON public.agency_marketing_passo
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- ============================ RPCs DE LEITURA ============================

-- LISTAR: sequências da empresa (não excluídas), com nº de passos e estado do provedor.
CREATE OR REPLACE FUNCTION public.fn_pm_marketing_sequencias(p_company_id uuid)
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
    'id', s.id, 'nome', s.nome, 'objetivo', s.objetivo,
    'gatilho_tipo', s.gatilho_tipo, 'gatilho_valor', s.gatilho_valor,
    'provedor', s.provedor, 'provedor_conectado', s.provedor_conectado,
    'ativo', s.ativo, 'criado_em', s.criado_em,
    'n_passos', (SELECT count(*) FROM public.agency_marketing_passo p WHERE p.sequencia_id = s.id)
  ) ORDER BY s.criado_em DESC), '[]'::jsonb) INTO v_rows
  FROM public.agency_marketing_sequencia s
  WHERE s.company_id = p_company_id AND s.deleted_at IS NULL;

  RETURN jsonb_build_object('ok', true, 'sequencias', v_rows);
END;
$function$;

-- DETALHE: uma sequência com todos os seus passos em ordem (para o editor da tela).
CREATE OR REPLACE FUNCTION public.fn_pm_marketing_sequencia_detalhe(p_company_id uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_seq   public.agency_marketing_sequencia%ROWTYPE;
  v_passos jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL OR p_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_obrigatorios');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT * INTO v_seq FROM public.agency_marketing_sequencia
   WHERE id = p_id AND company_id = p_company_id AND deleted_at IS NULL;
  IF v_seq.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sequencia_nao_encontrada');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id, 'ordem', p.ordem, 'atraso_dias', p.atraso_dias, 'assunto', p.assunto, 'corpo', p.corpo
  ) ORDER BY p.ordem), '[]'::jsonb) INTO v_passos
  FROM public.agency_marketing_passo p
  WHERE p.sequencia_id = p_id;

  RETURN jsonb_build_object('ok', true,
    'sequencia', jsonb_build_object(
      'id', v_seq.id, 'nome', v_seq.nome, 'objetivo', v_seq.objetivo,
      'gatilho_tipo', v_seq.gatilho_tipo, 'gatilho_valor', v_seq.gatilho_valor,
      'provedor', v_seq.provedor, 'provedor_conectado', v_seq.provedor_conectado, 'ativo', v_seq.ativo),
    'passos', v_passos);
END;
$function$;

-- ============================ RPCs DE ESCRITA (config da própria agência) ============================

-- SALVAR sequência: cria (p_id NULL) ou edita a da própria empresa. Não toca provedor_conectado (fatia sensível futura).
CREATE OR REPLACE FUNCTION public.fn_pm_marketing_sequencia_salvar(
  p_company_id    uuid,
  p_id            uuid,
  p_nome          text,
  p_objetivo      text,
  p_gatilho_tipo  text,
  p_gatilho_valor text,
  p_ativo         boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_nome  text := NULLIF(btrim(COALESCE(p_nome, '')), '');
  v_gat   text := COALESCE(NULLIF(btrim(p_gatilho_tipo), ''), 'manual');
  v_id    uuid;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;
  IF v_nome IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio');
  END IF;
  IF v_gat NOT IN ('etapa_lead', 'origem', 'manual') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'gatilho_invalido');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  IF p_id IS NULL THEN
    INSERT INTO public.agency_marketing_sequencia (company_id, nome, objetivo, gatilho_tipo, gatilho_valor, ativo, criado_por)
    VALUES (p_company_id, v_nome, NULLIF(btrim(COALESCE(p_objetivo, '')), ''), v_gat,
            NULLIF(btrim(COALESCE(p_gatilho_valor, '')), ''), COALESCE(p_ativo, true), v_uid)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.agency_marketing_sequencia
       SET nome = v_nome,
           objetivo = NULLIF(btrim(COALESCE(p_objetivo, '')), ''),
           gatilho_tipo = v_gat,
           gatilho_valor = NULLIF(btrim(COALESCE(p_gatilho_valor, '')), ''),
           ativo = COALESCE(p_ativo, true),
           atualizado_em = now()
     WHERE id = p_id AND company_id = p_company_id AND deleted_at IS NULL
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'sequencia_nao_encontrada');
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

-- EXCLUIR sequência (soft-delete rastreável, RD-98): só da própria empresa.
CREATE OR REPLACE FUNCTION public.fn_pm_marketing_sequencia_excluir(p_company_id uuid, p_id uuid, p_motivo text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id  uuid;
BEGIN
  IF p_company_id IS NULL OR p_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_obrigatorios');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  UPDATE public.agency_marketing_sequencia
     SET deleted_at = now(), deleted_by = v_uid, deleted_motivo = NULLIF(btrim(COALESCE(p_motivo, '')), ''), ativo = false
   WHERE id = p_id AND company_id = p_company_id AND deleted_at IS NULL
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sequencia_nao_encontrada');
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

-- SALVAR passo: cria (p_id NULL) ou edita um passo de uma sequência da própria empresa.
CREATE OR REPLACE FUNCTION public.fn_pm_marketing_passo_salvar(
  p_company_id   uuid,
  p_sequencia_id uuid,
  p_id           uuid,
  p_ordem        integer,
  p_atraso_dias  integer,
  p_assunto      text,
  p_corpo        text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_assunto text := NULLIF(btrim(COALESCE(p_assunto, '')), '');
  v_ordem   integer := LEAST(GREATEST(COALESCE(p_ordem, 1), 1), 100);
  v_atraso  integer := LEAST(GREATEST(COALESCE(p_atraso_dias, 0), 0), 365);
  v_exists  uuid;
  v_id      uuid;
BEGIN
  IF p_company_id IS NULL OR p_sequencia_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_obrigatorios');
  END IF;
  IF v_assunto IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'assunto_obrigatorio');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  -- a sequência tem de existir e ser da própria empresa
  SELECT id INTO v_exists FROM public.agency_marketing_sequencia
   WHERE id = p_sequencia_id AND company_id = p_company_id AND deleted_at IS NULL;
  IF v_exists IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sequencia_nao_encontrada');
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.agency_marketing_passo (company_id, sequencia_id, ordem, atraso_dias, assunto, corpo)
    VALUES (p_company_id, p_sequencia_id, v_ordem, v_atraso, v_assunto, COALESCE(p_corpo, ''))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.agency_marketing_passo
       SET ordem = v_ordem, atraso_dias = v_atraso, assunto = v_assunto, corpo = COALESCE(p_corpo, ''), atualizado_em = now()
     WHERE id = p_id AND sequencia_id = p_sequencia_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'passo_nao_encontrado');
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

-- REMOVER passo: só de uma sequência da própria empresa.
CREATE OR REPLACE FUNCTION public.fn_pm_marketing_passo_remover(p_company_id uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_obrigatorios');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  DELETE FROM public.agency_marketing_passo
   WHERE id = p_id AND company_id = p_company_id
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'passo_nao_encontrado');
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

-- ============================ GRANTS ============================
REVOKE ALL ON FUNCTION public.fn_pm_marketing_sequencias(uuid)                                            FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_marketing_sequencia_detalhe(uuid, uuid)                               FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_marketing_sequencia_salvar(uuid, uuid, text, text, text, text, boolean) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_marketing_sequencia_excluir(uuid, uuid, text)                         FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_marketing_passo_salvar(uuid, uuid, uuid, integer, integer, text, text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_marketing_passo_remover(uuid, uuid)                                    FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_marketing_sequencias(uuid)                                            TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_marketing_sequencia_detalhe(uuid, uuid)                               TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_marketing_sequencia_salvar(uuid, uuid, text, text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_marketing_sequencia_excluir(uuid, uuid, text)                         TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_marketing_passo_salvar(uuid, uuid, uuid, integer, integer, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_marketing_passo_remover(uuid, uuid)                                    TO authenticated;
