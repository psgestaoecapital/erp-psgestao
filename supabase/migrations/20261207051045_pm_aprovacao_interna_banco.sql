-- P&M · tela 123 · req 2100bc4f (fatia 2a · banco) — aprovação INTERNA da peça antes do cliente.
-- Code: desenvolvedor_5_g
-- Hoje o gestor gera o link do cliente direto. A agência pediu uma etapa interna: o gestor dá o OK na
-- peça ANTES de o link sair. Esta fatia é só o BANCO (marca do OK interno + RPC guardada); o botão e a
-- trava do "Link do cliente" vêm na fatia de front, lendo esta marca.
--
-- ADITIVO: 2 colunas NOVAS, nullable, em agency_jobs (ADD COLUMN IF NOT EXISTS — sem reescrita de linha,
-- sem default volátil) + 1 função nova. Não altera RLS/policy, não toca dado de cliente, não muda cálculo
-- nem fluxo existente (o gerar_link segue intacto nesta fatia). Guarda por empresa do usuário
-- (get_user_company_ids), mesmo padrão de fn_pm_job_gerar_link_aprovacao. Rastro em audit_log_global.
-- RD-52: arquivo + PR, faixa dev5 :45-:54, acima da main.

-- 1) marca do OK interno (quem e quando) — nullable, sem default
ALTER TABLE public.agency_jobs
  ADD COLUMN IF NOT EXISTS aprovado_interno_em  timestamptz,
  ADD COLUMN IF NOT EXISTS aprovado_interno_por uuid;

COMMENT ON COLUMN public.agency_jobs.aprovado_interno_em  IS 'tela 123 req 2100bc4f: quando o gestor aprovou a peça internamente (antes do link do cliente). NULL = ainda não aprovada.';
COMMENT ON COLUMN public.agency_jobs.aprovado_interno_por IS 'tela 123 req 2100bc4f: usuário que deu o OK interno na peça.';

-- 2) dar/desfazer o OK interno (guardada por empresa; registra rastro)
CREATE OR REPLACE FUNCTION public.fn_pm_job_aprovar_interno(p_job_id uuid, p_aprovar boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_comp uuid;
  v_uid  uuid := auth.uid();
BEGIN
  SELECT company_id INTO v_comp
    FROM public.agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF v_comp IS NULL OR v_comp NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao');
  END IF;

  IF p_aprovar THEN
    UPDATE public.agency_jobs
       SET aprovado_interno_em = now(), aprovado_interno_por = v_uid, updated_at = now()
     WHERE id = p_job_id;
  ELSE
    UPDATE public.agency_jobs
       SET aprovado_interno_em = NULL, aprovado_interno_por = NULL, updated_at = now()
     WHERE id = p_job_id;
  END IF;

  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES
    (v_comp, v_uid, (SELECT email FROM public.users WHERE id = v_uid),
     'agency_jobs', p_job_id::text,
     CASE WHEN p_aprovar THEN 'job_aprovacao_interna_ok' ELSE 'job_aprovacao_interna_desfeita' END,
     jsonb_build_object('aprovado', p_aprovar));

  RETURN jsonb_build_object('ok', true, 'aprovado_interno', p_aprovar);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_job_aprovar_interno(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_aprovar_interno(uuid, boolean) TO authenticated, service_role;
