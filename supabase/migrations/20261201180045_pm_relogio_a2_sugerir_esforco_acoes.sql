-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11, prioridade nº 1 da P&M) — Fatia A2 (esforço por AÇÕES no sistema).
-- Eng. Chefe (caixa desenvolvimento, 29/11): "A2 = esforço por ações. Cada ação de uma pessoa num job
-- (troca de etapa, comentário, ...) já fica registrada com hora. Agrupe as ações seguidas da mesma
-- pessoa no mesmo job, sem intervalo maior que 30 minutos, num bloco sugerido: início = 1ª ação − 10 min,
-- fim = última ação. Grave como sugestão com origem 'sistema' e confiança 'baixa', sem duplicar o que a
-- pessoa já apontou no mesmo intervalo. Rodar sob demanda na abertura do 'Seu dia'. Sem cron novo."
--
-- CONTEXTO: a fatia B (#6577, migration 20261202120055) materializa a atividade de CONECTORES externos
-- (origem 'conector', confiança 'media'). Esta fatia A2 é a contraparte INTERNA: as ações que a pessoa já
-- faz DENTRO do ERP viram um bloco de tempo SUGERIDO (origem 'sistema', confiança 'baixa'), que a pessoa
-- confere e confirma no fechamento do dia (fatia C → 'confirmada'/'alta').
--
-- LOGS DE AÇÃO DISPONÍVEIS (levantados no banco, RD-38) — cada um já guarda (pessoa, job, hora):
--   • agency_job_comentarios (autor_id, job_id, criado_em)      — comentário escrito no job;
--   • agency_job_status_hist (mudou_por, job_id, mudou_em)      — troca de etapa/status do job.
-- Candidatos adicionais que existem mas NÃO entram nesta fatia (sem par (pessoa+hora+job) confiável hoje):
--   • agency_aprovacoes.decidido_em/decidido_por               — a decisão é do aprovador, não do executor;
--   • anexos vivem como coluna jsonb em agency_job_comentarios  — já contados pelo próprio comentário.
-- A mesma UNIÃO de eventos alimenta a fatia de leitura fn_pm_dia_esforco_inferido (A2, já em produção);
-- o timer (agency_timesheet.inicio_em) NÃO entra como evento aqui pois ele já é uma HORA, não uma ação.
--
-- O QUE ENTREGA (ADITIVO): uma função NOVA fn_pm_dia_sugerir_esforco que PERSISTE os blocos como linhas
-- de agency_timesheet (origem 'sistema', confiança 'baixa'). Idempotente e sem duplicar apontamento já
-- existente (dedup por sobreposição de intervalo). NÃO altera função nem coluna existente; NÃO é chamada
-- por ninguém ainda — o fio na abertura do "Seu dia" e o acerto do fechamento/confirmação vêm na PR seguinte.
--
-- AJUSTES do Eng. Chefe (revisão #6595, 29/11) aplicados nesta versão:
--   (1) Versão renomeada para 20261201180045: logo acima da última da main (20261201170245) e dentro do
--       limite de agora+2d, para não travar o deploy (faixa de segundos :45 do agente).
--   (2) Mantém a etiqueta revisao-eng-chefe: SECURITY DEFINER que escreve em agency_timesheet.
--   (3) SOBREPOSIÇÃO / NADA DE HORA EM DOBRO:
--       (3a) a dedup contra apontamento já existente olha QUALQUER job da pessoa no intervalo (removido o
--            filtro por job_id): se a pessoa já tem hora apontada naquele relógio, o bloco é descartado;
--       (3b) os blocos novos sugeridos (de jobs diferentes) também NÃO podem se sobrepor entre si: um
--            varredura por ordem de início corta o início do bloco seguinte para o fim do último já colocado
--            (greedy). Assim o total sugerido no dia é a UNIÃO dos intervalos — nunca passa do tempo de
--            relógio entre a 1ª ação (−10 min de preparo) e a última ação, mesmo com 2 jobs na mesma meia hora.
--   (4) CUSTO/MARGEM/PRODUTIVIDADE não contam sugestão 'baixa' não confirmada: as funções que somam horas de
--       agency_timesheet para dinheiro/produtividade passam a excluir confianca='baixa' (filtro aditivo).
--       A comissão da P&M não é dirigida por timesheet, então não é afetada.
--
-- SEGURANÇA / RD-94.1: função NOVA, SECURITY DEFINER com a MESMA guarda das irmãs (fn_agency_assert +
-- "só o próprio dia, exceto admin" — LGPD). Escreve só a PRÓPRIA linha da pessoa autenticada. REVOKE anon,
-- GRANT authenticated. Mantém a etiqueta revisao-eng-chefe por tocar dado de produtividade/LGPD: aguarda
-- MERGE AUTORIZADO.
--
-- ## Base legal (RD-104 · LGPD)
-- Finalidade: estimar o tempo de trabalho por job a partir das AÇÕES que a própria pessoa realiza no ERP
-- (execução do contrato de trabalho e legítimo interesse na gestão de produtividade — LGPD art. 7º, V e IX).
-- Minimização (art. 6º, III): só se usa a HORA da ação e o job; nenhum conteúdo de comentário, tela ou tecla.
-- Transparência (art. 6º, VI): a origem 'sistema' e a confiança 'baixa' ficam visíveis; a hora só vira
-- definitiva quando a pessoa confirma o dia (fatia C). Acesso restrito ao próprio dia (exceto admin).
-- Code: auditor_pdca_2

-- ===========================================================================================
-- (4) GUARDA DE DINHEIRO/PRODUTIVIDADE: excluir sugestões 'baixa' (não confirmadas) das somas de horas.
--     Cada função abaixo só ganha um predicado ADITIVO "confianca <> 'baixa'" no ponto onde soma
--     agency_timesheet; nenhuma outra linha muda. Hoje só existem linhas 'manual'/'alta' em produção,
--     então o resultado numérico atual não muda — a guarda protege o número quando as sugestões 'baixa'
--     desta fatia passarem a existir.
-- ===========================================================================================

-- custo/horas do job (roll-up agency_jobs.horas_realizadas, base de custo e margem)
CREATE OR REPLACE FUNCTION public.fn_agency_job_horas_recalc(p_job_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_h numeric;
BEGIN
  IF p_job_id IS NULL THEN RETURN; END IF;
  SELECT COALESCE(sum(ts.horas), 0) INTO v_h FROM public.agency_timesheet ts
    WHERE ts.job_id = p_job_id
      AND ts.confianca <> 'baixa';  -- (4) sugestão não confirmada não conta como hora realizada
  UPDATE public.agency_jobs j
     SET horas_realizadas = v_h
   WHERE j.id = p_job_id AND COALESCE(j.horas_realizadas, 0) <> v_h;
END $function$;

-- custo por job
CREATE OR REPLACE FUNCTION public.fn_pm_job_custos(p_company_id uuid)
 RETURNS TABLE(job_id uuid, horas numeric, tem_custo boolean, custo_total numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    WITH medido AS (
      SELECT
        t.job_id,
        t.horas,
        t.custo_hora,
        t.custo_total,
        -- resolução por linha: regra do cliente > regra da agência (cliente_id IS NULL) > padrão do sistema (true)
        COALESCE(cli.medir, ag.medir, true) AS medir
      FROM agency_timesheet t
      LEFT JOIN agency_etapa_medicao_config ag
        ON ag.company_id = t.company_id
       AND ag.cliente_id IS NULL
       AND ag.etapa_tipo = t.etapa_tipo
      LEFT JOIN agency_etapa_medicao_config cli
        ON cli.company_id = t.company_id
       AND cli.cliente_id = t.cliente_id
       AND cli.etapa_tipo = t.etapa_tipo
      WHERE t.company_id = p_company_id
        AND t.excluido_em IS NULL  -- consistência com a listagem: apontamento soft-deletado não entra no custo
        AND t.confianca <> 'baixa'  -- (4) sugestão não confirmada não entra no custo
    )
    SELECT
      m.job_id,
      sum(m.horas),
      (COALESCE(m.custo_hora, 0) > 0) AS tem_custo,
      sum(m.custo_total)
    FROM medido m
    WHERE m.medir
    GROUP BY m.job_id, (COALESCE(m.custo_hora, 0) > 0);
END $function$;

-- KPIs do BI (horas do mês)
CREATE OR REPLACE FUNCTION public.fn_pm_bi_kpis(p_company_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v jsonb; v_mrr numeric; v_cli int; v_jobs int; v_horas numeric; v_com numeric; v_venc numeric;
BEGIN
  IF NOT is_admin() THEN
    p_company_ids := ARRAY(SELECT unnest(p_company_ids) INTERSECT SELECT get_user_company_ids());
  END IF;
  IF p_company_ids IS NULL OR array_length(p_company_ids,1) IS NULL THEN
    RETURN jsonb_build_object('empty_state', true); END IF;
  -- MRR = fonte única canônica (fn_pm_mrr_canonico): contratos ATIVOS e RECORRENTES, valor da GE quando houver,
  -- senão fee_mensal. Alinhado a fn_pm_bi_series (top_clientes) e às telas /contratos (Fees) e /cobranca.
  v_mrr := COALESCE((fn_pm_mrr_canonico(p_company_ids) ->> 'mrr')::numeric, 0);
  -- clientes_ativos: só ativos NÃO soft-deletados (excluido_em IS NULL) — alinhado à listagem.
  SELECT count(*) INTO v_cli FROM agency_clientes
    WHERE company_id = ANY(p_company_ids) AND COALESCE(status,'ativo')='ativo'
      AND excluido_em IS NULL;
  SELECT count(*) INTO v_jobs FROM agency_jobs
    WHERE company_id = ANY(p_company_ids)
      AND COALESCE(status,'') NOT IN
        ('concluido','concluida','entregue','entregues','publicado','publicada','cancelado','cancelada','arquivado','arquivada')
      AND excluido_em IS NULL;
  SELECT COALESCE(sum(horas),0) INTO v_horas FROM agency_timesheet
    WHERE company_id = ANY(p_company_ids) AND data >= date_trunc('month', current_date)::date
      AND confianca <> 'baixa';  -- (4) sugestão não confirmada não conta nas horas do mês
  SELECT COALESCE(sum(valor_comissao),0) INTO v_com FROM agency_comissao
    WHERE company_id = ANY(p_company_ids) AND status IN ('prevista','a_pagar');
  SELECT COALESCE(sum(valor - COALESCE(valor_pago,0)),0) INTO v_venc FROM erp_receber
    WHERE company_id = ANY(p_company_ids) AND COALESCE(status,'') <> 'pago'
      AND data_vencimento < current_date AND deleted_at IS NULL;
  v := jsonb_build_object('empty_state', false,
    'mrr', v_mrr, 'clientes_ativos', v_cli, 'jobs_andamento', v_jobs,
    'horas_mes', v_horas, 'comissao_pagar', v_com, 'receber_vencido', v_venc);
  RETURN v;
END $function$;

-- KPIs do Hub (horas do mês)
CREATE OR REPLACE FUNCTION public.fn_pm_hub_kpis(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object(
      'clientes_ativos', 0, 'jobs_em_andamento', 0, 'jobs_concluidos_mes', 0, 'horas_mes', 0,
      'receita_fee_mensal', 0, 'briefings_pendentes', 0, 'propostas_em_aberto', 0,
      'tem_workspace_pronto', false, 'empty_state', true,
      'mensagem_empty', 'Selecione uma empresa para ver os KPIs da agência'
    );
  END IF;

  SELECT jsonb_build_object(
    'clientes_ativos', (SELECT COUNT(*) FROM agency_clientes WHERE company_id=p_company_id AND COALESCE(status,'ativo')='ativo'),
    'jobs_em_andamento', (SELECT COUNT(*) FROM agency_jobs WHERE company_id=p_company_id AND COALESCE(status,'briefing') NOT IN ('concluido','concluida','cancelado','arquivado','publicado')),
    'jobs_concluidos_mes', (SELECT COUNT(*) FROM agency_jobs WHERE company_id=p_company_id AND status IN ('concluido','concluida','publicado') AND date_trunc('month', updated_at) = date_trunc('month', CURRENT_DATE)),
    'horas_mes', (SELECT COALESCE(SUM(horas),0)::numeric(10,2) FROM agency_timesheet WHERE company_id=p_company_id AND date_trunc('month', data) = date_trunc('month', CURRENT_DATE) AND confianca <> 'baixa'),
    'receita_fee_mensal', (SELECT COALESCE(SUM(fee_mensal),0)::numeric(10,2) FROM agency_clientes WHERE company_id=p_company_id AND COALESCE(status,'ativo')='ativo'),
    'briefings_pendentes', (SELECT COUNT(*) FROM agency_briefings WHERE company_id=p_company_id AND COALESCE(status,'novo') IN ('novo','pendente','em_analise')),
    'propostas_em_aberto', (SELECT COUNT(*) FROM agency_propostas WHERE company_id=p_company_id AND COALESCE(status,'rascunho') IN ('rascunho','enviada','em_negociacao')),
    'tem_workspace_pronto', true,
    'workspace_url', '/dashboard/producao?area=pm',
    'empty_state', false,
    -- só os módulos que AINDA não estão prontos (Financeiro/Inteligência). Comercial+Produção = no ar.
    'modulos_proximos', jsonb_build_array(
      jsonb_build_object('id','pm_contratos','nome','Contratos','rota','/dashboard/pm/contratos','status','previsto'),
      jsonb_build_object('id','pm_comissao','nome','Comissão','rota','/dashboard/pm/comissao','status','previsto'),
      jsonb_build_object('id','pm_cobranca','nome','Cobrança por etapa','rota','/dashboard/pm/cobranca','status','previsto')
    )
  ) INTO v_result;

  RETURN v_result;
END $function$;

-- resumo de custo base por tipo de job (horas apontadas)
CREATE OR REPLACE FUNCTION public.fn_pm_job_custo_base_resumo(p_company_id uuid, p_tipo text DEFAULT NULL::text, p_de timestamp with time zone DEFAULT NULL::timestamp with time zone, p_ate timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(tipo text, n_jobs integer, n_concluidos integer, media_ciclo_horas numeric, mediana_ciclo_horas numeric, media_horas_estimadas numeric, media_horas_realizadas numeric, media_horas_apontadas numeric, desvio_medio_horas numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH guard AS (
    -- só libera a empresa se o chamador for membro dela (ou admin)
    SELECT 1
    WHERE (p_company_id IN (SELECT get_user_company_ids())) OR is_admin()
  ),
  hist AS (
    SELECT h.job_id, h.para_status, h.mudou_em
    FROM public.agency_job_status_hist h
    WHERE h.company_id = p_company_id
      AND EXISTS (SELECT 1 FROM guard)
      AND (p_de  IS NULL OR h.mudou_em >= p_de)
      AND (p_ate IS NULL OR h.mudou_em <  p_ate)
  ),
  ciclo AS (
    SELECT job_id,
           MIN(mudou_em) AS ini,
           MAX(mudou_em) FILTER (WHERE para_status IN ('concluida','publicado')) AS fim_terminal
    FROM hist
    GROUP BY job_id
  ),
  jobs AS (
    SELECT j.id, j.tipo, j.horas_estimadas, j.horas_realizadas
    FROM public.agency_jobs j
    WHERE j.company_id = p_company_id
      AND j.excluido_em IS NULL
      AND (p_tipo IS NULL OR j.tipo = p_tipo)
      AND j.id IN (SELECT job_id FROM ciclo)
  ),
  aponta AS (
    SELECT t.job_id, SUM(t.horas) AS horas_apontadas
    FROM public.agency_timesheet t
    WHERE t.company_id = p_company_id
      AND t.excluido_em IS NULL
      AND t.confianca <> 'baixa'  -- (4) sugestão não confirmada não conta como hora apontada
      AND t.job_id IN (SELECT id FROM jobs)
    GROUP BY t.job_id
  ),
  base AS (
    SELECT j.tipo,
           j.id,
           j.horas_estimadas,
           j.horas_realizadas,
           a.horas_apontadas,
           CASE WHEN c.fim_terminal IS NOT NULL AND c.ini IS NOT NULL
                THEN EXTRACT(EPOCH FROM (c.fim_terminal - c.ini)) / 3600.0
           END AS ciclo_horas   -- só jobs que chegaram a terminal têm ciclo fechado
    FROM jobs j
    JOIN ciclo  c ON c.job_id = j.id
    LEFT JOIN aponta a ON a.job_id = j.id
  )
  SELECT
    COALESCE(tipo, '(sem tipo)')                                  AS tipo,
    COUNT(*)::int                                                 AS n_jobs,
    COUNT(ciclo_horas)::int                                       AS n_concluidos,
    round(AVG(ciclo_horas), 4)                                    AS media_ciclo_horas,
    round((percentile_cont(0.5) WITHIN GROUP (ORDER BY ciclo_horas))::numeric, 4) AS mediana_ciclo_horas,
    round(AVG(horas_estimadas), 4)                                AS media_horas_estimadas,
    round(AVG(horas_realizadas), 4)                               AS media_horas_realizadas,
    round(AVG(horas_apontadas), 4)                                AS media_horas_apontadas,
    round(AVG(horas_realizadas - horas_estimadas), 4)             AS desvio_medio_horas
  FROM base
  GROUP BY COALESCE(tipo, '(sem tipo)')
  ORDER BY tipo;
$function$;

-- indicadores do BI (horas e custo do mês)
CREATE OR REPLACE FUNCTION public.fn_pm_bi_indicadores(p_company_ids uuid[])
 RETURNS TABLE(sigla text, nome text, meta_numerica numeric, meta_unidade text, direcao_boa text, valor_calculado numeric, status_semaforo text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT is_admin() THEN
    p_company_ids := ARRAY(SELECT unnest(p_company_ids) INTERSECT SELECT get_user_company_ids());
  END IF;
  IF p_company_ids IS NULL OR array_length(p_company_ids,1) IS NULL THEN RETURN; END IF;
  RETURN QUERY
  WITH met AS (
    SELECT
      (SELECT COALESCE(sum(valor_mensal),0) FROM erp_contratos
        WHERE company_id=ANY(p_company_ids) AND status='ativo' AND excluido_em IS NULL) AS receita_mes,
      (SELECT COALESCE(sum(horas),0) FROM agency_timesheet
        WHERE company_id=ANY(p_company_ids) AND data >= date_trunc('month',current_date)::date
          AND confianca <> 'baixa') AS horas_mes,
      (SELECT COALESCE(sum(custo_total),0) FROM agency_timesheet
        WHERE company_id=ANY(p_company_ids) AND data >= date_trunc('month',current_date)::date
          AND confianca <> 'baixa') AS custo_mes,
      (SELECT count(*) FROM agency_jobs
        WHERE company_id=ANY(p_company_ids) AND data_entrega IS NOT NULL
          AND excluido_em IS NULL) AS jobs_entregues,
      (SELECT count(*) FROM agency_jobs
        WHERE company_id=ANY(p_company_ids) AND data_entrega IS NOT NULL
          AND data_prazo IS NOT NULL AND data_entrega <= data_prazo
          AND excluido_em IS NULL) AS jobs_prazo,
      (SELECT AVG( GREATEST(0, (current_date - data_inicio)) / 30.0 ) FROM erp_contratos
        WHERE company_id=ANY(p_company_ids) AND status='ativo' AND excluido_em IS NULL AND data_inicio IS NOT NULL) AS vida_meses
  ),
  comp AS (
    -- RHT precisa de base de apontamento real (>= 1 h no mês); senão fica "em cálculo".
    SELECT 'RHT'::text AS sigla, CASE WHEN m.horas_mes >= 1 THEN round(m.receita_mes/m.horas_mes,2) END AS valor FROM met m
    -- MRA (margem) exige custo apontado real (horas >= 1 e custo > 0); custo 0 não é margem 100%, é falta de dado.
    UNION ALL SELECT 'MRA', CASE WHEN m.horas_mes >= 1 AND m.custo_mes > 0 AND m.receita_mes > 0 THEN round((m.receita_mes-m.custo_mes)/m.receita_mes*100,1) END FROM met m
    UNION ALL SELECT 'OTDR', CASE WHEN m.jobs_entregues>0 THEN round(m.jobs_prazo::numeric/m.jobs_entregues*100,1) END FROM met m
    UNION ALL SELECT 'VUCB', CASE WHEN m.vida_meses IS NOT NULL THEN round(m.vida_meses,1) END FROM met m
    UNION ALL SELECT 'HSC', NULL::numeric FROM met m
    UNION ALL SELECT 'TRI', NULL::numeric FROM met m
  )
  SELECT c.sigla, c.nome, c.meta_numerica, c.meta_unidade, COALESCE(c.direcao_boa,'maior'),
    comp.valor,
    CASE
      WHEN comp.valor IS NULL THEN 'em_calculo'
      WHEN (COALESCE(c.direcao_boa,'maior')='maior' AND comp.valor >= c.meta_numerica)
        OR (c.direcao_boa='menor' AND comp.valor <= c.meta_numerica) THEN 'verde'
      WHEN (COALESCE(c.direcao_boa,'maior')='maior' AND comp.valor >= c.meta_numerica*0.8)
        OR (c.direcao_boa='menor' AND comp.valor <= c.meta_numerica*1.2) THEN 'amarelo'
      ELSE 'vermelho'
    END AS status_semaforo
  FROM area_indicadores_mestres c
  JOIN comp ON comp.sigla = c.sigla
  WHERE c.area='pm' AND c.bloco='agencia'
  ORDER BY c.sigla;
END $function$;

-- heatmap de utilização (horas faturáveis/não faturáveis por semana)
CREATE OR REPLACE FUNCTION public.fn_pm_utilizacao_heatmap(p_company_id uuid, p_de date DEFAULT ((date_trunc('week'::text, (CURRENT_DATE)::timestamp with time zone) - '49 days'::interval))::date, p_ate date DEFAULT CURRENT_DATE)
 RETURNS TABLE(user_id uuid, pessoa text, cargo text, setor text, semana date, horas_faturavel numeric, horas_nao_faturavel numeric, horas_total numeric, jornada_horas_dia numeric, dias_uteis integer, capacidade_horas numeric, utilizacao_pct numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  v_de  date := coalesce(p_de,  (date_trunc('week', current_date) - interval '7 weeks')::date);
  v_ate date := coalesce(p_ate, current_date);
BEGIN
  -- guarda de empresa (service role / rotina: auth.uid() IS NULL pula a checagem, como no padrão PM)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- horas por pessoa é dado individual (LGPD/visibilidade de produtividade): só quem pode ver individual
  IF NOT public.fn__mao_obra_pode_ver_individual(p_company_id) THEN
    RETURN;
  END IF;

  IF v_de > v_ate THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH semanas AS (
    SELECT date_trunc('week', d)::date AS semana,
           count(*) FILTER (WHERE extract(isodow FROM d) < 6)::int AS dias_uteis
    FROM generate_series(v_de, v_ate, interval '1 day') g(d)
    GROUP BY 1
  ),
  membros AS (
    SELECT e.user_id,
           e.nome AS pessoa,
           e.cargo,
           e.setor,
           coalesce(e.jornada_horas_dia, 8) AS jornada
    FROM public.agency_equipe e
    WHERE e.company_id = p_company_id
      AND e.excluido_em IS NULL
      AND e.ativo IS DISTINCT FROM false
      AND e.user_id IS NOT NULL
  ),
  apont AS (
    SELECT t.user_id,
           date_trunc('week', t.data)::date AS semana,
           coalesce(sum(t.horas) FILTER (
             WHERE j.cliente_id IS NOT NULL OR j.contrato_id IS NOT NULL OR j.proposta_id IS NOT NULL
           ), 0) AS h_fat,
           coalesce(sum(t.horas) FILTER (
             WHERE j.cliente_id IS NULL AND j.contrato_id IS NULL AND j.proposta_id IS NULL
           ), 0) AS h_nfat
    FROM public.agency_timesheet t
    JOIN public.agency_jobs j ON j.id = t.job_id
    WHERE t.company_id = p_company_id
      AND t.excluido_em IS NULL
      AND t.confianca <> 'baixa'  -- (4) sugestão não confirmada não conta na utilização
      AND t.data BETWEEN v_de AND v_ate
    GROUP BY t.user_id, 2
  )
  SELECT m.user_id,
         m.pessoa,
         m.cargo,
         m.setor,
         s.semana,
         coalesce(a.h_fat, 0)                          AS horas_faturavel,
         coalesce(a.h_nfat, 0)                         AS horas_nao_faturavel,
         coalesce(a.h_fat, 0) + coalesce(a.h_nfat, 0)  AS horas_total,
         m.jornada                                     AS jornada_horas_dia,
         s.dias_uteis,
         (m.jornada * s.dias_uteis)                    AS capacidade_horas,
         round(100 * (coalesce(a.h_fat, 0) + coalesce(a.h_nfat, 0))
               / nullif(m.jornada * s.dias_uteis, 0), 1) AS utilizacao_pct
  FROM membros m
  CROSS JOIN semanas s
  LEFT JOIN apont a ON a.user_id = m.user_id AND a.semana = s.semana
  WHERE s.dias_uteis > 0
  ORDER BY m.pessoa, s.semana;
END
$function$;

-- rateio de indiretas (critério por horas)
CREATE OR REPLACE FUNCTION public.fn_pm_indiretas_rateio(p_company_id uuid, p_ini date, p_fim date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_criterio  text;
  v_unidade   text;
  v_total_ind numeric := 0;
  v_nc_total  numeric := 0;
  v_nc_n      integer := 0;
  v_base_total numeric := 0;
  v_clientes  jsonb := '[]'::jsonb;
  v_demo      boolean := false;
BEGIN
  -- Guarda: margem é sensível (mesma régua da visibilidade de margem). Fail-closed.
  IF NOT public.fn_pm_pode_ver_margem(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  IF p_company_id IS NULL OR p_ini IS NULL OR p_fim IS NULL OR p_fim < p_ini THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido');
  END IF;

  -- empresa de demonstração? (só então limpamos a marca técnica do nome exibido)
  SELECT COALESCE(bool_or(c.is_demo), false) INTO v_demo
    FROM public.companies c WHERE c.id = p_company_id;

  -- Critério de rateio (padrão receita)
  SELECT COALESCE(NULLIF(c.criterio, ''), 'receita') INTO v_criterio
    FROM public.agency_rateio_config c
   WHERE c.company_id = p_company_id;
  v_criterio := COALESCE(v_criterio, 'receita');
  IF v_criterio NOT IN ('receita', 'horas') THEN
    v_criterio := 'receita';
  END IF;
  v_unidade := CASE WHEN v_criterio = 'horas' THEN 'horas' ELSE 'receita' END;

  -- Total das indiretas (despesa, sem contrato, por competência)
  -- Corte por COALESCE(competência, vencimento, emissão): linhas de competência-NULL
  -- não somem do período (antes: `pg.data_competencia BETWEEN ...` as descartava).
  SELECT COALESCE(SUM(COALESCE(pg.valor, pg.valor_pago, 0)), 0)
    INTO v_total_ind
    FROM public.erp_pagar pg
    JOIN public.erp_plano_contas pc
      ON pc.company_id = pg.company_id AND pc.codigo = pg.categoria
   WHERE pg.company_id = p_company_id
     AND pg.deleted_at IS NULL
     AND pg.contrato_id IS NULL
     AND pc.tipo = 'despesa'
     AND COALESCE(pg.data_competencia, pg.data_vencimento, pg.data_emissao) BETWEEN p_ini AND p_fim;

  -- Não classificado (sem contrato, sem conta no plano) — devolvido à parte, NÃO rateado
  -- Mesmo corte COALESCE, para a linha de competência-NULL aparecer aqui (e não sumir).
  SELECT COUNT(*), COALESCE(SUM(COALESCE(pg.valor, pg.valor_pago, 0)), 0)
    INTO v_nc_n, v_nc_total
    FROM public.erp_pagar pg
    LEFT JOIN public.erp_plano_contas pc
      ON pc.company_id = pg.company_id AND pc.codigo = pg.categoria
   WHERE pg.company_id = p_company_id
     AND pg.deleted_at IS NULL
     AND pg.contrato_id IS NULL
     AND pc.id IS NULL
     AND COALESCE(pg.data_competencia, pg.data_vencimento, pg.data_emissao) BETWEEN p_ini AND p_fim;

  -- Base por cliente + rateio (só o ramo do critério ativo é varrido; o outro tem predicado constante-falso)
  WITH base AS (
    SELECT s.cliente_id, s.cliente_nome, s.base
    FROM (
      SELECT r.cliente_id,
             COALESCE(MAX(NULLIF(r.cliente_nome, '')), '(sem nome)') AS cliente_nome,
             SUM(COALESCE(r.valor, r.valor_pago, 0))::numeric        AS base
        FROM public.erp_receber r
       WHERE v_criterio = 'receita'
         AND r.company_id = p_company_id
         AND r.deleted_at IS NULL
         AND r.cliente_id IS NOT NULL
         AND r.data_competencia BETWEEN p_ini AND p_fim
       GROUP BY r.cliente_id
      UNION ALL
      SELECT t.cliente_id,
             COALESCE(MAX(COALESCE(ac.nome_fantasia, ac.nome)), '(sem nome)') AS cliente_nome,
             SUM(t.horas)::numeric                                             AS base
        FROM public.agency_timesheet t
        LEFT JOIN public.agency_clientes ac
          ON ac.id = t.cliente_id AND ac.company_id = t.company_id
       WHERE v_criterio = 'horas'
         AND t.company_id = p_company_id
         AND t.cliente_id IS NOT NULL
         AND t.confianca <> 'baixa'  -- (4) sugestão não confirmada não entra na base de rateio por horas
         AND t.data BETWEEN p_ini AND p_fim
       GROUP BY t.cliente_id
    ) s
    WHERE s.base > 0
  ),
  tot AS (SELECT COALESCE(SUM(base), 0) AS bt FROM base),
  calc AS (
    SELECT b.cliente_id, b.cliente_nome, b.base,
           round(b.base / NULLIF(t.bt, 0) * 100, 2)              AS pct,
           round(v_total_ind * b.base / NULLIF(t.bt, 0), 2)      AS rateada,
           row_number() OVER (ORDER BY b.base DESC, b.cliente_id) AS rn
      FROM base b CROSS JOIN tot t
  ),
  resid AS (SELECT v_total_ind - COALESCE(SUM(rateada), 0) AS r FROM calc),
  adj AS (
    SELECT c.cliente_id, c.cliente_nome, c.base, c.pct,
           CASE WHEN c.rn = 1 THEN c.rateada + COALESCE((SELECT r FROM resid), 0)
                ELSE c.rateada END AS rateada
      FROM calc c
  )
  SELECT (SELECT round(bt, 2) FROM tot),
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
                    'cliente_id',         a.cliente_id,
                    -- SÓ na DEMO: remove um prefixo entre colchetes do nome exibido
                    -- (ex.: "[BOT] Cliente Agência" -> "Cliente Agência"). Produção: íntegro.
                    'cliente_nome',       CASE WHEN v_demo
                                               THEN regexp_replace(a.cliente_nome, '^\s*\[[^\]]+\]\s*', '')
                                               ELSE a.cliente_nome END,
                    'base',               round(a.base, 2),
                    'participacao_pct',   a.pct,
                    'indiretas_rateadas', a.rateada
                  ) ORDER BY a.base DESC, a.cliente_id)
           FROM adj a
         ), '[]'::jsonb)
    INTO v_base_total, v_clientes;

  RETURN jsonb_build_object(
    'ok',               true,
    'company_id',       p_company_id,
    'periodo',          jsonb_build_object('ini', p_ini, 'fim', p_fim),
    'criterio',         v_criterio,
    'base_unidade',     v_unidade,
    'total_indiretas',  round(v_total_ind, 2),
    'base_total',       round(v_base_total, 2),
    'nao_classificado', jsonb_build_object('n', v_nc_n, 'valor', round(v_nc_total, 2)),
    'clientes',         v_clientes
  );
END
$function$;

-- benchmark (custo/horas por cliente/serviço/membro)
CREATE OR REPLACE FUNCTION public.fn_pm_benchmark(p_company_ids uuid[], p_dias integer DEFAULT 90)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ids uuid[];
  v_cut date;
  v_result jsonb;
BEGIN
  -- Guarda de empresa (RD-45): não-admin só enxerga as próprias empresas.
  v_ids := p_company_ids;
  IF NOT is_admin() THEN
    v_ids := ARRAY(SELECT unnest(p_company_ids) INTERSECT SELECT get_user_company_ids());
  END IF;
  IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('empty_state', true);
  END IF;

  p_dias := GREATEST(COALESCE(p_dias, 90), 1);
  v_cut := current_date - p_dias;

  WITH jx AS (
    -- Base: jobs vivos do período, com custo/horas (timesheet) e retrabalho (rodadas) por job.
    SELECT j.id, j.cliente_id, j.servico_id, j.responsavel_id, j.responsavel_nome,
           COALESCE(j.valor_job, 0)::numeric AS valor_job,
           (j.data_entrega IS NOT NULL) AS entregue,
           (j.data_entrega IS NOT NULL AND j.data_prazo IS NOT NULL AND j.data_entrega <= j.data_prazo) AS no_prazo,
           COALESCE(cst.custo, 0) AS custo, COALESCE(cst.horas, 0) AS horas, COALESCE(rw.rodadas, 0) AS rodadas
      FROM agency_jobs j
      LEFT JOIN (
        SELECT t.job_id, SUM(COALESCE(t.custo_total, 0))::numeric AS custo, SUM(COALESCE(t.horas, 0))::numeric AS horas
          FROM agency_timesheet t
         WHERE t.company_id = ANY(v_ids) AND t.excluido_em IS NULL
           AND t.confianca <> 'baixa'  -- (4) sugestão não confirmada não entra no benchmark de custo/horas
         GROUP BY t.job_id
      ) cst ON cst.job_id = j.id
      LEFT JOIN (
        SELECT r.job_id, COUNT(*)::int AS rodadas
          FROM agency_job_rodadas r
         WHERE r.company_id = ANY(v_ids)
         GROUP BY r.job_id
      ) rw ON rw.job_id = j.id
     WHERE j.company_id = ANY(v_ids) AND j.excluido_em IS NULL AND j.created_at >= v_cut
  ),
  cli AS (
    SELECT cl.id, cl.nome,
           COUNT(x.id)::int AS jobs, ROUND(SUM(x.valor_job))::numeric AS receita, ROUND(SUM(x.custo))::numeric AS custo,
           CASE WHEN SUM(x.valor_job) > 0 THEN ROUND((SUM(x.valor_job) - SUM(x.custo)) / SUM(x.valor_job) * 100) END AS margem_pct,
           CASE WHEN SUM(x.horas) > 0 THEN ROUND(SUM(x.valor_job) / SUM(x.horas)) END AS receita_hora,
           SUM(x.horas)::numeric AS horas, SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END)::int AS entregues,
           CASE WHEN SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END) > 0
                THEN ROUND(SUM(x.horas) / SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END), 1) END AS horas_entrega,
           CASE WHEN SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END) > 0
                THEN ROUND(SUM(CASE WHEN x.no_prazo THEN 1 ELSE 0 END)::numeric / SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END) * 100) END AS prazo_pct,
           SUM(x.rodadas)::int AS retrabalho
      FROM jx x JOIN agency_clientes cl ON cl.id = x.cliente_id
     GROUP BY cl.id, cl.nome
  ),
  srv AS (
    SELECT s.id, s.nome,
           COUNT(x.id)::int AS jobs, ROUND(SUM(x.valor_job))::numeric AS receita, ROUND(SUM(x.custo))::numeric AS custo,
           CASE WHEN SUM(x.valor_job) > 0 THEN ROUND((SUM(x.valor_job) - SUM(x.custo)) / SUM(x.valor_job) * 100) END AS margem_pct,
           CASE WHEN SUM(x.horas) > 0 THEN ROUND(SUM(x.valor_job) / SUM(x.horas)) END AS receita_hora,
           SUM(x.horas)::numeric AS horas, SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END)::int AS entregues,
           CASE WHEN SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END) > 0
                THEN ROUND(SUM(x.horas) / SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END), 1) END AS horas_entrega,
           CASE WHEN SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END) > 0
                THEN ROUND(SUM(CASE WHEN x.no_prazo THEN 1 ELSE 0 END)::numeric / SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END) * 100) END AS prazo_pct,
           SUM(x.rodadas)::int AS retrabalho
      FROM jx x JOIN agency_servico s ON s.id = x.servico_id
     GROUP BY s.id, s.nome
  ),
  mem AS (
    SELECT x.responsavel_id AS id, COALESCE(MAX(e.nome), MAX(x.responsavel_nome), 'Sem responsável') AS nome,
           COUNT(x.id)::int AS jobs, ROUND(SUM(x.valor_job))::numeric AS receita, ROUND(SUM(x.custo))::numeric AS custo,
           CASE WHEN SUM(x.valor_job) > 0 THEN ROUND((SUM(x.valor_job) - SUM(x.custo)) / SUM(x.valor_job) * 100) END AS margem_pct,
           CASE WHEN SUM(x.horas) > 0 THEN ROUND(SUM(x.valor_job) / SUM(x.horas)) END AS receita_hora,
           SUM(x.horas)::numeric AS horas, SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END)::int AS entregues,
           CASE WHEN SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END) > 0
                THEN ROUND(SUM(x.horas) / SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END), 1) END AS horas_entrega,
           CASE WHEN SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END) > 0
                THEN ROUND(SUM(CASE WHEN x.no_prazo THEN 1 ELSE 0 END)::numeric / SUM(CASE WHEN x.entregue THEN 1 ELSE 0 END) * 100) END AS prazo_pct,
           SUM(x.rodadas)::int AS retrabalho
      FROM jx x
      LEFT JOIN agency_equipe e ON e.user_id = x.responsavel_id AND e.company_id = ANY(v_ids) AND e.excluido_em IS NULL
     WHERE x.responsavel_id IS NOT NULL
     GROUP BY x.responsavel_id
  ),
  med AS (
    SELECT jsonb_build_object(
      'jobs', COUNT(*)::int, 'receita', ROUND(SUM(valor_job))::numeric, 'custo', ROUND(SUM(custo))::numeric,
      'margem_pct', CASE WHEN SUM(valor_job) > 0 THEN ROUND((SUM(valor_job) - SUM(custo)) / SUM(valor_job) * 100) END,
      'receita_hora', CASE WHEN SUM(horas) > 0 THEN ROUND(SUM(valor_job) / SUM(horas)) END,
      'horas_entrega', CASE WHEN SUM(CASE WHEN entregue THEN 1 ELSE 0 END) > 0
                            THEN ROUND(SUM(horas) / SUM(CASE WHEN entregue THEN 1 ELSE 0 END), 1) END,
      'prazo_pct', CASE WHEN SUM(CASE WHEN entregue THEN 1 ELSE 0 END) > 0
                        THEN ROUND(SUM(CASE WHEN no_prazo THEN 1 ELSE 0 END)::numeric / SUM(CASE WHEN entregue THEN 1 ELSE 0 END) * 100) END,
      'retrabalho', SUM(rodadas)::int
    ) AS m, COUNT(*) AS n FROM jx
  )
  SELECT CASE WHEN med.n = 0
    THEN jsonb_build_object('empty_state', false, 'periodo_dias', p_dias, 'vazio_periodo', true,
                            'media', NULL, 'clientes', '[]'::jsonb, 'servicos', '[]'::jsonb, 'membros', '[]'::jsonb)
    ELSE jsonb_build_object(
      'empty_state', false, 'periodo_dias', p_dias, 'vazio_periodo', false, 'media', med.m,
      'clientes', (SELECT COALESCE(jsonb_agg(row_to_json(c)::jsonb ORDER BY c.margem_pct DESC NULLS LAST, c.receita DESC), '[]'::jsonb) FROM cli c),
      'servicos', (SELECT COALESCE(jsonb_agg(row_to_json(s)::jsonb ORDER BY s.margem_pct DESC NULLS LAST, s.receita DESC), '[]'::jsonb) FROM srv s),
      'membros',  (SELECT COALESCE(jsonb_agg(row_to_json(m2)::jsonb ORDER BY m2.margem_pct DESC NULLS LAST, m2.receita DESC), '[]'::jsonb) FROM mem m2)
    )
  END INTO v_result FROM med;

  RETURN v_result;
END $function$;

-- ===========================================================================================
-- (1-3) GERADOR A2 corrigido: dedup contra QUALQUER job no intervalo + blocos novos sem sobreposição entre si.
-- ===========================================================================================

CREATE OR REPLACE FUNCTION public.fn_pm_dia_sugerir_esforco(
  p_company_id uuid,
  p_user_id    uuid DEFAULT NULL::uuid,
  p_data       date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user    uuid := COALESCE(p_user_id, auth.uid());
  v_data    date := COALESCE(p_data, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_criados int  := 0;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Faça login' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  -- LGPD: só o PRÓPRIO dia, exceto admin (mesma regra de fn_pm_dia_fechamento / _esforco_inferido).
  IF v_user IS DISTINCT FROM auth.uid() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'sugerir_esforco_so_proprio_dia';
  END IF;

  WITH RECURSIVE ev AS (
    -- comentário escrito pela pessoa no job
    SELECT c.job_id, c.criado_em AS ts
      FROM public.agency_job_comentarios c
     WHERE c.company_id = p_company_id AND c.autor_id = v_user
       AND c.excluido_em IS NULL AND c.job_id IS NOT NULL
       AND (c.criado_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data
    UNION ALL
    -- troca de etapa/status do job feita pela pessoa
    SELECT h.job_id, h.mudou_em
      FROM public.agency_job_status_hist h
     WHERE h.company_id = p_company_id AND h.mudou_por = v_user
       AND h.job_id IS NOT NULL
       AND (h.mudou_em AT TIME ZONE 'America/Sao_Paulo')::date = v_data
  ),
  ord AS (
    -- novo bloco quando o intervalo desde a ação anterior (mesmo job) passa de 30 min
    SELECT job_id, ts,
           CASE WHEN LAG(ts) OVER (PARTITION BY job_id ORDER BY ts) IS NULL
                 OR EXTRACT(EPOCH FROM (ts - LAG(ts) OVER (PARTITION BY job_id ORDER BY ts)))/60.0 > 30
                THEN 1 ELSE 0 END AS novo
      FROM ev
  ),
  grp AS (
    SELECT job_id, ts, SUM(novo) OVER (PARTITION BY job_id ORDER BY ts) AS bloco
      FROM ord
  ),
  blocos AS (
    -- início = 1ª ação − 10 min (preparo), fim = última ação
    SELECT job_id, bloco,
           MIN(ts) - interval '10 minutes' AS inicio,
           MAX(ts)                         AS fim,
           COUNT(*)                        AS eventos
      FROM grp
     GROUP BY job_id, bloco
  ),
  -- (3a) só mantém o bloco se NÃO há apontamento existente da pessoa em QUALQUER job sobrepondo o intervalo
  --      (manual/confirmada/conector OU sugestão de uma execução anterior → idempotência). "Qualquer job":
  --      removido o filtro t.job_id = b.job_id — se a pessoa já tem hora naquele relógio, não sugere de novo.
  cand AS (
    SELECT b.job_id, b.inicio, b.fim, b.eventos
      FROM blocos b
     WHERE b.job_id IS NOT NULL
       AND b.fim > b.inicio
       AND NOT EXISTS (
         SELECT 1 FROM public.agency_timesheet t
          WHERE t.company_id = p_company_id AND t.user_id = v_user
            AND t.excluido_em IS NULL
            AND COALESCE(t.inicio_em, t.created_at)           < b.fim
            AND COALESCE(t.fim_em, t.inicio_em, t.created_at) > b.inicio
       )
  ),
  -- ordena os blocos candidatos (de jobs diferentes) por início de relógio
  seq AS (
    SELECT c.job_id, c.inicio, c.fim, c.eventos,
           row_number() OVER (ORDER BY c.inicio, c.fim, c.job_id) AS rn
      FROM cand c
  ),
  -- (3b) varredura greedy: corta o início de cada bloco para o fim do último já colocado, de modo que
  --      os blocos sugeridos NUNCA se sobreponham entre si (sem hora em dobro entre jobs na mesma faixa).
  walk AS (
    SELECT rn, job_id, eventos, inicio, fim,
           inicio AS eff_inicio,
           fim    AS run_max
      FROM seq
     WHERE rn = 1
    UNION ALL
    SELECT s.rn, s.job_id, s.eventos, s.inicio, s.fim,
           GREATEST(s.inicio, w.run_max) AS eff_inicio,
           GREATEST(w.run_max, s.fim)    AS run_max
      FROM walk w
      JOIN seq s ON s.rn = w.rn + 1
  ),
  ins AS (
    INSERT INTO public.agency_timesheet
      (company_id, job_id, user_id, data, horas, descricao, inicio_em, fim_em, origem, confianca)
    SELECT p_company_id, w.job_id, v_user, v_data,
           round(EXTRACT(EPOCH FROM (w.fim - w.eff_inicio))/3600.0, 2),
           'Sugerido pelas ações no sistema (' || w.eventos || ')',
           w.eff_inicio, w.fim, 'sistema', 'baixa'
      FROM walk w
     -- bloco totalmente consumido pelo anterior (ou curto demais) não vira linha
     WHERE round(EXTRACT(EPOCH FROM (w.fim - w.eff_inicio))/3600.0, 2) >= 0.01
    RETURNING 1
  )
  SELECT count(*) INTO v_criados FROM ins;

  RETURN jsonb_build_object(
    'ok',                true,
    'company_id',        p_company_id,
    'user_id',           v_user,
    'data',              v_data,
    'sugestoes_criadas', v_criados
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_dia_sugerir_esforco(uuid, uuid, date) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_dia_sugerir_esforco(uuid, uuid, date) TO authenticated;

COMMENT ON FUNCTION public.fn_pm_dia_sugerir_esforco(uuid, uuid, date) IS
  'P&M Relógio fatia A2: agrupa as ações da pessoa no sistema (comentário, troca de etapa) em blocos (gap > 30 min = novo bloco; início = 1ª ação − 10 min, fim = última) e PERSISTE cada bloco em agency_timesheet com origem ''sistema'' e confiança ''baixa''. Dedup contra apontamento já existente em QUALQUER job no intervalo e os blocos sugeridos não se sobrepõem entre si (varredura greedy por início) — o total do dia nunca passa do tempo de relógio. Idempotente. Rodar sob demanda na abertura do Seu dia.';
