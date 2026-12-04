-- P&M · Mídia (Z3 · fatia b) — AUTORIZAR o PI gera título PREVISTO a pagar na GE + mídia entra na margem.
-- Code: code-desenvolvedor-3
-- PRIORIDADE 08/10 (Eng. Chefe, CEO 29/11). Depende da fatia a (#6720, agency_pi em prod).
--
-- O QUE FAZ (tudo ADITIVO; nada existente é removido ou reescrito em dado de cliente):
--   1) agency_pi ganha colunas de autorização (situacao, autorizado_em/por, cancelado_em/por, pagar_id).
--      Tabela é NOVA (fatia a): DEFAULT neutro 'rascunho' = exatamente o estado atual de todo PI já existente.
--   2) fn_pm_pi_autorizar(p_pi_id): cria UM título PREVISTO a pagar ao veículo.
--      "Previsto" = status 'aberto' (não há status 'previsto' em erp_pagar; é a mesma provisão que
--      fn_contrato_gerar_pagar usa), valor_pago 0, ref_externa_sistema='pm_pi', ref_externa_id=pi_id.
--      IDEMPOTENTE pelo par (ref_externa_sistema,ref_externa_id): autorizar de novo não duplica.
--   3) fn_pm_pi_cancelar(p_pi_id): marca o PI cancelado e cancela o título SÓ se ainda estiver em aberto
--      e sem pagamento (status='aberto' AND valor_pago=0). Título tocado/pago não é mexido.
--   4) fn_pm_job_margem passa a somar MÍDIA (títulos de PI autorizado por job) — o selo "aguardando PI
--      autorizado (Z3)" vira valor real; e o título de PI com job sai do "custo não vinculado do mês"
--      (evita contagem dupla).
--   5) fn_pm_pi_listar devolve também situacao/autorizado_em/pagar_id/pagar_status (para a tela da fatia b).
--
-- ## Base legal
--   Nenhuma. É provisão financeira interna (título a pagar PREVISTO), sem efeito fiscal, sem NFS-e e sem
--   emissão a terceiro. A camada fiscal/CENP (exportação de meios, comprovante de veiculação) é fatia futura.
--
-- Guarda de empresa: usuário logado só na própria empresa (get_user_company_ids/is_admin); conexão interna
--   (sem JWT) e service_role passam, igual a fn_contrato_gerar_pagar. SECURITY DEFINER, search_path fixo,
--   REVOKE anon/public. Rastro em audit_log_global. RD-52: arquivo + PR, acima da main (20261202050145),
--   faixa code-desenvolvedor-3 (segundos :45), dentro de agora + 2 dias.

-- (1) colunas de autorização em agency_pi (ADITIVAS, default neutro)
ALTER TABLE public.agency_pi
  ADD COLUMN IF NOT EXISTS situacao      text NOT NULL DEFAULT 'rascunho',
  ADD COLUMN IF NOT EXISTS autorizado_em timestamptz,
  ADD COLUMN IF NOT EXISTS autorizado_por uuid,
  ADD COLUMN IF NOT EXISTS cancelado_em  timestamptz,
  ADD COLUMN IF NOT EXISTS cancelado_por uuid,
  ADD COLUMN IF NOT EXISTS pagar_id      uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'agency_pi_situacao_chk' AND conrelid = 'public.agency_pi'::regclass
  ) THEN
    ALTER TABLE public.agency_pi
      ADD CONSTRAINT agency_pi_situacao_chk CHECK (situacao IN ('rascunho','autorizado','cancelado'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS agency_pi_pagar_idx ON public.agency_pi (pagar_id) WHERE pagar_id IS NOT NULL;

-- (2) AUTORIZAR: PI -> título PREVISTO a pagar na GE (idempotente)
CREATE OR REPLACE FUNCTION public.fn_pm_pi_autorizar(p_pi_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_interno  boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
  v_pi       agency_pi%ROWTYPE;
  v_pagar_id uuid;
  v_venc     date;
  v_desc     text;
  v_ref      text;
BEGIN
  SELECT * INTO v_pi FROM agency_pi WHERE id = p_pi_id AND excluido_em IS NULL;
  IF v_pi.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  IF NOT (v_interno OR auth.role() = 'service_role'
          OR v_pi.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_pi.situacao = 'cancelado' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'pi_cancelado'); END IF;
  IF COALESCE(v_pi.valor_liquido, 0) <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_valor_liquido'); END IF;

  -- idempotência: já há título pm_pi VIVO (não cancelado) para este PI?
  -- status='cancelado' é ignorado: se o título foi cancelado direto na GE, reautorizar o PI recria a provisão
  -- (coerente com fn_pm_job_margem, que só soma títulos status <> 'cancelado').
  SELECT id INTO v_pagar_id FROM erp_pagar
   WHERE ref_externa_sistema = 'pm_pi' AND ref_externa_id = p_pi_id::text AND deleted_at IS NULL
     AND status <> 'cancelado'
   LIMIT 1;
  IF v_pagar_id IS NOT NULL THEN
    UPDATE agency_pi SET situacao = 'autorizado',
           autorizado_em = COALESCE(autorizado_em, now()), autorizado_por = COALESCE(autorizado_por, v_uid),
           pagar_id = v_pagar_id
     WHERE id = p_pi_id;
    RETURN jsonb_build_object('ok', true, 'pagar_id', v_pagar_id, 'criou', false, 'idempotente', true);
  END IF;

  v_venc := COALESCE(v_pi.periodo_fim, v_pi.periodo_inicio, CURRENT_DATE);
  v_desc := format('Mídia · PI %s · %s', COALESCE(v_pi.numero, left(p_pi_id::text, 8)), v_pi.veiculo);
  v_ref  := p_pi_id::text;

  INSERT INTO erp_pagar (
    company_id, fornecedor_nome, descricao, categoria, valor, valor_pago,
    data_emissao, data_competencia, data_vencimento, status,
    observacoes, ref_externa_id, ref_externa_sistema
  ) VALUES (
    v_pi.company_id, v_pi.veiculo, v_desc, 'Mídia', v_pi.valor_liquido, 0,
    CURRENT_DATE, COALESCE(v_pi.periodo_inicio, CURRENT_DATE), v_venc, 'aberto',
    format('Provisão de mídia gerada da autorização do PI %s (veículo %s).',
           COALESCE(v_pi.numero, p_pi_id::text), v_pi.veiculo),
    v_ref, 'pm_pi'
  )
  RETURNING id INTO v_pagar_id;

  UPDATE agency_pi SET situacao = 'autorizado', autorizado_em = now(), autorizado_por = v_uid,
         cancelado_em = NULL, cancelado_por = NULL, pagar_id = v_pagar_id
   WHERE id = p_pi_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_pi.company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_pi', p_pi_id::text, 'pi_autorizar', NULL,
            jsonb_build_object('pagar_id', v_pagar_id, 'valor', v_pi.valor_liquido, 'veiculo', v_pi.veiculo));
  END IF;
  RETURN jsonb_build_object('ok', true, 'pagar_id', v_pagar_id, 'criou', true,
                            'valor', v_pi.valor_liquido, 'data_vencimento', v_venc);
END $function$;

-- (3) CANCELAR: marca o PI cancelado; cancela o título só se ainda em aberto e sem pagamento
CREATE OR REPLACE FUNCTION public.fn_pm_pi_cancelar(p_pi_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid         uuid := auth.uid();
  v_interno     boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
  v_pi          agency_pi%ROWTYPE;
  v_status      text;
  v_pago        numeric;
  v_cancelou_tit boolean := false;
BEGIN
  SELECT * INTO v_pi FROM agency_pi WHERE id = p_pi_id AND excluido_em IS NULL;
  IF v_pi.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  IF NOT (v_interno OR auth.role() = 'service_role'
          OR v_pi.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  IF v_pi.pagar_id IS NOT NULL THEN
    SELECT status, COALESCE(valor_pago, 0) INTO v_status, v_pago
      FROM erp_pagar WHERE id = v_pi.pagar_id AND deleted_at IS NULL;
    IF v_status = 'aberto' AND v_pago = 0 THEN
      UPDATE erp_pagar SET status = 'cancelado' WHERE id = v_pi.pagar_id;
      v_cancelou_tit := true;
    END IF;
  END IF;

  UPDATE agency_pi SET situacao = 'cancelado', cancelado_em = now(), cancelado_por = v_uid
   WHERE id = p_pi_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_pi.company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_pi', p_pi_id::text, 'pi_cancelar',
            jsonb_build_object('pagar_id', v_pi.pagar_id),
            jsonb_build_object('titulo_cancelado', v_cancelou_tit));
  END IF;
  RETURN jsonb_build_object('ok', true, 'titulo_cancelado', v_cancelou_tit);
END $function$;

-- (5) LISTAR com os campos de autorização (aditivo à saída)
CREATE OR REPLACE FUNCTION public.fn_pm_pi_listar(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_arr jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', pi.id, 'numero', pi.numero, 'veiculo', pi.veiculo, 'praca', pi.praca, 'formato', pi.formato,
           'periodo_inicio', pi.periodo_inicio, 'periodo_fim', pi.periodo_fim,
           'valor_bruto', pi.valor_bruto, 'valor_desconto', pi.valor_desconto,
           'valor_comissao', pi.valor_comissao, 'valor_liquido', pi.valor_liquido,
           'cliente_id', pi.cliente_id, 'cliente_nome', cli.nome,
           'campanha_id', pi.campanha_id, 'campanha_nome', cmp.nome,
           'job_id', pi.job_id, 'job_titulo', j.titulo,
           'observacao', pi.observacao, 'criado_em', pi.criado_em,
           'situacao', pi.situacao, 'autorizado_em', pi.autorizado_em,
           'pagar_id', pi.pagar_id, 'pagar_status', pg.status)
           ORDER BY pi.criado_em DESC), '[]'::jsonb)
    INTO v_arr
  FROM agency_pi pi
  LEFT JOIN agency_clientes  cli ON cli.id = pi.cliente_id
  LEFT JOIN agency_campanhas cmp ON cmp.id = pi.campanha_id
  LEFT JOIN agency_jobs      j   ON j.id   = pi.job_id
  LEFT JOIN erp_pagar        pg  ON pg.id  = pi.pagar_id AND pg.deleted_at IS NULL
  WHERE pi.company_id = p_company_id AND pi.excluido_em IS NULL;
  RETURN jsonb_build_object('ok', true, 'pis', v_arr);
END $function$;

REVOKE EXECUTE ON FUNCTION public.fn_pm_pi_autorizar(uuid) FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_pm_pi_cancelar(uuid)  FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_pm_pi_listar(uuid)    FROM anon, public;
GRANT  EXECUTE ON FUNCTION public.fn_pm_pi_autorizar(uuid) TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_pm_pi_cancelar(uuid)  TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_pm_pi_listar(uuid)    TO authenticated, service_role;

-- (4) MARGEM do job passa a somar MÍDIA (PI autorizado por job) e tira o título de PI do "não vinculado".
CREATE OR REPLACE FUNCTION public.fn_pm_job_margem(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_jobs       jsonb := '[]'::jsonb;
  v_nv_n       integer := 0;
  v_nv_valor   numeric := 0;
  v_midia_tot  numeric := 0;
  v_mes_ini    date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo'))::date;
  v_mes_fim    date := (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')) + interval '1 month' - interval '1 day')::date;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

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
  evt AS (
    SELECT e.job_id, sum(COALESCE(p.valor, p.valor_pago, 0)) AS terceiros_evento
      FROM public.agency_eventos e
      JOIN public.agency_evento_pagar ep ON ep.evento_id = e.id AND ep.company_id = e.company_id
      JOIN public.erp_pagar p            ON p.id = ep.lancamento_id AND p.deleted_at IS NULL
     WHERE e.company_id = p_company_id AND e.excluido_em IS NULL AND e.job_id IS NOT NULL
     GROUP BY e.job_id
  ),
  vinc AS (
    SELECT v.job_id, sum(v.valor_rateado) AS terceiros_vinculados
      FROM public.agency_job_custo_vinculo v
     WHERE v.company_id = p_company_id
     GROUP BY v.job_id
  ),
  -- (NOVO) mídia: títulos de PI autorizado, por job
  midia AS (
    SELECT pi.job_id, sum(p.valor) AS midia
      FROM public.agency_pi pi
      JOIN public.erp_pagar p ON p.id = pi.pagar_id AND p.deleted_at IS NULL AND p.status <> 'cancelado'
     WHERE pi.company_id = p_company_id AND pi.job_id IS NOT NULL
       AND pi.situacao = 'autorizado' AND pi.excluido_em IS NULL
     GROUP BY pi.job_id
  ),
  jobs AS (
    SELECT j.id AS job_id,
           COALESCE(h.horas, 0)                 AS horas,
           COALESCE(h.custo_horas, 0)           AS custo_horas,
           COALESCE(h.tem_custo_hora, false)    AS tem_custo_hora,
           COALESCE(e.terceiros_evento, 0)      AS terceiros_evento,
           COALESCE(vc.terceiros_vinculados, 0) AS terceiros_vinculados,
           COALESCE(md.midia, 0)                AS midia
      FROM public.agency_jobs j
      LEFT JOIN horas h  ON h.job_id  = j.id
      LEFT JOIN evt   e  ON e.job_id  = j.id
      LEFT JOIN vinc  vc ON vc.job_id = j.id
      LEFT JOIN midia md ON md.job_id = j.id
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND (h.job_id IS NOT NULL OR e.job_id IS NOT NULL OR vc.job_id IS NOT NULL OR md.job_id IS NOT NULL)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'job_id',               job_id,
           'horas',                round(horas, 2),
           'custo_horas',          round(custo_horas, 2),
           'tem_custo_hora',       tem_custo_hora,
           'terceiros_evento',     round(terceiros_evento, 2),
           'terceiros_vinculados', round(terceiros_vinculados, 2),
           'midia',                round(midia, 2),
           'custo_total',          round(custo_horas + terceiros_evento + terceiros_vinculados + midia, 2)
         ) ORDER BY (custo_horas + terceiros_evento + terceiros_vinculados + midia) DESC, job_id), '[]'::jsonb)
    INTO v_jobs
    FROM jobs;

  -- mídia total da empresa (PIs autorizados, com ou sem job)
  SELECT COALESCE(sum(p.valor), 0) INTO v_midia_tot
    FROM public.agency_pi pi
    JOIN public.erp_pagar p ON p.id = pi.pagar_id AND p.deleted_at IS NULL AND p.status <> 'cancelado'
   WHERE pi.company_id = p_company_id AND pi.situacao = 'autorizado' AND pi.excluido_em IS NULL;

  -- "custo de terceiros NÃO vinculado no mês": exclui o que já é mídia de PI com job (evita contagem dupla)
  SELECT count(*), COALESCE(sum(COALESCE(p.valor, p.valor_pago, 0)), 0)
    INTO v_nv_n, v_nv_valor
    FROM public.erp_pagar p
   WHERE p.company_id = p_company_id
     AND p.deleted_at IS NULL
     AND COALESCE(p.data_competencia, p.data_vencimento, p.data_emissao) BETWEEN v_mes_ini AND v_mes_fim
     AND NOT EXISTS (SELECT 1 FROM public.agency_job_custo_vinculo v WHERE v.pagar_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.agency_evento_pagar ep WHERE ep.lancamento_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.agency_pi pi
                      WHERE pi.pagar_id = p.id AND pi.job_id IS NOT NULL
                        AND pi.situacao = 'autorizado' AND pi.excluido_em IS NULL);

  RETURN jsonb_build_object(
    'ok',                true,
    'company_id',        p_company_id,
    -- Z3 entregue: a mídia agora é um valor real (PIs autorizados). 0 quando ainda não há PI autorizado.
    'midia',             jsonb_build_object('disponivel', true, 'valor', round(v_midia_tot, 2)),
    'nao_vinculado_mes', jsonb_build_object('n', v_nv_n, 'valor', round(v_nv_valor, 2),
                                            'periodo', jsonb_build_object('ini', v_mes_ini, 'fim', v_mes_fim)),
    'jobs',              v_jobs
  );
END
$function$;

-- fn_pm_job_margem é SECURITY DEFINER e foi recriada acima (CREATE OR REPLACE): REVOKE anon/public
-- na MESMA migration (check_fn_guards regra 1). Só leitura; sem toque em dado de cliente.
REVOKE EXECUTE ON FUNCTION public.fn_pm_job_margem(uuid) FROM anon, public;
GRANT  EXECUTE ON FUNCTION public.fn_pm_job_margem(uuid) TO authenticated, service_role;
