-- PM · Briefings (tela 9) · req 8c772726 "Formulário de intake dinâmico (lógica condicional) que cria briefing/job
-- e ROTEIA AO RESPONSÁVEL." — Fatia 2 (Code: desenvolvedor_5_g): roteamento automático. A agência configura, por
-- TIPO DE SERVIÇO, qual atendimento/responsável fica com o briefing; ao escolher o tipo no briefing novo, o
-- atendimento já nasce preenchido (sem escolha manual). O usuário ainda pode trocar.
--
-- Disciplina: ADITIVO e idempotente. RLS por empresa (is_admin() OR company_id IN get_user_company_ids());
-- REVOKE anon/PUBLIC; funções SECURITY DEFINER com guarda de empresa (fn_agency_assert). Não toca dado de cliente.
-- Semente só na empresa DEMO da P&M (guardada por companies.is_demo), para a prova RD-38.

-- ── 1) regra de roteamento por tipo de serviço (configurável por empresa) ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agency_briefing_roteamento (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  tipo_servico   text NOT NULL,
  responsavel_id uuid NOT NULL REFERENCES public.users (id),
  criado_em      timestamptz NOT NULL DEFAULT now(),
  criado_por     uuid,
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid,
  CONSTRAINT agency_briefing_roteamento_tipo_ok CHECK (btrim(tipo_servico) <> ''),
  CONSTRAINT agency_briefing_roteamento_unico UNIQUE (company_id, tipo_servico)
);
COMMENT ON TABLE public.agency_briefing_roteamento IS
  'Roteamento do briefing: por tipo de serviço, qual responsável/atendimento recebe o briefing (req 8c772726).';

CREATE INDEX IF NOT EXISTS agency_briefing_roteamento_company
  ON public.agency_briefing_roteamento (company_id);

-- ── 2) RLS por empresa + grants (nada para anônimo) ───────────────────────────────────────────────────────────────
ALTER TABLE public.agency_briefing_roteamento ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_briefing_roteamento FROM PUBLIC, anon;
GRANT SELECT ON public.agency_briefing_roteamento TO authenticated;
GRANT ALL  ON public.agency_briefing_roteamento TO service_role;
DROP POLICY IF EXISTS agency_briefing_roteamento_empresa ON public.agency_briefing_roteamento;
CREATE POLICY agency_briefing_roteamento_empresa ON public.agency_briefing_roteamento
  FOR SELECT TO authenticated
  USING (is_admin() OR company_id IN (SELECT public.get_user_company_ids()));

-- ── 3) Listar o roteamento da empresa (com o nome do responsável, para o seletor) ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_pm_roteamento_servico(p_company_id uuid)
RETURNS TABLE(tipo_servico text, responsavel_id uuid, responsavel_nome text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  RETURN QUERY
    SELECT r.tipo_servico, r.responsavel_id,
           COALESCE(NULLIF(btrim(u.full_name), ''), u.email)::text
    FROM public.agency_briefing_roteamento r
    JOIN public.users u ON u.id = r.responsavel_id
    WHERE r.company_id = p_company_id
    ORDER BY r.tipo_servico;
END $$;
REVOKE ALL ON FUNCTION public.fn_pm_roteamento_servico(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_roteamento_servico(uuid) TO authenticated, service_role;

-- ── 4) Salvar/limpar a regra de um tipo (configuração da agência). Avisa POR QUE não salvou (CEO 01/12) ───────────
CREATE OR REPLACE FUNCTION public.fn_pm_roteamento_servico_salvar(
  p_company_id     uuid,
  p_tipo_servico   text,
  p_responsavel_id uuid   -- NULL remove a regra daquele tipo
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_tipo text := NULLIF(btrim(p_tipo_servico), '');
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  IF v_tipo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Escolha o tipo de serviço antes de salvar o roteamento.');
  END IF;

  IF p_responsavel_id IS NULL THEN
    DELETE FROM public.agency_briefing_roteamento
     WHERE company_id = p_company_id AND tipo_servico = v_tipo;
    RETURN jsonb_build_object('ok', true, 'tipo_servico', v_tipo, 'responsavel_id', NULL);
  END IF;

  -- o responsável tem de ser usuário da própria empresa (não roteia para fora da agência)
  IF NOT EXISTS (
    SELECT 1 FROM public.user_companies uc
     WHERE uc.user_id = p_responsavel_id AND uc.company_id = p_company_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'O responsável escolhido não faz parte desta agência.');
  END IF;

  INSERT INTO public.agency_briefing_roteamento
    (company_id, tipo_servico, responsavel_id, criado_por, atualizado_por)
  VALUES (p_company_id, v_tipo, p_responsavel_id, v_uid, v_uid)
  ON CONFLICT (company_id, tipo_servico) DO UPDATE
    SET responsavel_id = EXCLUDED.responsavel_id,
        atualizado_em  = now(),
        atualizado_por = v_uid;

  RETURN jsonb_build_object('ok', true, 'tipo_servico', v_tipo, 'responsavel_id', p_responsavel_id);
END $$;
REVOKE ALL ON FUNCTION public.fn_pm_roteamento_servico_salvar(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_roteamento_servico_salvar(uuid, text, uuid) TO authenticated, service_role;

-- ── 5) Semente DEMO (prova RD-38): só na empresa DEMO da P&M (is_demo). Idempotente. ──────────────────────────────
-- Roteia "social_media" e "design" para o responsável padrão da DEMO (bot de screenshot, que já é o responsável dos
-- jobs da DEMO). Não escreve em dado de cliente real; guardada por is_demo.
INSERT INTO public.agency_briefing_roteamento (company_id, tipo_servico, responsavel_id)
SELECT c.id, v.tipo, u.user_id
FROM (VALUES ('social_media'), ('design')) AS v(tipo)
JOIN public.companies c ON c.id = 'b0700000-0000-4000-a000-000000000002' AND c.is_demo = true
JOIN LATERAL (
  SELECT uc.user_id FROM public.user_companies uc
  JOIN public.users u2 ON u2.id = uc.user_id
  WHERE uc.company_id = c.id AND u2.email = 'screenshot@psgestao.com'
  LIMIT 1
) u ON true
ON CONFLICT (company_id, tipo_servico) DO NOTHING;

-- ── 6) Ajuda "?" (RD-95) do roteamento automático ─────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum) VALUES
  ('pm.briefing.roteamento', '/dashboard/pm/briefings', 'Briefings · Intake', 'pm', 'publicado', 46,
   'Roteamento automático', 'Nada a preencher: ao escolher o tipo de serviço, o Atendimento já vem preenchido pela regra da agência.',
   'Evita escolher a pessoa certa a cada briefing — cada tipo de serviço já tem um responsável definido pela agência.',
   'Tipo "Social media" → o atendimento de social da equipe.',
   'Confiar no automático quando o briefing é de exceção: confira e troque o Atendimento se precisar.')
ON CONFLICT (chave) DO NOTHING;
