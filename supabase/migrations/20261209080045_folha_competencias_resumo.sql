-- P0 Frioeste (Eng. Chefe 07/12 12:46): a tela da Folha lia TODAS as linhas de
-- folha_competencia (uma por matrícula×competência) com .order() e sem paginação.
-- O PostgREST corta em 1.000 linhas: a Frioeste tem 1.593 (9 competências), então
-- os meses mais antigos SOMEM da lista e o mês de corte aparece com contagem/custo
-- errados (06/2026 mostrava 150 func em vez de 184).
--
-- Correção: agregar por competência NO BANCO. A tela passa a ler só o resumo
-- (uma linha por mês) via esta RPC, nunca a tabela inteira.
--
-- LGPD/salário: SECURITY DEFINER com a MESMA guarda da tela (fn__pode_ver_folha);
-- sem permissão a função não devolve linha. Só agregado por competência — nunca
-- salário individual. Aditiva (função NOVA), acima do tip da main.

CREATE OR REPLACE FUNCTION public.fn_folha_competencias_resumo(p_company_id uuid)
RETURNS TABLE (
  competencia   date,
  n_func        integer,
  total_geral   numeric,
  remuneracao   numeric,
  salario_base  numeric,
  secoes        text,
  estimados     integer
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    fc.competencia,
    count(*)::int                                   AS n_func,
    coalesce(sum(fc.total_geral), 0)                AS total_geral,
    coalesce(sum(fc.remuneracao), 0)                AS remuneracao,
    sum(fc.salario_base)                            AS salario_base,
    coalesce(
      max(fc.secoes) FILTER (WHERE fc.secoes LIKE '%13%'),
      max(fc.secoes)
    )                                               AS secoes,
    count(*) FILTER (WHERE fc.custo_estimado)::int  AS estimados
  FROM public.folha_competencia fc
  WHERE fc.company_id = p_company_id
    AND public.fn__pode_ver_folha(p_company_id)
  GROUP BY fc.competencia
  ORDER BY fc.competencia DESC;
$function$;

REVOKE ALL ON FUNCTION public.fn_folha_competencias_resumo(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_folha_competencias_resumo(uuid) TO authenticated;

COMMENT ON FUNCTION public.fn_folha_competencias_resumo(uuid) IS
  'Resumo da folha por competência (count, somas, seções, estimados). Guarda LGPD fn__pode_ver_folha. Evita o corte de 1.000 linhas do PostgREST na tela da Folha. Eng. Chefe 07/12.';
