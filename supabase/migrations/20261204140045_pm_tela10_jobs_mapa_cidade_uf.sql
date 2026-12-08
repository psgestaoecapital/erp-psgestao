-- P&M · tela 10 (/dashboard/producao) · aba Mapa · requisito 4c4fbbab (P&M-100 · trilha 3)
-- Apoio ao núcleo: a aba Mapa posiciona cada job pelo local do cliente. Hoje agency_jobs /
-- agency_clientes NÃO têm coluna de local, então o mapa sempre cai no estado vazio honesto.
-- Esta função expõe a cidade/UF do CADASTRO ÚNICO do cliente (public.erp_clientes),
-- resolvida pelo vínculo agency_clientes.erp_cliente_id — SEM copiar o endereço para o P&M.
-- Aditiva: cria função nova. SECURITY DEFINER com guarda de empresa (fn__guarda_empresa),
-- scoped por company_id em todos os joins (sem vazamento entre empresas).

CREATE OR REPLACE FUNCTION public.fn_pm_jobs_mapa(p_company_id uuid)
RETURNS TABLE(
  job_id       uuid,
  titulo       text,
  status       text,
  cliente_id   uuid,
  cliente_nome text,
  cidade       text,
  uf           text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN QUERY
  SELECT j.id,
         j.titulo::text,
         j.status::text,
         ac.id,
         COALESCE(NULLIF(btrim(ac.nome), ''), NULLIF(btrim(ac.nome_fantasia), ''))::text AS cliente_nome,
         NULLIF(btrim(ec.cidade), '')::text AS cidade,
         NULLIF(btrim(ec.uf), '')::text     AS uf
  FROM public.agency_jobs j
  LEFT JOIN public.agency_clientes ac
         ON ac.id = j.cliente_id
        AND ac.company_id = p_company_id
        AND ac.excluido_em IS NULL
  LEFT JOIN public.erp_clientes ec
         ON ec.id = ac.erp_cliente_id
        AND ec.company_id = p_company_id
        AND ec.excluido_em IS NULL
  WHERE j.company_id = p_company_id
    AND j.excluido_em IS NULL
  ORDER BY (NULLIF(btrim(ec.cidade), '') IS NULL), ec.uf, ec.cidade, j.titulo;
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_jobs_mapa(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_jobs_mapa(uuid) TO authenticated;
