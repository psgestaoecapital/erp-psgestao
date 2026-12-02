-- =============================================================================
-- conserto-main · DRE gerencial da indústria (ind_dre_fato): só a direção lê,
-- e a carga não fica exposta ao usuário comum.
--
-- Por quê: a migration 20261204123010 (DRE-1) deixou ind_dre_fato legível por
-- qualquer usuário da empresa (inclusive vendedor/operador) e as 3 funções
-- executáveis por qualquer usuário logado da empresa. A tabela guarda custos,
-- compras com CPF/CNPJ de fornecedor e a folha. Este conserto TRAVA antes de
-- qualquer carga; o ajuste completo (folha agregada, item_ref da devolução)
-- vem na PR de AJUSTES do DRE-1.
--
-- Aditiva: não apaga dado; só troca a política e os GRANTs.
-- =============================================================================

-- 1) Quem pode ver o DRE gerencial: admin, dono da conta ou gerente da conta.
CREATE OR REPLACE FUNCTION public.fn__dre_pode_ver(p_company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT public.is_admin()
      OR public.is_client_owner(p_company_id)
      OR EXISTS (
           SELECT 1 FROM public.tenant_user_roles r
            WHERE r.user_id = auth.uid()
              AND r.company_id = p_company_id
              AND COALESCE(r.is_active, true)
              AND r.role IN ('CLIENT_OWNER', 'CLIENT_MANAGER'));
$fn$;

COMMENT ON FUNCTION public.fn__dre_pode_ver(uuid) IS
  'DRE gerencial (custos, compras, folha): só admin, dono ou gerente da conta.';

REVOKE ALL ON FUNCTION public.fn__dre_pode_ver(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__dre_pode_ver(uuid) TO authenticated, service_role;

-- 2) Leitura da tabela de fatos: só a direção da própria empresa.
DROP POLICY IF EXISTS ind_dre_fato_read ON public.ind_dre_fato;
CREATE POLICY ind_dre_fato_read ON public.ind_dre_fato
  FOR SELECT TO authenticated
  USING (public.fn__dre_pode_ver(company_id));

-- 3) Carga (DELETE + recarga) e gravação no psgc_dre: só serviço até a tela
--    (DRE-2) chegar com a guarda dela. Nenhuma tela chama estas funções hoje.
REVOKE EXECUTE ON FUNCTION public.fn_ind_dre_refresh(uuid, date, date)      FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_ind_dre_para_psgc(uuid, integer, integer) FROM authenticated;

-- 4) Drill ("De onde vem este valor"): só serviço até o DRE-2 colocar a guarda
--    fn__dre_pode_ver dentro da função.
REVOKE EXECUTE ON FUNCTION public.fn_ind_dre_fato_drill(uuid, integer, integer, text, text) FROM authenticated;
