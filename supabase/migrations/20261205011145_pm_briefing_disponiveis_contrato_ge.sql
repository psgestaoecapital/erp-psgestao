-- P&M · P0 uso real (Eng. Chefe 02/12, item 2) — "Disponível para briefing" só via proposta
--
-- SINTOMA: depois da #7423 a RPC fn_pm_briefing_disponiveis funciona, mas só lista contrato
--   ligado a agency_propostas.contrato_id. Contrato feito direto na GE (a maioria: 12 de 13 na
--   agência piloto) nunca aparece para briefar.
-- CORREÇÃO: além dos contratos nascidos de proposta, inclui todo contrato ATIVO de RECEITA da GE
--   da própria empresa que ainda NÃO tem proposta ligada — 1 linha com o objeto/escopo do contrato,
--   com a MESMA guarda multi-empresa. O cliente sai do espelho (agency_contratos) ou é resolvido
--   do erp_cliente pelo perfil P&M. Nenhum financeiro é gravado; é leitura.
--
-- PROVA RD-38 (produção, agência piloto 36b69d77…, só leitura):
--   SELECT com_proposta, sem_proposta  sobre erp_contratos ativos de receita
--   ⇒ com_proposta = 1, sem_proposta = 12  → hoje a tela mostra 1, passa a mostrar 13.
--   (contratos sem proposta não têm briefing de origem; briefings_feitos = 0 neles.)
--
-- Migration ADITIVA (só CREATE OR REPLACE da RPC). Não altera dado.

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
    -- (1) contratos nascidos de proposta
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
    UNION ALL
    -- (2) contrato ATIVO de RECEITA feito direto na GE, ainda SEM proposta ligada
    SELECT NULL::uuid        AS b_proposta_id,
           NULL::text        AS b_proposta_numero,
           COALESCE(ac.cliente_id,
                    (SELECT a.id FROM public.agency_clientes a
                      WHERE a.company_id = c.company_id AND a.erp_cliente_id = c.cliente_id LIMIT 1)) AS b_cliente_id,
           NULL::text        AS b_titulo,
           c.id              AS b_contrato_id,
           c.numero::text    AS b_contrato_numero,
           c.data_inicio::date AS b_data_inicio,
           c.data_fim::date  AS b_data_fim,
           c.valor_mensal::numeric AS b_valor_mensal,
           c.periodicidade::text AS b_periodicidade,
           c.objeto::text    AS b_objeto,
           c.escopo::text    AS b_escopo,
           c.condicoes_especificas::text AS b_condicoes
    FROM public.erp_contratos c
    LEFT JOIN public.agency_contratos ac ON ac.erp_contrato_id = c.id
    WHERE c.company_id = p_company_id
      AND c.excluido_em IS NULL
      AND lower(c.status) = 'ativo'
      AND COALESCE(c.natureza,'receita') = 'receita'
      AND NOT EXISTS (
        SELECT 1 FROM public.agency_propostas p
        WHERE p.contrato_id = c.id AND p.company_id = p_company_id AND p.deleted_at IS NULL
      )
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
    -- proposta/contrato sem itens → 1 linha do contrato inteiro (ex.: CTR-2026-0004, ou contrato direto da GE)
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

REVOKE ALL ON FUNCTION public.fn_pm_briefing_disponiveis(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_briefing_disponiveis(uuid) TO authenticated;
