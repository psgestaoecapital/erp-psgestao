-- P&M · P0 uso real (Eng. Chefe 02/12, item 4) — Seletor de empresa do Workspace
-- (/dashboard/producao) só com as empresas que USAM P&M.
--
-- SINTOMA (uso real): o gestor admin (role adm/acesso_total) via no seletor TODAS as empresas
--   da conta — inclusive as que não usam P&M —, e podia cair numa empresa sem agência, com o
--   Workspace zerado. A tela já escolhia um PADRÃO com dado de agência, mas a LISTA do seletor
--   continuava trazendo todas.
--
-- CORREÇÃO: função canônica que, a partir das empresas visíveis ao usuário (candidatas),
--   devolve só as que têm job OU cliente de agência, com a marca `tem_job` para o front
--   preferir a empresa de Workspace cheio no padrão. Fonte única e correta (EXISTS por empresa,
--   sem teto de linhas do PostgREST que o filtro client-side tinha).
--
-- SEGURANÇA: SECURITY DEFINER, STABLE, search_path fixo. Só devolve empresa que o usuário pode
--   ver (get_user_company_ids() ou is_admin()) — nunca vaza empresa de fora do escopo. Sem
--   escrita; só leitura derivada. REVOKE anon/PUBLIC; EXECUTE só para authenticated.
--
-- Migration ADITIVA e IDEMPOTENTE (CREATE OR REPLACE de função nova). Não altera tabela/dado.
--
-- PROVA RD-38 (DEMO P&M b0700000-0000-4000-a000-000000000002, só leitura):
--   SELECT * FROM fn_pm_empresas_com_agencia(ARRAY['b0700000-0000-4000-a000-000000000002'::uuid])
--   ⇒ 1 linha (a DEMO P&M tem jobs e clientes) com tem_job=true. Empresa sem agência some da lista.

CREATE OR REPLACE FUNCTION public.fn_pm_empresas_com_agencia(p_company_ids uuid[])
 RETURNS TABLE(company_id uuid, tem_job boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT c.id,
         EXISTS (SELECT 1 FROM public.agency_jobs j
                  WHERE j.company_id = c.id AND j.excluido_em IS NULL) AS tem_job
  FROM public.companies c
  WHERE c.id = ANY(p_company_ids)
    AND (c.id IN (SELECT get_user_company_ids()) OR is_admin())
    AND (
      EXISTS (SELECT 1 FROM public.agency_jobs j
               WHERE j.company_id = c.id AND j.excluido_em IS NULL)
      OR EXISTS (SELECT 1 FROM public.agency_clientes a
                  WHERE a.company_id = c.id AND a.excluido_em IS NULL)
    );
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_empresas_com_agencia(uuid[]) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_empresas_com_agencia(uuid[]) TO authenticated;
