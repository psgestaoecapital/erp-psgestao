-- Cutover Fase 3 (M.M) — correção do disparo do histórico de notas (NFS-e modelo 99).
-- A versão anterior (20261212085230) gravava em erp_sync_log com fase='sync_omie_notas' e
-- trigger_type='notas_99_manual', que violam os CHECKs da tabela
--   erp_sync_log_fase_check:         fase IN (iniciando, sync_omie, etl, sucesso, falha, timeout)
--   erp_sync_log_trigger_type_check: trigger_type IN (cron, manual, webhook, coletor_atak, coletor_atak_backfill)
-- Resultado: o disparo falhava com 23514 e o cutover não saía. Esta migration usa os valores
-- permitidos (fase='sync_omie', trigger_type='manual'), espelhando fn_sync_empresa; o que
-- distingue a chamada de notas segue sendo o corpo do POST (sync_type='notas_99'). Aditiva e
-- idempotente (CREATE OR REPLACE); não toca dado de cliente.
--
-- ci-sem-guarda: fn_omie_sync_notas_mm_disparar — ferramenta de cutover SÓ-serviço (REVOKE de
-- anon/authenticated; MM fixada no corpo; escreve só erp_sync_log). fn__guarda_empresa/is_admin
-- conferem auth.uid(), que é NULL na conexão de serviço — quebraria o disparo. Sem risco de IDOR.
CREATE OR REPLACE FUNCTION public.fn_omie_sync_notas_mm_disparar(p_company_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_mm constant uuid := '1163bb56-616b-435d-a9a3-621e562dfb55';
  v_log_id uuid; v_request_id bigint;
  v_endpoint text := 'https://erp-psgestao.vercel.app/api/omie/sync';
  v_app_key text; v_app_secret text;
BEGIN
  IF p_company_id <> v_mm THEN
    RAISE EXCEPTION 'Importador histórico OMIE (notas): habilitado apenas para a M.M (cutover Fase 3). company_id=%', p_company_id;
  END IF;

  -- Base sem a M.M (ex.: vaga de teste, cujo schema não traz empresas reais): nada a disparar — sai sem
  -- gravar log nem postar. Guarda de existência de empresa real (padrão das migrations do cutover).
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = v_mm) THEN
    RETURN NULL;
  END IF;

  SELECT public.fn_credencial_empresa_ler('omie','app_key',id), public.fn_credencial_empresa_ler('omie','app_secret',id)
    INTO v_app_key, v_app_secret FROM companies WHERE id = p_company_id;
  IF v_app_key IS NULL OR v_app_secret IS NULL THEN
    INSERT INTO erp_sync_log (company_id, fase, erro, trigger_type, finalizado_em)
    VALUES (p_company_id, 'falha', 'Empresa sem credenciais Omie cadastradas', 'manual', now())
    RETURNING id INTO v_log_id;
    RETURN v_log_id;
  END IF;

  INSERT INTO erp_sync_log (company_id, fase, trigger_type)
  VALUES (p_company_id, 'sync_omie', 'manual') RETURNING id INTO v_log_id;

  -- UM post assíncrono (pg_net) · retorna o request_id na hora · o Vercel pagina a OMIE e grava o staging.
  SELECT net.http_post(
    url := v_endpoint,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' ||
        (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'SUPABASE_SERVICE_ROLE_KEY_FOR_WORKER')),
    body := jsonb_build_object('company_id', p_company_id::text, 'sync_type', 'notas_99'),
    timeout_milliseconds := 280000
  ) INTO v_request_id;

  UPDATE erp_sync_log SET http_response = jsonb_build_object('pg_net_request_id', v_request_id) WHERE id = v_log_id;
  RETURN v_log_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_omie_sync_notas_mm_disparar(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_omie_sync_notas_mm_disparar(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.fn_omie_sync_notas_mm_disparar(uuid) FROM authenticated;
