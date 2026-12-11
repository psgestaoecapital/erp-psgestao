-- P&M · tela 114 (Rentabilidade) · Z2 (CEO 28/11 · FOCO P&M · rentabilidade REAL) — MARGEM POR ENTREGA.
-- Fecha a conta da rentabilidade no grão da ENTREGA (item/entrega do contrato recorrente): margem = receita − custo.
--   • Receita por entrega: reusa fn_pm_receita_por_entrega (20261205045945) — ÚNICA fonte da régua de rateio do fee
--     (peso por valor_contratado / quantidade / igual) e da contagem de entregas por janela da periodicidade.
--   • Custo do job COMPLETO: fn_pm_job_margem (horas medidas × custo/hora real + terceiros vinculados/evento + mídia)
--     somado por CONTRATO (agency_jobs.contrato_id) e alocado aos itens pela MESMA régua da receita (participacao_pct).
--   Assim sum(custo_item) de um contrato reconcilia com o custo total dos jobs daquele contrato (fora de rounding).
--
-- Jobs sem contrato (avulsos) NÃO entram na margem do fee: vão num bloco próprio "custo_avulso" (visível, nunca
-- escondido). O custo de terceiros ainda sem job (nao_vinculado_mes de fn_pm_job_margem) é repassado em
-- "custo_nao_vinculado" — fora da margem até alguém vincular ao job (mesma régua da tela margem-job).
--
-- CEO item 6 ("'dados insuficientes' quando faltar hora medida"): se um contrato tem entrega mas algum job dele
-- está SEM custo/hora medido, a linha vem com dados_insuficientes=true (a margem exibida está subestimando o custo).
--
-- HONESTIDADE DE PERÍODO (RD-38 / RD-107 "nunca induzir a erro"): fn_pm_job_margem mede o MÊS CORRENTE (relógio
-- automático, horas vivas). Se p_periodo_ref não for o mês corrente, o custo continua sendo o do mês corrente e a
-- resposta marca alerta_periodo='custo_do_mes_corrente' — a margem de meses passados não é afirmada como fechada.
--
-- RD-38 (prova no dado, DEMO P&M b0700000-0000-4000-a000-000000000002, mês corrente):
--   12 linhas · receita_total R$ 17.498,50 · custo_alocado R$ 15.312,95 · margem_total R$ 2.185,55
--   custo_avulso (jobs sem contrato) R$ 7.170,60 · ex.: "Academia Pulso" receita 1.800,00 − custo 4.445,00 = −2.645,00
--   (sinal real de margem negativa — exatamente o que a Z2 precisa evidenciar).
--
-- Somente leitura. SECURITY DEFINER, mesma guarda sensível da Rentabilidade (fn_pm_pode_ver_margem, fail-closed):
--   custo deriva de folha/salário (LGPD) → REVOKE anon/PUBLIC, GRANT só authenticated/service_role. VOLATILE porque
--   reusa fn_pm_receita_por_entrega (VOLATILE). ADITIVA e IDEMPOTENTE: cria função nova; NÃO altera dado de cliente,
--   financeiro, permissão nem fn_demo_reset. Code: code-desenvolvedor-3.

CREATE OR REPLACE FUNCTION public.fn_pm_margem_por_entrega(
  p_company_id uuid,
  p_periodo_ref date DEFAULT date_trunc('month', CURRENT_DATE)::date
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_mes_ini   date := date_trunc('month', p_periodo_ref)::date;
  v_mes_corr  date := date_trunc('month', CURRENT_DATE)::date;
  v_rec       jsonb;
  v_jm        jsonb;
  v_linhas    jsonb;
  v_receita   numeric := 0;
  v_custo     numeric := 0;
  v_entregas  integer := 0;
  v_avulso    numeric := 0;
  v_naovinc   jsonb;
BEGIN
  -- Margem/custo é sensível (folha). Fail-closed, igual à Rentabilidade.
  IF NOT public.fn_pm_pode_ver_margem(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatoria');
  END IF;

  -- Fontes (uma chamada cada — nunca por linha).
  v_rec := public.fn_pm_receita_por_entrega(p_company_id, p_periodo_ref);
  IF COALESCE((v_rec->>'ok')::boolean, false) IS NOT TRUE THEN
    RETURN v_rec;  -- propaga sem_acesso / erro da receita
  END IF;
  v_jm := public.fn_pm_job_margem(p_company_id);

  WITH rec AS (
    SELECT * FROM jsonb_to_recordset(v_rec->'linhas') AS x(
      contrato_id uuid, cliente_nome text, servico text, tipo_servico text,
      quantidade_contratada numeric, valor_unitario numeric, unidade text, base_rateio text,
      participacao_pct numeric, receita_item numeric, entregas int,
      receita_por_entrega numeric, situacao text)
  ),
  -- Custo COMPLETO do job por contrato (jobs com contrato_id). bool_and dos tem_custo_hora → dados_insuficientes.
  cc AS (
    SELECT aj.contrato_id,
           round(sum((jb->>'custo_total')::numeric), 2) AS custo_contrato,
           bool_and(COALESCE((jb->>'tem_custo_hora')::boolean, false)) AS todos_tem_custo
    FROM jsonb_array_elements(v_jm->'jobs') jb
    JOIN public.agency_jobs aj ON aj.id = (jb->>'job_id')::uuid
    WHERE aj.contrato_id IS NOT NULL
    GROUP BY aj.contrato_id
  ),
  lin AS (
    SELECT rec.*,
      COALESCE(cc.custo_contrato, 0) AS custo_contrato,
      cc.todos_tem_custo,
      round(COALESCE(cc.custo_contrato, 0) * rec.participacao_pct / 100.0, 2) AS custo_item
    FROM rec LEFT JOIN cc ON cc.contrato_id = rec.contrato_id
  ),
  final AS (
    SELECT
      l.contrato_id, l.cliente_nome, l.servico, l.tipo_servico, l.quantidade_contratada,
      l.valor_unitario, l.unidade, l.base_rateio, l.participacao_pct,
      l.receita_item, l.entregas, l.receita_por_entrega, l.situacao,
      l.custo_item,
      CASE WHEN l.entregas > 0 THEN round(l.custo_item / l.entregas, 2) END AS custo_por_entrega,
      round(l.receita_item - l.custo_item, 2) AS margem_item,
      CASE WHEN l.receita_item > 0
           THEN round(100.0 * (l.receita_item - l.custo_item) / l.receita_item, 1) END AS margem_pct,
      CASE WHEN l.entregas > 0
           THEN round((l.receita_por_entrega) - (l.custo_item / l.entregas), 2) END AS margem_por_entrega,
      -- há entrega no mês mas algum job do contrato está sem custo/hora medido → margem subestima o custo
      (l.entregas > 0 AND NOT COALESCE(l.todos_tem_custo, false)) AS dados_insuficientes
    FROM lin l
  )
  SELECT
    jsonb_agg(jsonb_build_object(
      'contrato_id',            contrato_id,
      'cliente_nome',           cliente_nome,
      'servico',                servico,
      'tipo_servico',           tipo_servico,
      'quantidade_contratada',  quantidade_contratada,
      'valor_unitario',         valor_unitario,
      'unidade',                unidade,
      'base_rateio',            base_rateio,
      'participacao_pct',       COALESCE(participacao_pct, 0),
      'receita_item',           COALESCE(receita_item, 0),
      'custo_item',             COALESCE(custo_item, 0),
      'margem_item',            COALESCE(margem_item, 0),
      'margem_pct',             margem_pct,
      'entregas',               COALESCE(entregas, 0),
      'receita_por_entrega',    receita_por_entrega,
      'custo_por_entrega',      custo_por_entrega,
      'margem_por_entrega',     margem_por_entrega,
      'dados_insuficientes',    dados_insuficientes,
      'situacao',               situacao
    ) ORDER BY margem_item ASC NULLS LAST),   -- pior margem primeiro: o sinal que o CEO quer ver no topo
    COALESCE(sum(receita_item), 0),
    COALESCE(sum(custo_item), 0),
    COALESCE(sum(entregas), 0)
  INTO v_linhas, v_receita, v_custo, v_entregas
  FROM final;

  -- Custo de jobs SEM contrato (avulsos) — fora da margem do fee, mostrado à parte (nunca escondido).
  SELECT COALESCE(round(sum((jb->>'custo_total')::numeric), 2), 0)
    INTO v_avulso
  FROM jsonb_array_elements(v_jm->'jobs') jb
  JOIN public.agency_jobs aj ON aj.id = (jb->>'job_id')::uuid
  WHERE aj.contrato_id IS NULL;

  -- Custo de terceiros ainda sem job (repassado da própria fn_pm_job_margem, mesma régua da tela margem-job).
  v_naovinc := COALESCE(v_jm->'nao_vinculado_mes', 'null'::jsonb);

  RETURN jsonb_build_object(
    'ok',             true,
    'company_id',     p_company_id,
    'periodo_ref',    v_mes_ini,
    'receita_total',  round(v_receita, 2),
    'custo_total',    round(v_custo, 2),
    'margem_total',   round(v_receita - v_custo, 2),
    'margem_pct',     CASE WHEN v_receita > 0 THEN round(100.0 * (v_receita - v_custo) / v_receita, 1) END,
    'n_entregas',     v_entregas,
    'custo_avulso',   v_avulso,
    'custo_nao_vinculado', v_naovinc,
    'alerta_periodo', CASE WHEN v_mes_ini <> v_mes_corr THEN 'custo_do_mes_corrente' END,
    'linhas',         COALESCE(v_linhas, '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_margem_por_entrega(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_margem_por_entrega(uuid, date) TO authenticated, service_role;
