-- P&M · Z2 · PRIORIDADE 04 (req 94c1ffa1) — Rentabilidade por CLIENTE (margem real por período)
-- Code: code-desenvolvedor-3
--
-- Margem por cliente = receita − (custo direto medido das etapas + indiretas da GE rateadas).
--   receita       = erp_receber por competência no período (mesma base que o fn_pm_indiretas_rateio usa
--                   para ratear, então a parte rateada é proporcional à MESMA receita);
--   custo_direto  = agency_timesheet.custo_total (horas medidas × custo/hora real da folha), com a MESMA
--                   régua do fn_pm_job_custos (medir por config cliente>agência>padrão; exclui soft-deletado
--                   e confiança 'baixa');
--   indiretas     = fn_pm_indiretas_rateio (função canônica; rateio do indireto da GE por cliente).
--
-- RECONCILIAÇÃO DE CHAVE (provado RD-38): timesheet referencia agency_clientes.id, enquanto
-- erp_receber/indiretas referenciam erp_clientes.id. Sem reconciliar, o MESMO cliente aparecia 2× (a receita
-- de um lado, o custo do outro). A chave canônica é COALESCE(agency_clientes.erp_cliente_id, timesheet.cliente_id).
--
-- "Por serviço" é a fatia seguinte (depende da receita por entrega #6575, ainda não em produção) — não entra aqui.
--
-- Núcleo P&M/financeiro, SECURITY DEFINER. Guarda: fn_pm_pode_ver_margem (company-scoped + papel que vê margem;
-- fail-closed), a MESMA régua do fn_pm_indiretas_rateio. Aditiva/idempotente: CREATE OR REPLACE de função NOVA,
-- sem tocar tabela/linha existente. REVOKE anon/PUBLIC, EXECUTE só authenticated.
-- RD-52: arquivo + PR, versão acima da última da main e dentro de agora+2 dias.

CREATE OR REPLACE FUNCTION public.fn_pm_rentabilidade_cliente(
  p_company_id uuid,
  p_ini        date,
  p_fim        date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_demo boolean := false;
  v_ind  jsonb;
  v_rows jsonb;
BEGIN
  -- Guarda: margem é sensível (custo/folha). Mesma régua de visibilidade do fn_pm_indiretas_rateio. Fail-closed.
  IF NOT public.fn_pm_pode_ver_margem(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  IF p_company_id IS NULL OR p_ini IS NULL OR p_fim IS NULL OR p_fim < p_ini THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido');
  END IF;

  -- empresa de demonstração? (só então limpamos a marca técnica [BOT]/[DEMO] do nome exibido)
  SELECT COALESCE(bool_or(c.is_demo), false) INTO v_demo
    FROM public.companies c
   WHERE c.id = p_company_id;

  -- indiretas rateadas por cliente (chave = erp_receber.cliente_id = id do erp)
  v_ind := public.fn_pm_indiretas_rateio(p_company_id, p_ini, p_fim);

  WITH receita AS (
    SELECT r.cliente_id AS k,
           COALESCE(MAX(NULLIF(r.cliente_nome, '')), '(sem nome)') AS nome,
           SUM(COALESCE(r.valor, r.valor_pago, 0))::numeric        AS receita
      FROM public.erp_receber r
     WHERE r.company_id = p_company_id
       AND r.deleted_at IS NULL
       AND r.cliente_id IS NOT NULL
       AND r.data_competencia BETWEEN p_ini AND p_fim
     GROUP BY r.cliente_id
  ),
  custo AS (  -- custo direto medido: MESMA régua do fn_pm_job_custos (medir, excluido_em, confianca)
    SELECT m.k,
           COALESCE(MAX(m.nome), '(sem nome)') AS nome,
           SUM(m.custo_total)::numeric         AS custo_direto
    FROM (
      SELECT COALESCE(ac.erp_cliente_id, t.cliente_id) AS k,   -- reconciliação agency -> erp
             COALESCE(ac.nome_fantasia, ac.nome)        AS nome,
             t.custo_total,
             -- resolução por linha: regra do cliente > regra da agência (cliente_id IS NULL) > padrão (true)
             COALESCE(cli.medir, ag.medir, true)        AS medir
        FROM public.agency_timesheet t
        LEFT JOIN public.agency_clientes ac
          ON ac.id = t.cliente_id AND ac.company_id = t.company_id
        LEFT JOIN public.agency_etapa_medicao_config ag
          ON ag.company_id = t.company_id AND ag.cliente_id IS NULL AND ag.etapa_tipo = t.etapa_tipo
        LEFT JOIN public.agency_etapa_medicao_config cli
          ON cli.company_id = t.company_id AND cli.cliente_id = t.cliente_id AND cli.etapa_tipo = t.etapa_tipo
       WHERE t.company_id = p_company_id
         AND t.excluido_em IS NULL
         AND t.confianca <> 'baixa'
         AND t.cliente_id IS NOT NULL
         AND t.data BETWEEN p_ini AND p_fim
    ) m
    WHERE m.medir
    GROUP BY m.k
  ),
  ind AS (
    SELECT (e->>'cliente_id')::uuid AS k,
           COALESCE((e->>'indiretas_rateadas')::numeric, 0) AS indiretas
      FROM jsonb_array_elements(COALESCE(v_ind->'clientes', '[]'::jsonb)) e
     WHERE (e->>'cliente_id') IS NOT NULL
  ),
  universo AS (
    SELECT k FROM receita
    UNION
    SELECT k FROM custo
    UNION
    SELECT k FROM ind
  ),
  final AS (
    SELECT u.k,
           COALESCE(rc.nome, cu.nome, '(sem nome)') AS cliente_nome,
           COALESCE(rc.receita, 0)       AS receita,
           COALESCE(cu.custo_direto, 0)  AS custo_direto,
           COALESCE(ix.indiretas, 0)     AS indiretas
      FROM universo u
      LEFT JOIN receita rc ON rc.k = u.k
      LEFT JOIN custo   cu ON cu.k = u.k
      LEFT JOIN ind     ix ON ix.k = u.k
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'cliente_id',   k,
           -- SÓ na DEMO: remove um prefixo entre colchetes do nome exibido. Produção: íntegro.
           'cliente_nome', CASE WHEN v_demo
                                THEN regexp_replace(cliente_nome, '^\s*\[[^\]]+\]\s*', '')
                                ELSE cliente_nome END,
           'receita',      round(receita, 2),
           'custo_direto', round(custo_direto, 2),
           'indiretas',    round(indiretas, 2),
           'margem',       round(receita - custo_direto - indiretas, 2),
           'margem_pct',   CASE WHEN receita > 0
                                THEN round((receita - custo_direto - indiretas) / receita * 100, 2)
                                ELSE NULL END
         ) ORDER BY (receita - custo_direto - indiretas) DESC), '[]'::jsonb)
    INTO v_rows
    FROM final;

  RETURN jsonb_build_object(
    'ok',              true,
    'company_id',      p_company_id,
    'periodo',         jsonb_build_object('ini', p_ini, 'fim', p_fim),
    'total_indiretas', COALESCE(v_ind->'total_indiretas', to_jsonb(0)),
    'clientes',        v_rows
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_rentabilidade_cliente(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_rentabilidade_cliente(uuid, date, date) TO authenticated;

COMMENT ON FUNCTION public.fn_pm_rentabilidade_cliente(uuid, date, date) IS
  'P&M Z2 (req 94c1ffa1): rentabilidade por cliente no período = receita(erp_receber) − custo direto medido(agency_timesheet, régua fn_pm_job_custos) − indiretas(fn_pm_indiretas_rateio). Chave canônica reconcilia agency_clientes.erp_cliente_id com erp_clientes.id. Guarda fn_pm_pode_ver_margem.';
