-- P&M · Rentabilidade real (Z2 item 3 · fatia B — CAMADA DE DADOS) — custo do job POR FONTE.
-- Decisão do Eng. Chefe (29/11, msg 0ad7fc28 / tarefa 87e98acf): a leitura do custo do job passa a
-- compor o custo por fonte: (1) horas medidas × custo/hora real da folha (já materializado em
-- agency_timesheet.custo_total, mesma régua `medir` de fn_pm_job_custos); (2) terceiros de EVENTO
-- (agency_evento_pagar → erp_pagar); (3) demais terceiros VINCULADOS ao job (agency_job_custo_vinculo,
-- entregue em #6590); (4) MÍDIA: ainda NÃO disponível — a Z3 (pm.pi_autorizado) não existe, então vem
-- `midia: { disponivel:false, motivo:'aguardando PI autorizado (Z3)' }` — não estima, não zera em silêncio
-- (RD-38). Além dos jobs, devolve `nao_vinculado_mes`: títulos de fornecedor do mês corrente ainda SEM
-- vínculo a nenhum job (nem evento), para a agência ver o que falta ligar.
--
-- A margem do job = receita por entrega (#6575) − custo_total; a RECEITA e a composição na tela vêm na
-- PR de TELA (separada, regra CEO 29/11: tela numa PR, banco em outra). Aqui entregamos só a função de
-- leitura. NÃO altera fn_pm_job_custos (shape TABLE consumido por margem-job/page.tsx e lib/pm/margem.ts):
-- função NOVA, para não quebrar callers.
--
-- ADITIVA: função NOVA, SECURITY DEFINER, STABLE, só leitura; mesma régua de acesso de fn_pm_job_custos
-- (membro da empresa ou admin — margem já é exibida na tela Margem por Job com essa régua). REVOKE anon/
-- PUBLIC, GRANT EXECUTE authenticated. RD-52: arquivo + PR, acima da main (última 20261201160045),
-- faixa code-desenvolvedor-3 (segundos :45). SENSÍVEL (núcleo financeiro) → etiqueta revisao-eng-chefe.
-- Code: code-desenvolvedor-3

-- ci-sem-guarda: fn_pm_job_margem — só leitura, SECURITY DEFINER; guarda explícita por empresa no corpo
-- (p_company_id ∈ get_user_company_ids OR is_admin, igual a fn_pm_job_custos); REVOKE anon/PUBLIC e EXECUTE
-- só authenticated. Não recebe id de outro agregado (varre só a própria empresa).
CREATE OR REPLACE FUNCTION public.fn_pm_job_margem(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_jobs     jsonb := '[]'::jsonb;
  v_nv_n     integer := 0;
  v_nv_valor numeric := 0;
  v_mes_ini  date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo'))::date;
  v_mes_fim  date := (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')) + interval '1 month' - interval '1 day')::date;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_job_custos: membro da empresa ou admin (fail-closed)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- (1) custo das HORAS medidas por job (régua `medir`: cliente > agência > padrão true), consistente
  --     com fn_pm_job_custos. LGPD: usa o AGREGADO por job de custo_total; não expõe custo/hora por pessoa.
  WITH medido AS (
    SELECT t.job_id, t.horas, t.custo_hora, t.custo_total,
           COALESCE(cli.medir, ag.medir, true) AS medir
      FROM public.agency_timesheet t
      LEFT JOIN public.agency_etapa_medicao_config ag
        ON ag.company_id = t.company_id AND ag.cliente_id IS NULL AND ag.etapa_tipo = t.etapa_tipo
      LEFT JOIN public.agency_etapa_medicao_config cli
        ON cli.company_id = t.company_id AND cli.cliente_id = t.cliente_id AND cli.etapa_tipo = t.etapa_tipo
     WHERE t.company_id = p_company_id AND t.excluido_em IS NULL
  ),
  horas AS (
    SELECT m.job_id,
           sum(m.horas)                             AS horas,
           sum(m.custo_total)                       AS custo_horas,
           bool_or(COALESCE(m.custo_hora, 0) > 0)   AS tem_custo_hora
      FROM medido m
     WHERE m.medir
     GROUP BY m.job_id
  ),
  -- (2) terceiros de EVENTO: títulos a pagar ligados a eventos do job
  evt AS (
    SELECT e.job_id, sum(COALESCE(p.valor, p.valor_pago, 0)) AS terceiros_evento
      FROM public.agency_eventos e
      JOIN public.agency_evento_pagar ep ON ep.evento_id = e.id AND ep.company_id = e.company_id
      JOIN public.erp_pagar p            ON p.id = ep.lancamento_id AND p.deleted_at IS NULL
     WHERE e.company_id = p_company_id AND e.excluido_em IS NULL AND e.job_id IS NOT NULL
     GROUP BY e.job_id
  ),
  -- (3) demais terceiros VINCULADOS ao job (#6590)
  vinc AS (
    SELECT v.job_id, sum(v.valor_rateado) AS terceiros_vinculados
      FROM public.agency_job_custo_vinculo v
     WHERE v.company_id = p_company_id
     GROUP BY v.job_id
  ),
  jobs AS (
    SELECT j.id AS job_id,
           COALESCE(h.horas, 0)                AS horas,
           COALESCE(h.custo_horas, 0)          AS custo_horas,
           COALESCE(h.tem_custo_hora, false)   AS tem_custo_hora,
           COALESCE(e.terceiros_evento, 0)     AS terceiros_evento,
           COALESCE(vc.terceiros_vinculados, 0) AS terceiros_vinculados
      FROM public.agency_jobs j
      LEFT JOIN horas h  ON h.job_id  = j.id
      LEFT JOIN evt   e  ON e.job_id  = j.id
      LEFT JOIN vinc  vc ON vc.job_id = j.id
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND (h.job_id IS NOT NULL OR e.job_id IS NOT NULL OR vc.job_id IS NOT NULL)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'job_id',               job_id,
           'horas',                round(horas, 2),
           'custo_horas',          round(custo_horas, 2),
           'tem_custo_hora',       tem_custo_hora,
           'terceiros_evento',     round(terceiros_evento, 2),
           'terceiros_vinculados', round(terceiros_vinculados, 2),
           -- mídia fora (Z3): custo_total NÃO inclui mídia; a tela mostra o selo "aguardando PI autorizado"
           'custo_total',          round(custo_horas + terceiros_evento + terceiros_vinculados, 2)
         ) ORDER BY (custo_horas + terceiros_evento + terceiros_vinculados) DESC, job_id), '[]'::jsonb)
    INTO v_jobs
    FROM jobs;

  -- "custo de terceiros NÃO vinculado no mês": títulos a pagar do mês corrente sem elo a job (nem evento)
  SELECT count(*), COALESCE(sum(COALESCE(p.valor, p.valor_pago, 0)), 0)
    INTO v_nv_n, v_nv_valor
    FROM public.erp_pagar p
   WHERE p.company_id = p_company_id
     AND p.deleted_at IS NULL
     AND COALESCE(p.data_competencia, p.data_vencimento, p.data_emissao) BETWEEN v_mes_ini AND v_mes_fim
     AND NOT EXISTS (SELECT 1 FROM public.agency_job_custo_vinculo v WHERE v.pagar_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.agency_evento_pagar ep WHERE ep.lancamento_id = p.id);

  RETURN jsonb_build_object(
    'ok',                true,
    'company_id',        p_company_id,
    -- Z3 ainda não existe: dado indisponível, explícito (RD-38) — não estima, não zera em silêncio
    'midia',             jsonb_build_object('disponivel', false, 'motivo', 'aguardando PI autorizado (Z3)'),
    'nao_vinculado_mes', jsonb_build_object('n', v_nv_n, 'valor', round(v_nv_valor, 2),
                                            'periodo', jsonb_build_object('ini', v_mes_ini, 'fim', v_mes_fim)),
    'jobs',              v_jobs
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_job_margem(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_margem(uuid) TO authenticated;
