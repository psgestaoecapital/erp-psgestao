-- P&M · tela 113 (retainer) — QUEIMA do fee: quanto do escopo contratado já foi usado no mês.
-- Requisito d4eab5b8/Z1 (esteira do fee "Jobs gerados × contratados"): hoje o contratado × realizado só
-- aparece POR SERVIÇO ao expandir cada fee. Esta RPC agrega POR FEE (uma só chamada, nunca por linha —
-- padrão BI 28/11) para a tela Fees mostrar a queima do mês num olhar, sem expandir.
--
-- Aditiva (RD-55): função NOVA, nenhum consumidor alterado → zero regressão. O WIRING da tela vem na PR de tela.
-- Reusa EXATAMENTE a mesma régua do detalhe (fn_agency_contrato_realizado): janela por periodicidade
-- (fn_agency_item_janela), "criados" = jobs do fee no período (de-para por servico_id, senão por tipo),
-- excluídos/cancelados fora. Só itens COM limite entram na queima; item sem quantidade = sem teto (não entra).
--
-- SECURITY DEFINER com guarda multitenant fail-closed (mesma de fn_pm_fee_sinal), search_path fixo, REVOKE anon.
-- RD-38 (prova no dado, DEMO P&M b0700000-…-0002):
--   • mês corrente (dez/26): fee 09e20559 → contratado 7, criados 0, queima 0%; fee 80e9acbc → 12, 0, 0%.
--   • nov/26 (janela com jobs): fee 80e9acbc → contratado 12, criados 2, queima 17% (2/12) — a conta bate item a item
--     (Carrossel feed 8 + Reels 4 = 12 contratados; 2 jobs criados na janela).

CREATE OR REPLACE FUNCTION public.fn_pm_fee_queima(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ref  date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_fees jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_fee_sinal: membro da empresa ou admin (fail-closed)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH itens AS (
    SELECT
      ci.contrato_id,
      ci.quantidade_contratada,
      (ci.quantidade_contratada IS NULL) AS sem_limite,
      cnt.criados
    FROM agency_contratos ct
    JOIN agency_contrato_itens ci
      ON ci.contrato_id = ct.id AND ci.deleted_at IS NULL
    CROSS JOIN LATERAL fn_agency_item_janela(ci.periodicidade, v_ref) jn
    CROSS JOIN LATERAL (
      SELECT count(*) AS criados
      FROM agency_jobs j
      WHERE j.contrato_id = ci.contrato_id
        AND j.excluido_em IS NULL
        AND j.status NOT IN ('cancelado','cancelada')
        AND (
          (ci.servico_id IS NOT NULL AND j.servico_id = ci.servico_id)
          OR (ci.servico_id IS NULL AND lower(btrim(j.tipo)) = lower(btrim(ci.tipo_servico)))
        )
        AND (jn.ini IS NULL OR (j.created_at::date >= jn.ini AND j.created_at::date < jn.fim))
    ) cnt
    WHERE ct.company_id = p_company_id
      AND ct.tipo = 'recorrente'
      AND ct.status = 'ativo'
  ),
  por_fee AS (
    SELECT
      contrato_id,
      count(*) FILTER (WHERE NOT sem_limite)                                 AS n_itens_limite,
      count(*) FILTER (WHERE sem_limite)                                     AS n_sem_limite,
      COALESCE(sum(quantidade_contratada) FILTER (WHERE NOT sem_limite), 0)  AS contratado,
      COALESCE(sum(criados) FILTER (WHERE NOT sem_limite), 0)                AS criados,
      count(*) FILTER (WHERE NOT sem_limite AND criados > quantidade_contratada) AS n_estouro
    FROM itens
    GROUP BY contrato_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'fee_id',          contrato_id,
    'contratado',      contratado,
    'criados',         criados,
    'n_itens_limite',  n_itens_limite,
    'n_sem_limite',    n_sem_limite,
    'n_estouro',       n_estouro,
    -- queima em % (criados / contratado); pode passar de 100 no estouro. null = fee sem item com limite.
    'pct',             CASE WHEN contratado > 0
                            THEN round((criados::numeric / contratado) * 100, 0)
                            ELSE NULL END,
    'situacao',        CASE
                         WHEN n_itens_limite = 0        THEN 'sem_limite'
                         WHEN n_estouro > 0             THEN 'estouro'
                         WHEN criados >= contratado     THEN 'completo'
                         ELSE 'em_curso' END
  ) ORDER BY contrato_id), '[]'::jsonb) INTO v_fees
  FROM por_fee;

  RETURN jsonb_build_object('ok', true, 'periodo_ref', v_ref, 'fees', v_fees);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_fee_queima(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_fee_queima(uuid) TO authenticated;

COMMENT ON FUNCTION public.fn_pm_fee_queima(uuid) IS
  'P&M tela 113 (retainer): queima do escopo por fee no mês corrente — contratado × criados, % e sinal (em_curso/completo/estouro/sem_limite). Uma chamada por empresa (padrão BI). Fonte da queima na tela Fees.';

-- RD-95: "?" do selo de queima na tela Fees (/dashboard/pm/contratos). Texto no banco; a UI vem na PR de tela.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/contratos', 'pm', 'publicado'
FROM (VALUES
 ('pm.contratos.fee_queima', 'Contratos · Indicadores', 'Queima do mês',
  'Indicador (não é campo): quanto do escopo contratado do fee já foi usado no mês — soma dos jobs criados dividida pela soma do contratado dos itens com limite.',
  'Mostra num olhar se o retainer está sendo cumprido: abaixo de 100% ainda há escopo a produzir; 100% está no limite; acima passou do contrato (avisa, não bloqueia).',
  'Contratado 12 e criados 2 no mês mostram 17% de queima.',
  'Confundir com o fee faturado: a queima mede a produção (jobs criados) contra o escopo, não o valor pago.',
  22)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
