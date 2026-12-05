-- Aba Codes · "Qualidade por vertical": decidir "em reauditoria" POR DADO, sem lista cravada.
-- CEO 29/11 (TEMPORÁRIO): uma vertical fica EM REAUDITORIA (barra cinza, sem o % antigo) quando a
-- nota mais recente dela veio do auditor que não existe mais (aud8) e ela ainda NÃO tem a nota do
-- gate medido. A vertical SAI de reauditoria quando a última foto dela tem menos de 7 dias e veio do
-- Eng. Chefe ou do gate PP3 (erp_auditor_matriz_runs.trigger_origin in ('eng-chefe','pp3')).
-- Antes isso era um Set(['pm']) cravado no front (BarrasQualidadeVertical.tsx) — errado (só 'pm') e que
-- prendia a P&M em cinza mesmo com a nota medida (run 3050, eng-chefe, 30/11) já gravada. Esta função
-- devolve, por dado, a lista de verticais ainda em reauditoria, para o front montar o conjunto sozinho.
-- ADITIVA: função NOVA, só leitura, mesma guarda da fn_codes_qualidade_vertical (service_role ou PS admin).
CREATE OR REPLACE FUNCTION public.fn_codes_verticais_em_reauditoria()
 RETURNS TABLE(area_slug text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Mesma guarda do diagnóstico da esteira: só service_role ou PS admin leem.
  IF NOT (auth.role() = 'service_role' OR public.fn_eh_ps_admin()) THEN RETURN; END IF;

  RETURN QUERY
  WITH norm AS (  -- normaliza a área da tela para o slug da vertical (igual à fn_codes_qualidade_vertical)
    SELECT s.rota,
           CASE s.area WHEN 'hub_construcao' THEN 'hub'
                       WHEN 'revenda'        THEN 'revenda_veiculos'
                       WHEN 'ehs'            THEN 'compliance'
                       ELSE s.area END AS a
    FROM public.system_screens s
  ),
  ult AS (  -- última foto por rota base, com a ORIGEM do run (quem disparou a auditoria)
    SELECT DISTINCT ON (split_part(m.rota_completa, '?', 1))
           split_part(m.rota_completa, '?', 1) AS rota,
           m.consultado_em,
           r.trigger_origin
    FROM public.erp_auditor_matriz_resultados m
    JOIN public.erp_auditor_matriz_runs r ON r.id = m.run_id
    WHERE m.status = 'completo' AND m.score_pct IS NOT NULL
    ORDER BY split_part(m.rota_completa, '?', 1), m.consultado_em DESC
  ),
  por_tela AS (
    SELECT n.a,
           u.trigger_origin,
           (u.consultado_em >= now() - interval '7 days') AS fresca
    FROM norm n
    LEFT JOIN ult u ON u.rota = n.rota
  )
  -- EM REAUDITORIA = a vertical TEM foto fresca, mas NENHUMA dela veio do gate medido
  -- (eng-chefe/pp3): a nota fresca é só do auditor morto (aud8). Vertical sem foto fresca nenhuma é
  -- "não auditada" (outro estado), não entra aqui.
  SELECT p.a
  FROM por_tela p
  GROUP BY p.a
  HAVING count(*) FILTER (WHERE p.fresca) > 0
     AND count(*) FILTER (WHERE p.fresca AND p.trigger_origin IN ('eng-chefe', 'pp3')) = 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_codes_verticais_em_reauditoria() FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_codes_verticais_em_reauditoria() TO authenticated, service_role;
