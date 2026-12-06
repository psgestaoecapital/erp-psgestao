-- Fiscal/RTC · CGSN 196/2026 (item 6 da fila fiscal P0): relatório, para o
-- contador, de "a receber em 31/12" das empresas do Simples Nacional.
--
-- CONTEXTO LEGAL: a Resolução CGSN 196/2026 determina que a empresa do Simples
-- Nacional que apura a receita pelo regime de CAIXA deve incluir, na competência
-- de dezembro, os valores de vendas já realizadas e AINDA NÃO RECEBIDOS até
-- 31/12. O contador precisa, portanto, da lista dos títulos a receber que
-- continuam em aberto na virada do ano, por empresa do Simples.
--
-- ADITIVA: cria UMA função nova de LEITURA. Nada é gravado; nenhum dado de
-- cliente é alterado. Guarda padrão (fn__guarda_empresa) — só a própria empresa.
-- Set-based, sem chamada de função por linha e sem varredura fora de
-- company_id + ano (disciplina do incidente 03/10).
--
-- REGRA DO SALDO: para cada título de erp_receber emitido até 31/12 do ano
-- pedido, o "recebido até a data de corte" é a soma das baixas (erp_receber_baixa)
-- com data <= 31/12; o saldo a receber = valor do título - recebido até o corte.
-- Entram só os títulos com saldo positivo. A data de pagamento histórica vem da
-- baixa (e não de valor_pago, que é acumulado), para o corte do ano fechar certo.
--
-- ESCOPO: só empresas cujo regime é Simples Nacional (companies.regime_tributario
-- começa com 'simples'); para as demais a função devolve 0 linhas (a CGSN 196 não
-- se aplica). O ano é parametrizável e por padrão é o ano corrente.

CREATE OR REPLACE FUNCTION public.fn_fiscal_simples_a_receber_fim_ano(
  p_company_id uuid,
  p_ano integer DEFAULT EXTRACT(YEAR FROM current_date)::integer)
RETURNS TABLE (
  receber_id          uuid,
  cliente_nome        text,
  numero_documento    text,
  numero_nf           text,
  data_emissao        date,
  data_vencimento     date,
  valor               numeric,
  recebido_ate_corte  numeric,
  saldo_a_receber     numeric,
  data_corte          date)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_corte   date;
  v_simples boolean;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);

  v_corte := make_date(GREATEST(COALESCE(p_ano, EXTRACT(YEAR FROM current_date)::integer), 2000), 12, 31);

  SELECT lower(COALESCE(c.regime_tributario, '')) LIKE 'simples%'
    INTO v_simples
  FROM public.companies c
  WHERE c.id = p_company_id;

  -- CGSN 196 só se aplica a empresa do Simples; fora disso, relatório vazio.
  IF NOT COALESCE(v_simples, false) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.cliente_nome::text,
    r.numero_documento::text,
    r.numero_nf::text,
    r.data_emissao,
    r.data_vencimento,
    round(r.valor, 2),
    round(COALESCE(b.recebido, 0), 2),
    round(r.valor - COALESCE(b.recebido, 0), 2),
    v_corte
  FROM public.erp_receber r
  LEFT JOIN LATERAL (
    SELECT sum(bb.valor) AS recebido
    FROM public.erp_receber_baixa bb
    WHERE bb.receber_id = r.id
      AND bb.deleted_at IS NULL
      AND bb.data <= v_corte
  ) b ON true
  WHERE r.company_id = p_company_id
    AND r.deleted_at IS NULL
    AND r.data_emissao IS NOT NULL
    AND r.data_emissao <= v_corte
    AND (r.valor - COALESCE(b.recebido, 0)) > 0.005
  ORDER BY r.data_vencimento NULLS LAST, r.data_emissao, r.id;
END;
$fn$;

COMMENT ON FUNCTION public.fn_fiscal_simples_a_receber_fim_ano(uuid, integer) IS
  'CGSN 196/2026: títulos a receber ainda em aberto em 31/12 do ano, por empresa do Simples Nacional (regime de caixa). Leitura; guarda por empresa.';

REVOKE ALL ON FUNCTION public.fn_fiscal_simples_a_receber_fim_ano(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_simples_a_receber_fim_ano(uuid, integer) TO authenticated, service_role;
