-- P&M · Aprovação por link — PRIORIDADE 04/06 · fatia (a): prazo da aprovação definido no envio.
-- Quando o link do cliente é gerado (1º envio), grava uma data-limite de aprovação no job.
-- Padrão: 2 dias úteis a partir de hoje (BR). (Padrão por fee ainda não é modelado; entra em fatia seguinte.)
--
-- SEGURANÇA / RD-94.1: migration ADITIVA (coluna nova, nullable, sem default) + CREATE OR REPLACE da função
-- SECURITY DEFINER existente (sensível → revisao-eng-chefe). RLS de agency_jobs inalterada; REVOKE anon mantido
-- (GRANT SELECT da coluna nova só para authenticated). A função valida empresa (get_user_company_ids) e usuário.
--
-- REGRA PDOIS (PRIORIDADE 00): nada retroativo. A coluna nasce NULL em todos os registros existentes (inclusive
-- Pdois) e o prazo só é gravado em link gerado DEPOIS do merge, e nunca sobrescreve um valor já existente
-- (COALESCE). Nenhuma linha existente é alterada por esta migration.

BEGIN;

-- 1) Coluna aditiva e neutra (sem default: registros antigos permanecem NULL).
ALTER TABLE public.agency_jobs
  ADD COLUMN IF NOT EXISTS aprovacao_prazo date;

COMMENT ON COLUMN public.agency_jobs.aprovacao_prazo IS
  'P&M aprovação do cliente (fatia a): data-limite para o cliente aprovar o job pelo link. Gravada no 1º envio do link (padrão 2 dias úteis). Aditiva/neutra; nada retroativo.';

-- Coluna nova precisa de GRANT de coluna explícito (agency_jobs usa grants por coluna). Só authenticated lê; anon NÃO.
GRANT SELECT (aprovacao_prazo) ON public.agency_jobs TO authenticated;

-- 2) Função de geração do link passa a definir o prazo no 1º envio (idempotente: só na criação do token).
CREATE OR REPLACE FUNCTION public.fn_pm_job_gerar_link_aprovacao(p_job_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_comp   uuid;
  v_status text;
  v_token  text;
  v_prazo  date;
  v_uid    uuid := auth.uid();
  v_hoje   date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT company_id, status, aprovacao_token, aprovacao_prazo
    INTO v_comp, v_status, v_token, v_prazo
    FROM agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF v_comp IS NULL OR v_comp NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;

  IF v_token IS NULL THEN
    v_token := encode(extensions.digest(gen_random_uuid()::text || clock_timestamp()::text || random()::text, 'sha256'), 'hex');
    -- Prazo de aprovação definido no envio: 2 dias úteis a partir de hoje (BR). COALESCE preserva um prazo já
    -- gravado por outra via e nunca sobrescreve (Pdois/retroativo-safe).
    v_prazo := COALESCE(v_prazo, fn_proximo_dia_util(fn_proximo_dia_util(v_hoje + 1) + 1));
    UPDATE agency_jobs
       SET aprovacao_token = v_token, aprovacao_token_em = now(),
           aprovacao_prazo = v_prazo, updated_at = now()
     WHERE id = p_job_id;
    INSERT INTO public.audit_log_global
      (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
    VALUES
      (v_comp, v_uid, (SELECT email FROM public.users WHERE id = v_uid),
       'agency_jobs', p_job_id::text, 'job_link_aprovacao_gerado',
       jsonb_build_object('origem', 'link_cliente', 'prazo', v_prazo));
  END IF;

  RETURN jsonb_build_object('ok', true, 'token', v_token, 'status', v_status, 'prazo', v_prazo);
END;
$function$;

-- SECURITY DEFINER: fecha a RPC a quem não está logado (IDOR). Só authenticated executa.
REVOKE ALL ON FUNCTION public.fn_pm_job_gerar_link_aprovacao(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_gerar_link_aprovacao(uuid) TO authenticated;

-- 3) Ajuda "?" do indicador novo (RD-95).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES (
  'pm.aprovacao.prazo_aprovacao',
  '/dashboard/pm/aprovacao',
  'Aprovação do cliente',
  'Prazo de aprovação',
  'Nada a preencher: é a data-limite para o cliente aprovar o job. Fica definida sozinha quando você gera o link do cliente.',
  'Mostra até quando o cliente deve aprovar o job pelo link. No 1º envio do link, o sistema calcula o prazo padrão de 2 dias úteis. Serve para você acompanhar quem está perto de vencer e cobrar o cliente a tempo.',
  'Gerou o link numa segunda-feira: o prazo de aprovação fica para quarta-feira (2 dias úteis).',
  'O prazo só aparece depois que o link do cliente é gerado. Jobs antigos, sem link gerado, ainda não têm prazo.',
  'pm_comercial',
  541,
  1,
  'publicado'
)
ON CONFLICT (chave) DO NOTHING;

COMMIT;
