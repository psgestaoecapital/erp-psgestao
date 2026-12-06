-- conserto-main · Briefings: "Disponível para briefing" sempre 0 em quem tem contrato ativo.
--
-- CAUSA (provada em produção, 02/12): fn_pm_briefing_disponiveis declara RETURNS TABLE(... contrato_numero text ...),
-- mas erp_contratos.numero é varchar(20). Com qualquer linha no resultado, o RETURN QUERY aborta:
--   "structure of query does not match function result type — Returned type character varying(20) does not
--    match expected type text in column 4".
-- A RPC volta 400 e a tela mostra 0 disponíveis. Só funciona em empresa SEM contrato ligado a proposta.
--
-- FIX: mesmo corpo e mesma guarda; só CAST explícito de cada coluna de saída para o tipo declarado.
CREATE OR REPLACE FUNCTION public.fn_pm_briefing_disponiveis(p_company_id uuid)
 RETURNS TABLE(proposta_id uuid, proposta_numero text, contrato_id uuid, contrato_numero text, cliente_id uuid, cliente_nome text, item_id uuid, servico text, unidade text, periodicidade text, quantidade numeric, valor_unitario numeric, valor_total numeric, data_inicio date, data_fim date, objeto text, escopo text, condicoes text, briefings_feitos integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Guarda multi-empresa: só a própria empresa (ou admin). Sem acesso → vazio (não vaza dado de outra empresa).
  IF p_company_id IS NULL THEN RETURN; END IF;
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN RETURN; END IF;

  RETURN QUERY
  WITH base AS (
    SELECT p.id               AS b_proposta_id,
           p.numero::text     AS b_proposta_numero,
           p.cliente_id       AS b_cliente_id,
           p.titulo::text     AS b_titulo,
           c.id               AS b_contrato_id,
           c.numero::text     AS b_contrato_numero,
           c.data_inicio::date AS b_data_inicio,
           c.data_fim::date   AS b_data_fim,
           c.valor_mensal::numeric AS b_valor_mensal,
           c.periodicidade::text AS b_periodicidade,
           c.objeto::text     AS b_objeto,
           c.escopo::text     AS b_escopo,
           c.condicoes_especificas::text AS b_condicoes
    FROM public.agency_propostas p
    JOIN public.erp_contratos c
      ON c.id = p.contrato_id
     AND c.excluido_em IS NULL
     AND lower(c.status) = 'ativo'
    WHERE p.company_id = p_company_id
      AND p.deleted_at IS NULL
      AND p.contrato_id IS NOT NULL
  ),
  linhas AS (
    -- serviços vendidos (itens da proposta)
    SELECT b.b_proposta_id, b.b_proposta_numero, b.b_contrato_id, b.b_contrato_numero, b.b_cliente_id,
           i.id AS l_item_id,
           COALESCE(NULLIF(btrim(i.descricao::text), ''), NULLIF(btrim(i.tipo_servico::text), ''), 'Serviço') AS l_servico,
           i.unidade::text AS l_unidade,
           COALESCE(NULLIF(btrim(i.periodicidade::text), ''), b.b_periodicidade) AS l_periodicidade,
           COALESCE(i.quantidade, 1)::numeric AS l_quantidade,
           i.valor_unitario::numeric AS l_valor_unitario,
           i.valor_total::numeric AS l_valor_total,
           b.b_data_inicio, b.b_data_fim, b.b_objeto, b.b_escopo, b.b_condicoes
    FROM base b
    JOIN public.agency_proposta_itens i
      ON i.proposta_id = b.b_proposta_id AND i.excluido_em IS NULL
    UNION ALL
    -- proposta sem itens → 1 linha do contrato inteiro (ex.: CTR-2026-0004)
    SELECT b.b_proposta_id, b.b_proposta_numero, b.b_contrato_id, b.b_contrato_numero, b.b_cliente_id,
           NULL::uuid AS l_item_id,
           COALESCE(NULLIF(btrim(b.b_escopo), ''), NULLIF(btrim(b.b_objeto), ''), NULLIF(btrim(b.b_titulo), ''), 'Serviço do contrato') AS l_servico,
           NULL::text AS l_unidade,
           b.b_periodicidade AS l_periodicidade,
           1::numeric AS l_quantidade,
           b.b_valor_mensal AS l_valor_unitario,
           b.b_valor_mensal AS l_valor_total,
           b.b_data_inicio, b.b_data_fim, b.b_objeto, b.b_escopo, b.b_condicoes
    FROM base b
    WHERE NOT EXISTS (
      SELECT 1 FROM public.agency_proposta_itens i
      WHERE i.proposta_id = b.b_proposta_id AND i.excluido_em IS NULL
    )
  )
  SELECT l.b_proposta_id, l.b_proposta_numero, l.b_contrato_id, l.b_contrato_numero, l.b_cliente_id,
         COALESCE(cl.nome_fantasia, cl.nome)::text AS cliente_nome,
         l.l_item_id, l.l_servico, l.l_unidade, l.l_periodicidade, l.l_quantidade,
         l.l_valor_unitario, l.l_valor_total, l.b_data_inicio, l.b_data_fim,
         l.b_objeto, l.b_escopo, l.b_condicoes,
         COALESCE((
           SELECT count(*) FROM public.agency_briefings bf
           WHERE bf.proposta_origem_id = l.b_proposta_id
             AND bf.company_id = p_company_id
             AND bf.excluido_em IS NULL
         ), 0)::int AS briefings_feitos
  FROM linhas l
  LEFT JOIN public.agency_clientes cl ON cl.id = l.b_cliente_id
  ORDER BY l.b_contrato_numero, l.l_servico;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_briefing_disponiveis(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_briefing_disponiveis(uuid) TO authenticated, service_role;
