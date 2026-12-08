-- P&M · tela 126 (Automação de marketing) · reqs 17247ee6 + ebbdf06b · fatia 3 (BANCO) · motor de disparo
--
-- Requisitos (blueprint_tela_requisito, essenciais):
--   17247ee6 — "E-mail marketing personalizado por contato usando dados do CRM."
--   ebbdf06b — "Fluxos de automação e nutrição de leads por comportamento."
--
-- Fatia 1 (banco) criou SEQUÊNCIA + PASSO. Fatia 2 (tela) ligou a UI de edição. Esta fatia 3 cria o MOTOR DE
-- DISPARO + o HISTÓRICO POR LEAD: ao disparar uma sequência para um conjunto de leads, o motor agenda cada passo
-- (data = entrada + atraso_dias do passo) e grava uma linha de HISTÓRICO por lead × passo.
--
-- RD-42 (estado honesto) — NADA É ENVIADO AQUI. Enquanto o provedor de e-mail do próprio cliente não está conectado
-- (sequencia.provedor_conectado = false), cada agendamento nasce com status 'aguardando_conexao': a sequência fica
-- pronta e o histórico mostra o que SERIA enviado, mas o disparo real (integração com o provedor do cliente +
-- vault) é fatia posterior, SENSÍVEL. Este motor nunca chama serviço externo nem manda e-mail.
--
-- Segurança: RLS por company_id, sem policy permissiva, REVOKE anon/PUBLIC. Escrita só pelas RPCs SECURITY DEFINER,
-- que validam a empresa (fn_agency_assert, fail-closed) e CADA id recebido (sequência e leads da própria empresa).
-- Aditiva e idempotente (não re-agenda lead já pendente na mesma sequência). Sem UPDATE/DELETE em dado de cliente.

-- ============================ TABELA DE HISTÓRICO ============================
CREATE TABLE IF NOT EXISTS public.agency_marketing_envio (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  sequencia_id  uuid NOT NULL REFERENCES public.agency_marketing_sequencia(id) ON DELETE CASCADE,
  passo_id      uuid NOT NULL REFERENCES public.agency_marketing_passo(id) ON DELETE CASCADE,
  lead_id       uuid NOT NULL REFERENCES public.agency_leads(id) ON DELETE CASCADE,
  -- aguardando_conexao: sem provedor conectado (RD-42). agendado: pronto para o disparo futuro. enviado/cancelado: estados futuros.
  status        text NOT NULL DEFAULT 'aguardando_conexao'
                  CHECK (status IN ('aguardando_conexao','agendado','enviado','cancelado')),
  agendado_para timestamptz NOT NULL,
  enviado_em    timestamptz,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  -- um lead só tem um agendamento por passo da sequência (idempotência do disparo)
  CONSTRAINT uq_agency_mkt_envio UNIQUE (sequencia_id, passo_id, lead_id)
);

CREATE INDEX IF NOT EXISTS ix_agency_mkt_envio_company ON public.agency_marketing_envio (company_id);
CREATE INDEX IF NOT EXISTS ix_agency_mkt_envio_seq_lead ON public.agency_marketing_envio (sequencia_id, lead_id);

ALTER TABLE public.agency_marketing_envio ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_marketing_envio FROM anon, PUBLIC;

DROP POLICY IF EXISTS mkt_envio_sel ON public.agency_marketing_envio;
CREATE POLICY mkt_envio_sel ON public.agency_marketing_envio
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- ============================ RPC DE LEITURA (histórico por lead) ============================
CREATE OR REPLACE FUNCTION public.fn_pm_marketing_envios(p_company_id uuid, p_sequencia_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL OR p_sequencia_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_obrigatorios');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  -- a sequência tem de ser da própria empresa
  IF NOT EXISTS (SELECT 1 FROM public.agency_marketing_sequencia
                  WHERE id = p_sequencia_id AND company_id = p_company_id AND deleted_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sequencia_nao_encontrada');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', e.id, 'lead_id', e.lead_id, 'lead_nome', l.nome, 'lead_empresa', l.empresa,
    'passo_id', e.passo_id, 'passo_ordem', p.ordem, 'assunto', p.assunto,
    'status', e.status, 'agendado_para', e.agendado_para, 'enviado_em', e.enviado_em
  ) ORDER BY l.nome, p.ordem), '[]'::jsonb) INTO v_rows
  FROM public.agency_marketing_envio e
  JOIN public.agency_marketing_passo p ON p.id = e.passo_id
  JOIN public.agency_leads l ON l.id = e.lead_id
  WHERE e.sequencia_id = p_sequencia_id AND e.company_id = p_company_id;

  RETURN jsonb_build_object('ok', true, 'envios', v_rows);
END;
$function$;

-- ============================ RPC DE DISPARO (agenda, não envia) ============================
-- Enfileira os leads informados (ou todos os leads da empresa elegíveis pelo gatilho da sequência) e agenda cada
-- passo. RD-42: sem provedor conectado, status 'aguardando_conexao' e NADA é enviado.
CREATE OR REPLACE FUNCTION public.fn_pm_marketing_sequencia_disparar(
  p_company_id   uuid,
  p_sequencia_id uuid,
  p_lead_ids     uuid[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_seq    public.agency_marketing_sequencia%ROWTYPE;
  v_status text;
  v_leads  uuid[];
  v_n_leads integer := 0;
  v_n_envios integer := 0;
  v_tem_passo boolean;
BEGIN
  IF p_company_id IS NULL OR p_sequencia_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_obrigatorios');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT * INTO v_seq FROM public.agency_marketing_sequencia
   WHERE id = p_sequencia_id AND company_id = p_company_id AND deleted_at IS NULL;
  IF v_seq.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sequencia_nao_encontrada');
  END IF;
  IF NOT v_seq.ativo THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sequencia_pausada');
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.agency_marketing_passo WHERE sequencia_id = p_sequencia_id) INTO v_tem_passo;
  IF NOT v_tem_passo THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sequencia_sem_passo');
  END IF;

  -- RD-42: só agenda de verdade se o provedor estiver conectado; senão, histórico "aguardando_conexao".
  v_status := CASE WHEN v_seq.provedor_conectado THEN 'agendado' ELSE 'aguardando_conexao' END;

  -- Conjunto de leads: os informados (validados contra a própria empresa) OU, se nenhum, os elegíveis pelo gatilho.
  IF p_lead_ids IS NOT NULL AND array_length(p_lead_ids, 1) IS NOT NULL THEN
    SELECT array_agg(l.id) INTO v_leads
    FROM public.agency_leads l
    WHERE l.id = ANY (p_lead_ids) AND l.company_id = p_company_id AND l.deleted_at IS NULL;
  ELSE
    SELECT array_agg(l.id) INTO v_leads
    FROM public.agency_leads l
    WHERE l.company_id = p_company_id AND l.deleted_at IS NULL
      AND (
        v_seq.gatilho_tipo = 'manual'
        OR (v_seq.gatilho_tipo = 'etapa_lead' AND v_seq.gatilho_valor IS NOT NULL AND l.etapa = v_seq.gatilho_valor)
        OR (v_seq.gatilho_tipo = 'origem'     AND v_seq.gatilho_valor IS NOT NULL AND l.origem = v_seq.gatilho_valor)
      );
  END IF;

  IF v_leads IS NULL OR array_length(v_leads, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'leads', 0, 'envios', 0, 'status', v_status);
  END IF;
  v_n_leads := array_length(v_leads, 1);

  -- Agenda cada passo para cada lead; idempotente pelo UNIQUE (não re-agenda o que já existe).
  WITH novos AS (
    INSERT INTO public.agency_marketing_envio (company_id, sequencia_id, passo_id, lead_id, status, agendado_para)
    SELECT p_company_id, p_sequencia_id, p.id, led, v_status, now() + make_interval(days => p.atraso_dias)
    FROM public.agency_marketing_passo p
    CROSS JOIN unnest(v_leads) AS led
    WHERE p.sequencia_id = p_sequencia_id
    ON CONFLICT ON CONSTRAINT uq_agency_mkt_envio DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_n_envios FROM novos;

  RETURN jsonb_build_object('ok', true, 'leads', v_n_leads, 'envios', v_n_envios, 'status', v_status);
END;
$function$;

-- ============================ GRANTS ============================
REVOKE ALL ON FUNCTION public.fn_pm_marketing_envios(uuid, uuid)                       FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_marketing_sequencia_disparar(uuid, uuid, uuid[])   FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_marketing_envios(uuid, uuid)                       TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_marketing_sequencia_disparar(uuid, uuid, uuid[])   TO authenticated;

-- ============================ SEED SÓ-DEMO (RD-69) ============================
-- Uma sequência de exemplo na DEMO P&M (b0700000-0000-4000-a000-000000000002), guardada por is_demo. Não toca
-- empresa real. Idempotente: só cria se ainda não existir a sequência de exemplo.
DO $seed$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-000000000002';
  v_seq  uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.companies WHERE id = v_demo AND is_demo = true) THEN
    SELECT id INTO v_seq FROM public.agency_marketing_sequencia
     WHERE company_id = v_demo AND nome = 'Boas-vindas ao lead novo' AND deleted_at IS NULL
     LIMIT 1;
    IF v_seq IS NULL THEN
      INSERT INTO public.agency_marketing_sequencia (company_id, nome, objetivo, gatilho_tipo, gatilho_valor, ativo)
      VALUES (v_demo, 'Boas-vindas ao lead novo',
              'Apresentar a agência e marcar a primeira reunião', 'manual', NULL, true)
      RETURNING id INTO v_seq;

      INSERT INTO public.agency_marketing_passo (company_id, sequencia_id, ordem, atraso_dias, assunto, corpo)
      VALUES
        (v_demo, v_seq, 1, 0,  'Olá {{nome}}, que bom receber a {{empresa}} por aqui',
         E'Oi {{nome}},\n\nVi o interesse da {{empresa}} e queria me apresentar. Em 15 minutos mostro como podemos ajudar.\n\nTopa marcar uma conversa?'),
        (v_demo, v_seq, 2, 3,  'Uma ideia rápida para a {{empresa}}',
         E'Oi {{nome}},\n\nSeparei uma ideia de campanha pensada para a {{empresa}}. Posso te enviar?');
    END IF;
  END IF;
END
$seed$;
