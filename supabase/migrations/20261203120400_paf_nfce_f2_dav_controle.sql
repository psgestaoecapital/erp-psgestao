-- PAF-NFC-e SC · F2 (DAV) — Req V / VI.III do Anexo II (Ato DIAT 54/2026): "Controle dos DAV".
-- No ERP o DAV (Documento Auxiliar de Venda) é o PEDIDO: documento de pré-venda gerado a partir da Tabela de
-- Mercadorias (Req VIII) que, ao ser faturado, dá origem ao DF-e. Esta função READ-ONLY classifica cada DAV pela
-- SITUAÇÃO exigida pelo Req VI.III — "em aberto" / "associado a um DF-e" / "baixado" — e é a base do relatório
-- "Controle dos DAV" (Arquivo III / Menu Fiscal, que vem na F3). ADITIVA: função nova, nenhuma DDL de estrutura,
-- nenhum dado de cliente tocado. O pedido NÃO é apagável (só cancelável via fn_pedido_cancelar) — a não-exclusão
-- do DAV já é a regra hoje; aqui só expomos a leitura de controle.
CREATE OR REPLACE FUNCTION public.fn_dav_controle(
  p_company_id uuid,
  p_de  date DEFAULT NULL,
  p_ate date DEFAULT NULL,
  p_situacao text DEFAULT 'todos'            -- todos | aberto | associado | baixado (Req VI.III b)
)
RETURNS TABLE(
  pedido_id uuid, numero text, data date, cliente text, cliente_doc text,
  total numeric, situacao text, dfe_modelo text, dfe_numero text, dfe_chave text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $fn$
DECLARE v_sit text := lower(coalesce(nullif(btrim(p_situacao), ''), 'todos'));
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF v_sit NOT IN ('todos','aberto','associado','baixado') THEN
    RAISE EXCEPTION 'situacao invalida: % (use todos|aberto|associado|baixado)', p_situacao;
  END IF;
  RETURN QUERY
  WITH dfe AS (
    -- DF-e AUTORIZADO associado ao pedido (o mais recente por número). Rejeitada/cancelada/processando não contam.
    SELECT DISTINCT ON (ne.pedido_id) ne.pedido_id, ne.modelo, ne.numero, ne.chave
    FROM public.erp_nfe_emitidas ne
    WHERE ne.company_id = p_company_id AND ne.status = 'autorizada' AND ne.pedido_id IS NOT NULL
    ORDER BY ne.pedido_id, ne.numero DESC
  ),
  base AS (
    SELECT p.id, p.numero::text AS numero, COALESCE(p.data_pedido, p.created_at::date) AS dt,
           p.cliente_nome::text AS cliente_nome, p.cliente_cnpj::text AS cliente_cnpj,
           p.total, d.modelo, d.numero AS dfe_num, d.chave,
           -- Req VI.III (Anexo II): SÓ 3 situações. DF-e autorizado define "associado" ANTES do status do pedido —
           -- faturamento emite o DF-e, então faturado-com-NF-e é "associado", não "baixado".
           CASE
             WHEN d.pedido_id IS NOT NULL
                  THEN 'associado'   -- houve DF-e autorizado associado (qualquer status do pedido)
             WHEN p.status IN ('cancelado','revertido','faturado')
                  THEN 'baixado'     -- encerrado SEM DF-e (cancelado/revertido, ou faturado sem documento fiscal)
             ELSE 'aberto'           -- o resto (pré-venda em aberto)
           END AS sit
    FROM public.erp_pedidos p
    LEFT JOIN dfe d ON d.pedido_id = p.id
    WHERE p.company_id = p_company_id
  )
  SELECT b.id, b.numero, b.dt, b.cliente_nome, b.cliente_cnpj, b.total, b.sit, b.modelo, b.dfe_num, b.chave
  FROM base b
  WHERE (p_de  IS NULL OR b.dt >= p_de)
    AND (p_ate IS NULL OR b.dt <= p_ate)
    AND (v_sit = 'todos' OR b.sit = v_sit)   -- 3 situações do Req VI.III: aberto | associado | baixado
  ORDER BY b.dt DESC, b.numero DESC;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_dav_controle(uuid,date,date,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_dav_controle(uuid,date,date,text) TO authenticated, service_role;
