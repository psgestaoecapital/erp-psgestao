-- Aba Codes · "Qualidade por vertical" (CEO 29/11, 00b-2): acaba com a lista cravada EM_REAUDITORIA no front.
-- Regra do CEO, sem lista cravada: uma vertical está "em reauditoria" (barra cinza, nota antiga nao vale)
-- quando NAO tem run concluido nos ultimos 7 dias vindo do Eng. Chefe ou do gate medido PP3
-- (erp_auditor_matriz_runs.trigger_origin in ('eng-chefe','pp3')). Assim que o gate medido grava o run
-- (ex.: run 3050 da P&M, trigger_origin 'eng-chefe', 30/11), a vertical sai de reauditoria e passa a
-- mostrar a nota real que a fn_codes_qualidade_vertical ja computa.
--
-- ADITIVA: cria SO uma funcao nova de LEITURA. Nao altera fn_codes_qualidade_vertical, nao mexe em
-- tabela nem em dado de empresa nenhuma. Mesma guarda da fn_codes_qualidade_vertical
-- (service_role ou PS admin); fora disso retorna vazio.
CREATE OR REPLACE FUNCTION public.fn_codes_em_reauditoria()
 RETURNS TABLE(area_slug text, em_reauditoria boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (auth.role() = 'service_role' OR public.fn_eh_ps_admin()) THEN RETURN; END IF;

  RETURN QUERY
  SELECT amc.area_slug,
         NOT EXISTS (
           SELECT 1
           FROM public.erp_auditor_matriz_runs r
           WHERE r.area_id = amc.area_slug
             AND r.status = 'concluido'
             AND r.concluido_em >= now() - interval '7 days'
             AND r.trigger_origin IN ('eng-chefe', 'pp3')
         ) AS em_reauditoria
  FROM public.area_menu_config amc
  WHERE amc.ativo = true
  ORDER BY amc.area_slug;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_codes_em_reauditoria() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_codes_em_reauditoria() FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_codes_em_reauditoria() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_codes_em_reauditoria() TO service_role;
