-- P&M · tela 126 (Leads) · req e4923987 · fatia 2 (BANCO) — FORMULÁRIO PÚBLICO DE LEAD: submissão ANÔNIMA
--
-- Depende da fatia 1 (20261209210345_pm_lead_form_publico_token_banco): o ciclo de vida do token por empresa.
-- Esta fatia cria o acesso ANÔNIMO (RD-42, formulário público sem custo): quem tem o link com o token ATIVO
-- de uma empresa pode criar 1 lead no funil daquela empresa, com origem fixa 'formulario'. Nenhum dado é
-- devolvido ao anônimo além de ok/erro; o company_id vem SEMPRE do token (o anônimo nunca o escolhe).
--
-- Proteções:
--   • só token ATIVO cria lead; token inválido/revogado → erro, sem vazar se a empresa existe;
--   • limite por token/hora (campo limite_hora da fatia 1), contado numa tabela de log append-only;
--   • origem travada em 'formulario' e etapa inicial 'novo'; sem cliente_id/responsavel_id vindos do anônimo;
--   • LGPD: o dado é do PRÓPRIO titular (o lead se cadastra); consentimento é dele.
-- Aditiva e idempotente. RLS por company_id, REVOKE anon/PUBLIC na tabela (a escrita é só pela função DEFINER).

-- Log de submissões (para o limite por hora e rastro) -------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agency_lead_form_submissao (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id    uuid NOT NULL REFERENCES public.agency_lead_form_token(id) ON DELETE CASCADE,
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  lead_id     uuid REFERENCES public.agency_leads(id) ON DELETE SET NULL,
  criado_em   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_agency_lead_form_submissao_token_hora
  ON public.agency_lead_form_submissao (token_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS ix_agency_lead_form_submissao_company
  ON public.agency_lead_form_submissao (company_id);

ALTER TABLE public.agency_lead_form_submissao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_lead_form_submissao FROM anon, PUBLIC;

-- Leitura só por membro da empresa (authenticated); escrita só pela RPC DEFINER abaixo (sem policy de INSERT).
DROP POLICY IF EXISTS lead_form_submissao_sel ON public.agency_lead_form_submissao;
CREATE POLICY lead_form_submissao_sel ON public.agency_lead_form_submissao
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- SUBMETER: cria 1 lead a partir do token público (chamável por anon) ----------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_lead_form_submeter(
  p_token     text,
  p_nome      text,
  p_email     text DEFAULT NULL,
  p_telefone  text DEFAULT NULL,
  p_empresa   text DEFAULT NULL,
  p_mensagem  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tid     uuid;
  v_comp    uuid;
  v_lim     integer;
  v_usadas  integer;
  v_nome    text := btrim(COALESCE(p_nome, ''));
  v_etapa   text;
  v_lead    uuid;
BEGIN
  IF COALESCE(btrim(p_token), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'token_obrigatorio',
      'mensagem', 'Link inválido: o formulário não pôde ser identificado.');
  END IF;
  IF v_nome = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio',
      'mensagem', 'Informe seu nome para enviarmos seu contato.');
  END IF;

  -- Token precisa estar ATIVO. Mesma resposta para inexistente e revogado (não vaza se a empresa existe).
  SELECT t.id, t.company_id, t.limite_hora
    INTO v_tid, v_comp, v_lim
  FROM public.agency_lead_form_token t
  WHERE t.token = btrim(p_token) AND t.ativo = true;

  IF v_tid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'token_invalido',
      'mensagem', 'Este formulário não está mais disponível. Fale com quem enviou o link.');
  END IF;

  -- Limite por token/hora
  SELECT count(*) INTO v_usadas
  FROM public.agency_lead_form_submissao s
  WHERE s.token_id = v_tid AND s.criado_em > (now() - interval '1 hour');

  IF v_usadas >= v_lim THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'limite_excedido',
      'mensagem', 'Muitos envios agora há pouco. Tente novamente em alguns minutos.');
  END IF;

  -- Garante a origem 'formulario' configurada para a empresa (fn_agency_leads_valida_origem exige origem
  -- configurada quando a empresa tem origens). Assim o lead do formulário público aparece nos filtros de origem.
  IF NOT EXISTS (SELECT 1 FROM public.agency_lead_origem WHERE company_id = v_comp AND chave = 'formulario') THEN
    INSERT INTO public.agency_lead_origem (id, company_id, chave, nome, ordem, ativo, criado_em)
    VALUES (gen_random_uuid(), v_comp, 'formulario', 'Formulário público',
            COALESCE((SELECT max(ordem) FROM public.agency_lead_origem WHERE company_id = v_comp), 0) + 10,
            true, now());
  END IF;

  -- Etapa inicial = 1ª etapa "normal" ativa do funil de leads da empresa (respeita fn_agency_leads_valida_etapa);
  -- empresa sem funil configurado cai em 'novo' (o trigger só valida quando há funil_etapa).
  SELECT fe.chave INTO v_etapa
  FROM public.funil_etapa fe
  WHERE fe.company_id = v_comp AND fe.tipo_funil = 'leads' AND fe.ativo = true AND fe.tipo_etapa = 'normal'
  ORDER BY fe.ordem
  LIMIT 1;
  v_etapa := COALESCE(v_etapa, 'novo');

  -- ci-sem-guarda: fn_pm_lead_form_submeter — formulário público (RD-42): o anônimo não tem empresa; o company_id
  -- vem SEMPRE do token ATIVO (v_comp, derivado de agency_lead_form_token acima), nunca de parâmetro do cliente.
  -- Não há guarda por get_user_company_ids/fn__guarda_empresa porque não há sessão; a empresa é a dona do token.
  INSERT INTO public.agency_leads
    (company_id, nome, empresa, origem, canal_contato, etapa, etapa_desde,
     contato_email, contato_telefone, observacoes, criado_por)
  VALUES
    (v_comp, v_nome, NULLIF(btrim(COALESCE(p_empresa, '')), ''), 'formulario', 'formulario_publico', v_etapa, now(),
     NULLIF(btrim(COALESCE(p_email, '')), ''), NULLIF(btrim(COALESCE(p_telefone, '')), ''),
     NULLIF(btrim(COALESCE(p_mensagem, '')), ''), NULL)
  RETURNING id INTO v_lead;

  INSERT INTO public.agency_lead_form_submissao (token_id, company_id, lead_id)
  VALUES (v_tid, v_comp, v_lead);

  RETURN jsonb_build_object('ok', true,
    'mensagem', 'Recebemos seu contato. Em breve falaremos com você.');
END;
$function$;

-- ci-allow-anon: formulário público de captação de lead (RD-42 / req e4923987)
-- A função é chamável por anon de propósito: é o endpoint do formulário público de lead. Exige token ATIVO no corpo,
-- deriva o company_id só do token, trava origem/etapa e limita por token/hora; aprovada em scripts/anon-funcoes-aprovadas.ts.
REVOKE ALL ON FUNCTION public.fn_pm_lead_form_submeter(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_lead_form_submeter(text, text, text, text, text, text) TO anon, authenticated;
