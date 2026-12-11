-- Hub · tela 327 (/dashboard/projetos/desempenho · Painel de obra) · req 6d4d1253
-- Fatia 1 (banco): "obras por situação" do painel de obra do Hub V29.3.
-- Leitura agregada, aditiva: agrupa as obras da(s) empresa(s) por status e devolve
-- a contagem e os totais de previsto, medido e custo realizado. O front (PR separada)
-- consome esta função; a tela de desempenho hoje só cobre o comercial por vendedor.
--
-- Segurança: SECURITY DEFINER com a MESMA guarda de empresa de fn_obras_listar
-- (company_id = ANY(p_company_ids) AND company_id IN (SELECT get_user_company_ids())),
-- STABLE, search_path fixo. Só leitura. REVOKE de anon/PUBLIC; GRANT a authenticated.

CREATE OR REPLACE FUNCTION public.fn_hub_painel_obra_situacao(p_company_ids uuid[])
RETURNS TABLE(
  situacao text,
  situacao_label text,
  ordem integer,
  qtd bigint,
  valor_previsto numeric,
  valor_medido numeric,
  custo_realizado numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    o.status AS situacao,
    CASE o.status
      WHEN 'em_andamento' THEN 'Em andamento'
      WHEN 'pausada'      THEN 'Pausada'
      WHEN 'concluida'    THEN 'Concluída'
      WHEN 'planejada'    THEN 'Planejada'
      WHEN 'cancelada'    THEN 'Cancelada'
      ELSE initcap(replace(coalesce(o.status, 'sem situação'), '_', ' '))
    END AS situacao_label,
    CASE o.status
      WHEN 'em_andamento' THEN 0
      WHEN 'planejada'    THEN 1
      WHEN 'pausada'      THEN 2
      WHEN 'concluida'    THEN 3
      WHEN 'cancelada'    THEN 4
      ELSE 9
    END AS ordem,
    count(*)                               AS qtd,
    coalesce(sum(o.valor_previsto), 0)     AS valor_previsto,
    coalesce(sum(o.valor_medido), 0)       AS valor_medido,
    coalesce(sum(o.custo_realizado), 0)    AS custo_realizado
  FROM public.projetos_obras o
  WHERE o.company_id = ANY(p_company_ids)
    AND o.company_id IN (SELECT get_user_company_ids())
    AND o.deleted_at IS NULL
  GROUP BY o.status
  ORDER BY ordem, qtd DESC;
$function$;

REVOKE ALL ON FUNCTION public.fn_hub_painel_obra_situacao(uuid[]) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_hub_painel_obra_situacao(uuid[]) TO authenticated;
