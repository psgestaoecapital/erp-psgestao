-- RD-107 · Dossiê NF-e/NFC-e SC-PR (CEO 08/12) · item 3: relatório "rejeições por motivo"
-- Agregado no banco, SEM corte de 1.000 linhas: agrupa as NF-e rejeitadas da empresa por
-- motivo normalizado, para o operador ver o que mais barra (produção SC: IE do destinatário
-- não informada 20, DV da chave 10, duplicidade 6, município inválido 5, IBS/CBS 4...).
--
-- Função NOVA, aditiva, somente leitura. Guarda de empresa padrão (fn__guarda_empresa):
-- cada chamada só enxerga a própria empresa (RLS por company_id no corpo). Service/admin passam.
--
-- Normalização do motivo (para agrupar o que é a mesma rejeição apesar da parte volátil):
--   * remove trechos entre colchetes ([nItem:1], [chNFe:4224...]) que variam por nota;
--   * colapsa espaços e faz trim.
-- Mantém um exemplo (chave/número) e a última ocorrência de cada grupo, e extrai o código
-- da rejeição (3 dígitos após "Rejeição"/"SEFAZ") quando o provedor informa.

CREATE OR REPLACE FUNCTION public.fn_nfe_rejeicoes_resumo(
  p_company_id uuid,
  p_dt_ini date DEFAULT NULL,
  p_dt_fim date DEFAULT NULL
)
RETURNS TABLE(
  codigo_rejeicao text,
  motivo text,
  quantidade bigint,
  ultima_em timestamptz,
  exemplo_chave text,
  exemplo_numero text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);

  RETURN QUERY
  WITH base AS (
    SELECT
      (regexp_match(e.motivo_rejeicao, '(?:rejei[çc][ãa]o|sefaz)\s*:?\s*(\d{3})', 'i'))[1] AS cod,
      nullif(btrim(regexp_replace(
               regexp_replace(coalesce(e.motivo_rejeicao, '(sem motivo informado)'),
                              '\[[^\]]*\]', '', 'g'),
               '\s+', ' ', 'g')), '') AS motivo_norm,
      e.motivo_rejeicao AS motivo_bruto,
      e.chave,
      e.numero,
      e.criado_em
    FROM public.erp_nfe_emitidas e
    WHERE e.company_id = p_company_id
      AND e.status = 'rejeitada'
      AND (p_dt_ini IS NULL OR e.criado_em >= p_dt_ini::timestamptz)
      AND (p_dt_fim IS NULL OR e.criado_em < (p_dt_fim + 1)::timestamptz)
  )
  SELECT
    max(b.cod)                                                   AS codigo_rejeicao,
    coalesce(b.motivo_norm, '(sem motivo informado)')            AS motivo,
    count(*)                                                     AS quantidade,
    max(b.criado_em)                                             AS ultima_em,
    (array_agg(b.chave  ORDER BY b.criado_em DESC) FILTER (WHERE b.chave  IS NOT NULL))[1] AS exemplo_chave,
    (array_agg(b.numero ORDER BY b.criado_em DESC) FILTER (WHERE b.numero IS NOT NULL))[1] AS exemplo_numero
  FROM base b
  GROUP BY coalesce(b.motivo_norm, '(sem motivo informado)')
  ORDER BY count(*) DESC, max(b.criado_em) DESC;
END
$function$;

REVOKE ALL ON FUNCTION public.fn_nfe_rejeicoes_resumo(uuid, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_nfe_rejeicoes_resumo(uuid, date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_nfe_rejeicoes_resumo(uuid, date, date) TO authenticated;

COMMENT ON FUNCTION public.fn_nfe_rejeicoes_resumo(uuid, date, date) IS
  'RD-107 dossiê SC-PR: NF-e rejeitadas da empresa agrupadas por motivo normalizado (sem corte de linhas). Guarda por empresa.';
