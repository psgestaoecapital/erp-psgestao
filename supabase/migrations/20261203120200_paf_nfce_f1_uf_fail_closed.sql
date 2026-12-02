-- PAF-NFC-e SC · F1 — trava de produção fail-closed por UF (nit da revisão da #7126, Eng. Chefe 01/12).
-- A F0 só bloqueava quando a UF era comprovadamente SC; com uf_fiscal NULA/desconhecida a produção passava.
-- Agora UF desconhecida BLOQUEIA a produção (fail-closed): sem saber a UF, não arrisca emitir NFC-e em produção.
-- Mantém: fora de SC (UF conhecida ≠ SC) não é alvo do Ato; SC só com credenciamento + vínculo no SAT.
-- Aditiva: CREATE OR REPLACE da função (read-only); ACL preservada.
CREATE OR REPLACE FUNCTION public.fn_paf_nfce_producao_bloqueada(p_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $fn$
  WITH e AS (
    SELECT upper(btrim(COALESCE((SELECT c.uf_fiscal FROM public.companies c WHERE c.id = p_company_id), ''))) AS uf
  )
  SELECT CASE
    WHEN (SELECT uf FROM e) = '' THEN true                       -- UF desconhecida → fail-closed (bloqueia)
    WHEN (SELECT uf FROM e) <> 'SC' THEN false                   -- fora de SC não é alvo do Ato DIAT 54/2026
    WHEN (SELECT numero_credenciamento FROM public.paf_desenvolvedora WHERE id = 1) IS NOT NULL
         AND COALESCE((SELECT sc_vinculada_sat FROM public.erp_fiscal_provider_config
                       WHERE company_id = p_company_id AND provider = 'focusnfe' AND ativo
                       ORDER BY atualizado_em DESC NULLS LAST LIMIT 1), false) THEN false  -- SC credenciado + vinculado
    ELSE true                                                    -- SC sem credenciamento/vínculo → bloqueia
  END
$fn$;
REVOKE ALL ON FUNCTION public.fn_paf_nfce_producao_bloqueada(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_paf_nfce_producao_bloqueada(uuid) TO authenticated, service_role;
