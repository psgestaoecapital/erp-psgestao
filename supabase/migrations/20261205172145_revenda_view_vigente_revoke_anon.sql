-- Hotfix aceitação @pos (03/12): view do vigente não pode ser legível por anon (#1877 / RD de segurança).
REVOKE ALL ON public.veic_perfil_fiscal_operacao_vigente FROM anon, PUBLIC;
REVOKE ALL ON public.veic_perfil_fiscal_operacao_vigente FROM authenticated;
GRANT SELECT ON public.veic_perfil_fiscal_operacao_vigente TO authenticated;
