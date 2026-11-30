-- Conector do sistema de manutenção — fn_manut_conector_status passa a devolver TOTAIS reais por tabela
-- (Eng. Chefe 30/11, follow-up da PR-3): `contagens` só reflete o que entrou na ÚLTIMA rodada; a tela de
-- Conectores precisa do TOTAL acumulado (ex.: "3.010 ordens · 2.117 checklists · 31 locais"). Este total sai de
-- count(*) por tabela manut_* da empresa — tabelas pequenas e indexadas por company_id (não varre nada grande;
-- respeita o incidente 03/10).
--
-- ADITIVA: só acrescenta a chave `totais` ao jsonb de retorno. Mesma guarda de empresa (is_admin OU
-- get_user_company_ids), mesmos grants (authenticated/service_role), mesma assinatura. Nenhum dado tocado.

CREATE OR REPLACE FUNCTION public.fn_manut_conector_status(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_cfg public.manut_conector_config; v_cred boolean;
BEGIN
  IF NOT (public.is_admin() OR p_company_id IN (SELECT public.get_user_company_ids())) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;
  v_cred := public.fn_manut_conector_tem_credencial(p_company_id);
  SELECT * INTO v_cfg FROM public.manut_conector_config WHERE company_id = p_company_id;
  RETURN jsonb_build_object(
    'tem_credencial', v_cred,
    'ativo', coalesce(v_cfg.ativo, true),
    'cadencia_min', coalesce(v_cfg.cadencia_min, 30),
    'ultimo_status', v_cfg.ultimo_status,
    'ultimo_erro', v_cfg.ultimo_erro,
    'ultima_sync_em', v_cfg.ultima_sync_em,
    'ultima_sync_ok_em', v_cfg.ultima_sync_ok_em,
    'contagens', coalesce(v_cfg.contagens, '{}'::jsonb),
    -- TOTAIS acumulados por tabela (o que a tela mostra); count(*) por empresa, barato e indexado.
    'totais', jsonb_build_object(
      'ativo',    (SELECT count(*) FROM public.manut_ativo    WHERE company_id = p_company_id),
      'ordem',    (SELECT count(*) FROM public.manut_ordem    WHERE company_id = p_company_id),
      'execucao', (SELECT count(*) FROM public.manut_execucao WHERE company_id = p_company_id),
      'membro',   (SELECT count(*) FROM public.manut_membro   WHERE company_id = p_company_id),
      'servico',  (SELECT count(*) FROM public.manut_servico  WHERE company_id = p_company_id),
      'peca',     (SELECT count(*) FROM public.manut_peca     WHERE company_id = p_company_id),
      'anexo',    (SELECT count(*) FROM public.manut_anexo    WHERE company_id = p_company_id),
      'chamado',  (SELECT count(*) FROM public.manut_chamado  WHERE company_id = p_company_id)
    ));
END $$;
REVOKE ALL ON FUNCTION public.fn_manut_conector_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_manut_conector_status(uuid) TO authenticated, service_role;
