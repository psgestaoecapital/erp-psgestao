-- P&M · F4 fatia 2 (auditoria P&M 02/12) · TRAVA a versão da peça ao aprovar
-- Problema: quando o cliente aprova pelo link público, o job passava a 'publicado' SEM registrar QUAL versão
-- da peça final foi aprovada. Se a agência editar/subir uma nova versão depois, perde-se o registro do que o
-- cliente realmente viu e aprovou.
-- Esta migration:
--   1) adiciona em agency_jobs as colunas aprovacao_peca_id / aprovacao_peca_versao (ADITIVAS, nullable);
--   2) REESCREVE fn_pm_job_aprovar_publico para, no momento da aprovação, CAPTURAR a última peça final do
--      PRÓPRIO job e GRAVAR id+versão aprovados (a "trava"), devolvendo peca_versao na resposta.
-- Aditiva (nenhuma coluna some, nenhum comportamento removido). A guarda continua sendo o TOKEN do job (o
-- cliente é anon e não tem empresa); empresa e vendedor vêm do PRÓPRIO job casado pelo token, nunca de parâmetro.

ALTER TABLE public.agency_jobs
  ADD COLUMN IF NOT EXISTS aprovacao_peca_id uuid,
  ADD COLUMN IF NOT EXISTS aprovacao_peca_versao integer;

COMMENT ON COLUMN public.agency_jobs.aprovacao_peca_versao IS
  'Versão da peça final TRAVADA no momento da aprovação do cliente (F4 · auditoria 02/12). Imutável após aprovar.';
COMMENT ON COLUMN public.agency_jobs.aprovacao_peca_id IS
  'Id da peça final travada no momento da aprovação do cliente (F4 · auditoria 02/12).';

-- ci-allow-anon: fn_pm_job_aprovar_publico — aprovação PÚBLICA por token (lista ANON_APROVADAS do CEO);
-- SECURITY DEFINER sem REVOKE anon de propósito: o cliente é anônimo e o TOKEN é a única chave,
-- a empresa/vendedor saem do próprio job casado pelo token (ver ci-sem-guarda abaixo).
CREATE OR REPLACE FUNCTION public.fn_pm_job_aprovar_publico(p_token text, p_nome text DEFAULT NULL::text, p_ip text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id    uuid;
  v_comp  uuid;
  v_status text;
  v_titulo text;
  v_valor numeric;
  v_pct   numeric;
  v_resp  uuid;
  v_now   timestamptz := now();
  v_nome  text;
  v_hash  text;
  v_comissao jsonb := NULL;
  v_com_id uuid;
  v_com_valor numeric;
  v_peca_id uuid;
  v_peca_versao integer;
BEGIN
  -- ci-sem-guarda: fn_pm_job_aprovar_publico — a guarda é o TOKEN do job (cliente é anon e não tem empresa);
  -- a empresa e o vendedor vêm do PRÓPRIO job casado pelo token, nunca de parâmetro do cliente.
  SELECT id, company_id, status, titulo, valor_job, percentual_comissao, responsavel_id
    INTO v_id, v_comp, v_status, v_titulo, v_valor, v_pct, v_resp
    FROM agency_jobs WHERE aprovacao_token = p_token AND excluido_em IS NULL FOR UPDATE;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'não encontrado');
  END IF;
  IF v_status = 'publicado' THEN
    RETURN jsonb_build_object('ok', true, 'ja', 'aprovado');
  END IF;
  IF v_status <> 'em_aprovacao' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'este job não está disponível para aprovação');
  END IF;

  v_nome := coalesce(nullif(btrim(p_nome), ''), 'Cliente (link)');
  v_hash := encode(extensions.digest(
    p_token || '|' || v_id::text || '|' || v_now::text || '|' || coalesce(p_ip,'') || '|' || coalesce(p_user_agent,''),
    'sha256'), 'hex');

  -- F4 fatia 2: TRAVA a versão — a última peça final do PRÓPRIO job no momento da aprovação.
  SELECT p.id, p.versao
    INTO v_peca_id, v_peca_versao
    FROM agency_job_peca_final p
   WHERE p.job_id = v_id AND p.company_id = v_comp
   ORDER BY p.versao DESC NULLS LAST, p.created_at DESC
   LIMIT 1;

  UPDATE agency_jobs
     SET status='publicado', aprovacao_origem='cliente',
         aprovado_por_cliente=v_nome, aprovado_em_cliente=v_now,
         aprovacao_ip=p_ip, aprovacao_user_agent=left(coalesce(p_user_agent,''),400),
         aprovacao_peca_id=v_peca_id, aprovacao_peca_versao=v_peca_versao,
         decidido_em=v_now, updated_at=v_now
   WHERE id = v_id;

  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES
    (v_comp, NULL, NULL, 'agency_jobs', v_id::text, 'job_aprovado_cliente',
     jsonb_build_object('status', v_status, 'titulo', v_titulo),
     jsonb_build_object('status','publicado','origem','cliente','por', v_nome,
                        'assinatura_hash', v_hash, 'user_agent', left(coalesce(p_user_agent,''),400),
                        'peca_id', v_peca_id, 'peca_versao', v_peca_versao));

  -- cadeia job -> comissão: mesma regra do fn_pm_job_mover_status ao entrar em 'publicado'. A comissão é INSERIDA
  -- aqui (não via fn_agency_comissao_criar) porque o cliente é 'anon' e aquela função exige auth.uid()/get_user_company_ids;
  -- aqui a empresa e o vendedor vêm do PRÓPRIO job casado pelo token (sem risco de outra empresa).
  IF COALESCE(v_valor,0) > 0 AND COALESCE(v_pct,0) > 0 AND v_resp IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM agency_comissao c WHERE c.job_id = v_id AND c.deleted_em IS NULL) THEN
    v_com_valor := round(COALESCE(v_valor,0) * COALESCE(v_pct,0) / 100.0, 2);
    INSERT INTO agency_comissao (company_id, job_id, vendedor_id, base_valor, percentual, valor_comissao, competencia, status)
    VALUES (v_comp, v_id, v_resp, v_valor, v_pct, v_com_valor, date_trunc('month', now())::date, 'prevista')
    RETURNING id INTO v_com_id;
    INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
    VALUES (v_comp, NULL, NULL, 'agency_comissao', v_com_id::text, 'comissao_criar',
            jsonb_build_object('vendedor_id', v_resp, 'job_id', v_id, 'base_valor', v_valor,
                               'percentual', v_pct, 'valor_comissao', v_com_valor, 'origem', 'aprovacao_cliente'));
    v_comissao := jsonb_build_object('ok', true, 'id', v_com_id, 'valor_comissao', v_com_valor);
  END IF;

  RETURN jsonb_build_object('ok', true, 'aprovado', true, 'assinatura_hash', v_hash,
    'peca_versao', v_peca_versao, 'comissao', v_comissao);
END;
$function$;
