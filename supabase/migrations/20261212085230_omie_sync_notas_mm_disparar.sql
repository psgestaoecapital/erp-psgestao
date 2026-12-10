-- MM cutover Fase 3 — disparo do histórico de NOTAS (NFS-e modelo 99) da M.M pelo Vercel (server-side).
--
-- POR QUE (RD-38 / ESTEIRA-SAFE): fn_omie_sync_notas_mm fazia net.http_post DIRETO do banco, em LOOP,
-- esperando a OMIE página a página (pg_sleep). Essa é exatamente a latência que travou os cadastros e
-- NÃO pode ir pela esteira. Esta função NÃO busca nada na OMIE: faz UM único net.http_post ASSÍNCRONO
-- para o endpoint do Vercel /api/omie/sync (que agora puxa as NFS-e server-side, igual aos 5 cadastros),
-- registra em erp_sync_log e RETORNA NA HORA. Mesmo mecanismo do fn_sync_empresa — zero chamada longa,
-- zero loop, zero pg_cron. SÓ M.M (cutover Fase 3): qualquer outra company_id é recusada.
--
-- Aditiva e idempotente (CREATE OR REPLACE). Não cria job em cron.job. Não toca jobid 3/4.
--
-- ci-sem-guarda: fn_omie_sync_notas_mm_disparar — ferramenta de cutover SÓ-serviço (REVOKE de PUBLIC/anon/authenticated abaixo; nenhum cliente logado a chama por RPC), TRAVADA na M.M (qualquer outra company_id → RAISE), grava só em erp_sync_log (orquestração, não dado de cliente). fn__guarda_empresa/is_admin conferem auth.uid(), que é NULL na conexão de serviço — quebraria o disparo. Sem risco de IDOR.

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
    VALUES (p_company_id, 'falha', 'Empresa sem credenciais Omie cadastradas', 'notas_99_manual', now())
    RETURNING id INTO v_log_id;
    RETURN v_log_id;
  END IF;

  INSERT INTO erp_sync_log (company_id, fase, trigger_type)
  VALUES (p_company_id, 'sync_omie_notas', 'notas_99_manual') RETURNING id INTO v_log_id;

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

-- Ferramenta de cutover (lê segredo do Vault, dispara worker): só a conexão de serviço chama.
REVOKE ALL ON FUNCTION public.fn_omie_sync_notas_mm_disparar(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_omie_sync_notas_mm_disparar(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.fn_omie_sync_notas_mm_disparar(uuid) FROM authenticated;
