-- P&M · tela 119 (Portal e relatório ao cliente) — req 33831b9d-e213-4643-98d7-506b775fb842:
-- "relatório mensal automático contratado × entregue × resultado".
-- FATIA BANCO: a parte CONTRATADO × ENTREGUE (produção), que é dado da própria P&M. O "× resultado"
-- (financeiro) cruza a GE e é dinheiro — fica para fatia posterior por evento (fronteira P&M×GE, RD do CEO).
--
-- "Automático" = gerado na leitura, sem o usuário compilar nada e SEM cron novo: uma chamada por empresa/mês
-- (padrão BI 28/11 — nunca função por linha). Reusa EXATAMENTE a mesma base da queima do fee
-- (fn_pm_fee_queima): contratos recorrentes ativos, itens COM limite somam o escopo contratado; jobs do
-- contrato, não excluídos, entram conforme o mês.
--   • contratado = soma(quantidade_contratada) dos itens com limite do contrato (escopo comprometido do ciclo).
--   • entregue   = jobs do contrato ENTREGUES (status publicado/concluída) cuja data de entrega cai no mês.
--   • criados    = jobs do contrato abertos no mês (contexto da produção, igual à queima).
--
-- Aditiva (RD-55): função NOVA, nenhum consumidor alterado → zero regressão. O WIRING da tela vem na PR de tela.
-- SECURITY DEFINER com guarda multitenant fail-closed (mesma régua de fn_pm_fee_queima/fn_pm_fee_sinal),
-- search_path fixo, REVOKE anon/PUBLIC, GRANT só a authenticated.
--
-- RD-38 (prova no dado, DEMO P&M b0700000-…-0002), base COALESCE(data_entrega, updated_at::date):
--   • nov/26 (p_mes '2026-11-01'): contratado 19, entregue 4, criados 3, 4 contratos com movimento.
--   • dez/26 (p_mes '2026-12-01'): contratado 19, entregue 1, criados 0, 1 contrato com movimento.

CREATE OR REPLACE FUNCTION public.fn_pm_portal_relatorio_mensal(p_company_id uuid, p_mes date DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_mes    date;
  v_fim    date;
  v_result jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_fee_queima: membro da empresa ou admin (fail-closed)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- mês de referência: 1º dia do mês pedido, ou o mês corrente (fuso de São Paulo) se não vier
  v_mes := date_trunc('month', COALESCE(p_mes, (now() AT TIME ZONE 'America/Sao_Paulo')::date))::date;
  v_fim := (v_mes + interval '1 month')::date;

  WITH por_contrato AS (
    SELECT
      ct.id AS contrato_id,
      ct.cliente_id,
      (SELECT COALESCE(sum(ci.quantidade_contratada), 0)
         FROM agency_contrato_itens ci
        WHERE ci.contrato_id = ct.id
          AND ci.deleted_at IS NULL
          AND ci.quantidade_contratada IS NOT NULL) AS contratado,
      (SELECT count(*)
         FROM agency_jobs j
        WHERE j.contrato_id = ct.id
          AND j.excluido_em IS NULL
          AND j.status IN ('publicado', 'concluida')
          AND COALESCE(j.data_entrega, j.updated_at::date) >= v_mes
          AND COALESCE(j.data_entrega, j.updated_at::date) <  v_fim) AS entregue,
      (SELECT count(*)
         FROM agency_jobs j
        WHERE j.contrato_id = ct.id
          AND j.excluido_em IS NULL
          AND j.status NOT IN ('cancelado', 'cancelada')
          AND j.created_at::date >= v_mes
          AND j.created_at::date <  v_fim) AS criados
    FROM agency_contratos ct
    WHERE ct.company_id = p_company_id
      AND ct.tipo = 'recorrente'
      AND ct.status = 'ativo'
  ),
  agg AS (
    SELECT
      -- linhas do relatório: contratos com escopo contratado OU com movimento no mês
      COALESCE(jsonb_agg(jsonb_build_object(
        'contrato_id', contrato_id,
        'cliente_id',  cliente_id,
        'contratado',  contratado,
        'entregue',    entregue,
        'criados',     criados,
        'pct',         CASE WHEN contratado > 0
                            THEN round((entregue::numeric / contratado) * 100, 0)
                            ELSE NULL END,
        'situacao',    CASE
                         WHEN contratado = 0            THEN 'sem_escopo'
                         WHEN entregue >= contratado    THEN 'cumprido'
                         WHEN entregue > 0              THEN 'parcial'
                         ELSE 'sem_entrega' END
      ) ORDER BY entregue DESC, contratado DESC)
        FILTER (WHERE contratado > 0 OR entregue > 0 OR criados > 0), '[]'::jsonb) AS linhas,
      COALESCE(sum(contratado), 0) AS t_contratado,
      COALESCE(sum(entregue),   0) AS t_entregue,
      COALESCE(sum(criados),    0) AS t_criados
    FROM por_contrato
  )
  SELECT jsonb_build_object(
    'ok',     true,
    'mes',    to_char(v_mes, 'YYYY-MM'),
    'totais', jsonb_build_object(
                'contratado', t_contratado,
                'entregue',   t_entregue,
                'criados',    t_criados,
                'pct',        CASE WHEN t_contratado > 0
                                   THEN round((t_entregue::numeric / t_contratado) * 100, 0)
                                   ELSE NULL END),
    'linhas', linhas
  )
  INTO v_result
  FROM agg;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_portal_relatorio_mensal(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_portal_relatorio_mensal(uuid, date) TO authenticated;

COMMENT ON FUNCTION public.fn_pm_portal_relatorio_mensal(uuid, date) IS
  'P&M tela 119 (portal do cliente): relatório mensal automático contratado × entregue, por contrato recorrente ativo, no mês pedido (ou corrente). Uma chamada por empresa/mês (padrão BI). Fonte do relatório mensal do portal.';

-- RD-95: "?" dos indicadores do relatório mensal do portal. Texto no banco; a UI vem na PR de tela.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/portal-cliente', 'pm', 'publicado'
FROM (VALUES
 ('pm.portal.relatorio_mensal_contratado', 'Portal · Relatório mensal', 'Contratado',
  'Indicador (não é campo): o escopo comprometido do mês — soma das quantidades contratadas dos itens com limite dos fees recorrentes ativos.',
  'Mostra ao cliente quanto do serviço foi contratado para o período, base da comparação com o que foi entregue.',
  'Dois fees com 8 e 4 peças/mês somam 12 de contratado.',
  'Confundir com o valor do fee: o contratado conta PRODUÇÃO (peças/jobs), não dinheiro.',
  1),
 ('pm.portal.relatorio_mensal_entregue', 'Portal · Relatório mensal', 'Entregue',
  'Indicador (não é campo): os jobs do fee concluídos ou publicados cuja data de entrega caiu no mês.',
  'Mostra ao cliente o que de fato saiu no período, para comparar com o contratado e ver o cumprimento.',
  'Contratado 12 e entregue 4 no mês dão 33% de cumprimento.',
  'Esperar o entregue igual ao criado: criado é job aberto; entregue é job já concluído/publicado no mês.',
  2),
 ('pm.portal.relatorio_mensal_cumprimento', 'Portal · Relatório mensal', 'Cumprimento do mês',
  'Indicador (não é campo): entregue dividido pelo contratado, em %, por fee e no total do mês.',
  'Resume num olhar se o retainer foi cumprido no mês: abaixo de 100% ainda falta entregar; 100% cumpriu o escopo.',
  'Entregue 4 sobre contratado 12 mostra 33%.',
  'Ler acima de 100% como erro: pode acontecer quando se entregou mais do que o contratado no mês.',
  3)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
