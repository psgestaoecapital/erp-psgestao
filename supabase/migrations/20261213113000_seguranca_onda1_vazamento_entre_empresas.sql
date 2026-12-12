-- Segurança · Onda 1 (Eng. Chefe 11/12, pedido do CEO após alerta externo de "baixar o banco").
-- Auditoria feita como atacante (chave pública + usuário logado SEM empresa, em BEGIN…ROLLBACK):
--   • sem login, tabelas de clientes protegidas (RLS ligada nas 1.172 tabelas) — nada vaza;
--   • COM qualquer conta logada (o cadastro do site está aberto e sem confirmação de e-mail):
--       1. bucket system-screenshots: 13.604 prints listáveis e baixáveis até SEM login;
--       2. bucket conciliacao-arquivos: qualquer logado lê/envia extrato de QUALQUER empresa;
--       3. bucket templates-publicos: qualquer logado envia, troca ou apaga arquivo;
--       4. tabela compliance_epi_assinatura_tokens: tokens de assinatura de EPI (com telefone) legíveis SEM login;
--       5. tabela erp_contexto_projeto (memória interna de engenharia): qualquer logado lê e altera;
--       6. 14 funções do banco devolvem/alteram dado de OUTRA empresa sem checar vínculo.
-- Correção: fecha cada ponto sem mudar o comportamento para quem é da empresa (guarda padrão
-- public.fn__guarda_empresa: libera serviço e equipe PS, recusa quem não tem vínculo).

-- ─── 1. Prints do robô: só a equipe PS lê (a tela usa URL assinada, não pública) ───
DROP POLICY IF EXISTS screenshots_public_read ON storage.objects;

-- ─── 2. Extratos da conciliação: só a pasta da própria empresa (<company_id>/arquivo) ───
DROP POLICY IF EXISTS conciliacao_arquivos_select ON storage.objects;
DROP POLICY IF EXISTS conciliacao_arquivos_insert ON storage.objects;
CREATE POLICY conciliacao_arquivos_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'conciliacao-arquivos'
         AND ((storage.foldername(name))[1] IN (SELECT public.get_user_company_ids()::text) OR public.is_admin()));
CREATE POLICY conciliacao_arquivos_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'conciliacao-arquivos'
         AND ((storage.foldername(name))[1] IN (SELECT public.get_user_company_ids()::text) OR public.is_admin()));

-- ─── 3. Modelos públicos: leitura continua pública; escrita só equipe PS ───
DROP POLICY IF EXISTS templates_publicos_upload_admin ON storage.objects;
DROP POLICY IF EXISTS templates_publicos_update_admin ON storage.objects;
DROP POLICY IF EXISTS templates_publicos_delete_admin ON storage.objects;
CREATE POLICY templates_publicos_upload_admin ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'templates-publicos' AND public.fn_eh_ps_admin());
CREATE POLICY templates_publicos_update_admin ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'templates-publicos' AND public.fn_eh_ps_admin());
CREATE POLICY templates_publicos_delete_admin ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'templates-publicos' AND public.fn_eh_ps_admin());

-- ─── 4. Tokens de assinatura de EPI: a página pública usa só as funções por token ───
DROP POLICY IF EXISTS epi_tokens_public_read_for_signing ON public.compliance_epi_assinatura_tokens;
REVOKE ALL ON public.compliance_epi_assinatura_tokens FROM anon;

-- ─── 5. Memória interna de engenharia: só equipe PS (Codes e rotinas usam a conexão de serviço) ───
DROP POLICY IF EXISTS contexto_authenticated_select ON public.erp_contexto_projeto;
DROP POLICY IF EXISTS contexto_authenticated_insert ON public.erp_contexto_projeto;
DROP POLICY IF EXISTS contexto_authenticated_update ON public.erp_contexto_projeto;
CREATE POLICY contexto_ps_admin_rw ON public.erp_contexto_projeto FOR ALL TO authenticated
  USING (public.fn_eh_ps_admin()) WITH CHECK (public.fn_eh_ps_admin());
REVOKE ALL ON public.erp_contexto_projeto FROM anon;

-- ─── 6. Funções sem checagem de vínculo com a empresa ───
-- Reescreve a partir da definição VIVA, inserindo a guarda padrão no início. Idempotente (pula quem já
-- tem a guarda) e à prova de erro: se a função não estiver no formato esperado, a migration PARA.
DO $$
DECLARE
  r record; v_def text; v_new text; v_guarda text;
  v_alvos text[] := ARRAY[
    'public.fn_nr36_upload_listar(uuid,date,date)',
    'public.fn_bpo_modo_foco_empresa(uuid)',
    'public.fn_compliance_calendar_priorizado(uuid,integer,boolean)',
    'public.fn_pessoa_existe_por_cnpj(uuid,text)',
    'public.fn_bpo_validar_assignment_completo(uuid)',
    'public.fn_mutuo_categoria(uuid,text)',
    'public.next_orcamento_numero(uuid)',
    'public.fn_takeoff_planta_procurar_por_hash(uuid,text)',
    'public.fn_mao_obra_encargos_vigentes(uuid,date)',
    'public.fn_pec_manejo_painel(uuid,uuid)',
    'public.fn_pec_manejo_pasto_painel(uuid)',
    'public.fn_empresa_areas_status(uuid)',
    'public.fn_ind_abate_regra_efetiva(uuid)',
    'public.fn_curva_abc_estoque(uuid[])',
    'public.fn_auditor_matriz_disparar_todas_areas(uuid,text[])'];
  v_alvo text;
BEGIN
  FOREACH v_alvo IN ARRAY v_alvos LOOP
    SELECT p.oid, l.lanname, p.proname INTO r
      FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
     WHERE p.oid = v_alvo::regprocedure;
    v_def := pg_get_functiondef(r.oid);
    IF v_def ~ '(fn__guarda_empresa|apenas_equipe_ps_seguranca_onda1)' THEN CONTINUE; END IF;

    v_guarda := CASE
      WHEN r.proname = 'fn_curva_abc_estoque' THEN
        'PERFORM public.fn__guarda_empresa(_cid) FROM unnest(p_company_ids) AS _cid;'
      WHEN r.proname = 'fn_auditor_matriz_disparar_todas_areas' THEN
        'IF auth.uid() IS NOT NULL AND NOT public.fn_eh_ps_admin() THEN RAISE EXCEPTION ''Apenas a equipe PS'' USING ERRCODE = ''42501'', HINT = ''apenas_equipe_ps_seguranca_onda1''; END IF;'
      WHEN r.lanname = 'sql' THEN
        'SELECT public.fn__guarda_empresa(p_company_id);'
      ELSE 'PERFORM public.fn__guarda_empresa(p_company_id);'
    END;

    IF r.lanname = 'plpgsql' THEN
      -- primeiro BEGIN do corpo (linha própria), logo depois do DECLARE
      v_new := regexp_replace(v_def, E'(\\$function\\$(?:.|\n)*?\n)(BEGIN|begin)[ \t]*\n', E'\\1\\2' || chr(10) || '  ' || v_guarda || chr(10));
    ELSIF r.lanname = 'sql' THEN
      v_new := replace(v_def, 'AS $function$' || chr(10), 'AS $function$' || chr(10) || '  ' || v_guarda || chr(10));
    ELSE
      RAISE EXCEPTION 'seguranca_onda1: linguagem inesperada em %', v_alvo;
    END IF;

    IF v_new = v_def OR position(v_guarda IN v_new) = 0 OR position(E'\\n  ' || v_guarda IN v_new) > 0 THEN
      RAISE EXCEPTION 'seguranca_onda1: não consegui inserir a guarda em %', v_alvo;
    END IF;
    EXECUTE v_new;
  END LOOP;
END $$;

-- Grants explícitos das funções reescritas (CREATE OR REPLACE mantém, reafirmado por garantia)
REVOKE ALL ON FUNCTION public.fn_nr36_upload_listar(uuid,date,date) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_bpo_modo_foco_empresa(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_compliance_calendar_priorizado(uuid,integer,boolean) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pessoa_existe_por_cnpj(uuid,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_bpo_validar_assignment_completo(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_mutuo_categoria(uuid,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.next_orcamento_numero(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_takeoff_planta_procurar_por_hash(uuid,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_mao_obra_encargos_vigentes(uuid,date) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pec_manejo_painel(uuid,uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pec_manejo_pasto_painel(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_empresa_areas_status(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ind_abate_regra_efetiva(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_curva_abc_estoque(uuid[]) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_auditor_matriz_disparar_todas_areas(uuid,text[]) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_nr36_upload_listar(uuid,date,date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_bpo_modo_foco_empresa(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_compliance_calendar_priorizado(uuid,integer,boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_pessoa_existe_por_cnpj(uuid,text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_bpo_validar_assignment_completo(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_categoria(uuid,text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.next_orcamento_numero(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_takeoff_planta_procurar_por_hash(uuid,text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_mao_obra_encargos_vigentes(uuid,date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_pec_manejo_painel(uuid,uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_pec_manejo_pasto_painel(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_empresa_areas_status(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_ind_abate_regra_efetiva(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_curva_abc_estoque(uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_auditor_matriz_disparar_todas_areas(uuid,text[]) TO authenticated, service_role;
