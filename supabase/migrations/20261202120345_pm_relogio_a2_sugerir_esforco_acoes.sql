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

  WITH ev AS (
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
  ins AS (
    INSERT INTO public.agency_timesheet
      (company_id, job_id, user_id, data, horas, descricao, inicio_em, fim_em, origem, confianca)
    SELECT p_company_id, b.job_id, v_user, v_data,
           GREATEST(round(EXTRACT(EPOCH FROM (b.fim - b.inicio))/3600.0, 2), 0.01),
           'Sugerido pelas ações no sistema (' || b.eventos || ')',
           b.inicio, b.fim, 'sistema', 'baixa'
      FROM blocos b
     WHERE b.job_id IS NOT NULL
       -- não duplica o que a pessoa já apontou no mesmo intervalo (manual/confirmada/conector) nem a
       -- própria sugestão de uma execução anterior (idempotência): sobreposição de intervalo.
       AND NOT EXISTS (
         SELECT 1 FROM public.agency_timesheet t
          WHERE t.company_id = p_company_id AND t.user_id = v_user AND t.job_id = b.job_id
            AND t.excluido_em IS NULL
            AND COALESCE(t.inicio_em, t.created_at)                 < b.fim
            AND COALESCE(t.fim_em, t.inicio_em, t.created_at)       > b.inicio
       )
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
  'P&M Relógio fatia A2: agrupa as ações da pessoa no sistema (comentário, troca de etapa) em blocos (gap > 30 min = novo bloco; início = 1ª ação − 10 min, fim = última) e PERSISTE cada bloco em agency_timesheet com origem ''sistema'' e confiança ''baixa'', sem duplicar apontamento já existente no mesmo intervalo. Idempotente. Rodar sob demanda na abertura do Seu dia.';
