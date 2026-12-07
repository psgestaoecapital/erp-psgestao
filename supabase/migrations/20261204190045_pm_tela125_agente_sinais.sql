-- P&M · tela 125 "Assistente e agentes de IA operacionais" · trilha 4 — req 89bbb968 (bloco/regra).
-- Requisito: "Agentes que sinalizam timesheet incompleto, fatura sem dado e orçamento em risco."
--
-- Esta é a PR de BANCO (o motor de detecção). A tela (/dashboard/pm/bot) entra numa PR de front
-- separada, lendo esta função — padrão "banco numa PR, tela em outra" (Eng. Chefe 29/11).
--
-- O "agente" aqui é REGRA sobre o dado da PRÓPRIA empresa (não IA externa, sem custo, sem Cofre):
--   1. Timesheet incompleto: apontamentos recentes (janela em dias) sem horas ou sem job.
--   2. Fatura sem dado: cobranças lançadas (não estornadas) sem cliente ou sem valor.
--   3. Orçamento em risco: jobs ativos com horas realizadas já em 90%+ das horas estimadas (e quantos
--      já estouraram 100%).
-- Cada sinal devolve o total e uma amostra (até 5) para o painel levar o usuário ao ponto de corrigir.
--
-- 100% aditiva (RD-38): cria só a função nova e as chaves de ajuda; não toca tabela nem linha
-- existente. Leitura pura (STABLE). Escopo por company_id (mesmo guard das demais fn_pm_* de leitura).
-- SECURITY DEFINER com REVOKE de anon/PUBLIC (check-fn-guards). Semeia o "?" (RD-95). Code: auditor_pdca_2.

CREATE OR REPLACE FUNCTION public.fn_pm_agente_sinais(
  p_company_id    uuid,
  p_dias_timesheet int DEFAULT 14
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_eu    uuid := auth.uid();
  v_dias  int  := GREATEST(COALESCE(p_dias_timesheet, 14), 1);
  v_desde date := current_date - v_dias;

  v_ts_total   int;   v_ts_amostra   jsonb;
  v_fat_total  int;   v_fat_amostra  jsonb;
  v_orc_total  int;   v_orc_estour   int;   v_orc_amostra jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Informe a empresa (company_id).' USING ERRCODE = '22023';
  END IF;

  -- Guarda de empresa (fail-closed): usuário logado só vê a própria empresa.
  IF v_eu IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- 1) TIMESHEET INCOMPLETO: apontamento recente sem horas ou sem job.
  SELECT count(*),
         COALESCE((SELECT jsonb_agg(z) FROM (
            SELECT jsonb_build_object(
                     'id', t.id, 'user_id', t.user_id, 'data', t.data,
                     'motivo', CASE WHEN t.job_id IS NULL THEN 'sem job'
                                    ELSE 'sem horas' END) AS z
              FROM public.agency_timesheet t
             WHERE t.company_id = p_company_id AND t.excluido_em IS NULL
               AND t.data >= v_desde
               AND (t.horas IS NULL OR t.horas = 0 OR t.job_id IS NULL)
             ORDER BY t.data DESC, t.id
             LIMIT 5) s), '[]'::jsonb)
    INTO v_ts_total, v_ts_amostra
  FROM public.agency_timesheet t
 WHERE t.company_id = p_company_id AND t.excluido_em IS NULL
   AND t.data >= v_desde
   AND (t.horas IS NULL OR t.horas = 0 OR t.job_id IS NULL);

  -- 2) FATURA SEM DADO: cobrança lançada (não estornada) sem cliente ou sem valor.
  SELECT count(*),
         COALESCE((SELECT jsonb_agg(x) FROM (
            SELECT jsonb_build_object(
                     'id', l.id, 'competencia', l.competencia, 'status', l.status,
                     'motivo', CASE WHEN l.cliente_id IS NULL THEN 'sem cliente'
                                    ELSE 'sem valor' END) AS x
              FROM public.agency_cobranca_lancamento l
             WHERE l.company_id = p_company_id AND l.estornado_em IS NULL
               AND (l.cliente_id IS NULL OR l.valor IS NULL OR l.valor = 0)
             ORDER BY l.competencia DESC NULLS LAST, l.id
             LIMIT 5) s), '[]'::jsonb)
    INTO v_fat_total, v_fat_amostra
  FROM public.agency_cobranca_lancamento l
 WHERE l.company_id = p_company_id AND l.estornado_em IS NULL
   AND (l.cliente_id IS NULL OR l.valor IS NULL OR l.valor = 0);

  -- 3) ORÇAMENTO EM RISCO: job ativo com horas realizadas >= 90% das estimadas.
  SELECT count(*),
         count(*) FILTER (WHERE j.horas_realizadas >= j.horas_estimadas),
         COALESCE((SELECT jsonb_agg(y) FROM (
            SELECT jsonb_build_object(
                     'job_id', j2.id, 'numero', j2.numero, 'titulo', j2.titulo,
                     'horas_estimadas', j2.horas_estimadas, 'horas_realizadas', j2.horas_realizadas,
                     'pct', round((j2.horas_realizadas / NULLIF(j2.horas_estimadas, 0)) * 100)) AS y
              FROM public.agency_jobs j2
             WHERE j2.company_id = p_company_id AND j2.excluido_em IS NULL
               AND j2.status NOT IN ('concluida','publicado','cancelada','arquivada')
               AND j2.horas_estimadas > 0
               AND j2.horas_realizadas >= j2.horas_estimadas * 0.9
             ORDER BY (j2.horas_realizadas / NULLIF(j2.horas_estimadas, 0)) DESC, j2.id
             LIMIT 5) s), '[]'::jsonb)
    INTO v_orc_total, v_orc_estour, v_orc_amostra
  FROM public.agency_jobs j
 WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
   AND j.status NOT IN ('concluida','publicado','cancelada','arquivada')
   AND j.horas_estimadas > 0
   AND j.horas_realizadas >= j.horas_estimadas * 0.9;

  RETURN jsonb_build_object(
    'ok',          true,
    'company_id',  p_company_id,
    'gerado_em',   now(),
    'dias_timesheet', v_dias,
    'timesheet_incompleto', jsonb_build_object('total', COALESCE(v_ts_total,0),  'amostra', v_ts_amostra),
    'fatura_sem_dado',      jsonb_build_object('total', COALESCE(v_fat_total,0), 'amostra', v_fat_amostra),
    'orcamento_em_risco',   jsonb_build_object('total', COALESCE(v_orc_total,0),
                                               'estourado', COALESCE(v_orc_estour,0),
                                               'amostra', v_orc_amostra)
  );
END
$function$;

-- Guarda estática (check-fn-guards): SECURITY DEFINER exige REVOKE explícito de anon/PUBLIC no ledger.
REVOKE ALL ON FUNCTION public.fn_pm_agente_sinais(uuid, int) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_agente_sinais(uuid, int) TO authenticated, service_role;

-- "?" (RD-95) do painel de sinais da tela 125. Chaves semeadas aqui para a fatia de UI entrar front-only.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.bot.sinais_painel', '/dashboard/pm/bot', 'Agentes operacionais', 'Sinais dos agentes',
   'Não se preenche: é calculado. Os agentes varrem os dados da sua agência e apontam o que precisa de atenção agora.',
   'Mostra, sem você procurar, onde o trabalho está incompleto, a cobrança está sem dado e o orçamento está em risco — para você agir antes de virar problema.',
   'Timesheet incompleto: 0 · Fatura sem dado: 0 · Orçamento em risco: 5',
   'Esperar que ele faça a correção sozinho: o agente só aponta e leva você ao lugar certo; a decisão é sua.',
   'pm', 20, 1, 'publicado'),
  ('pm.bot.sinal_timesheet', '/dashboard/pm/bot', 'Agentes operacionais', 'Timesheet incompleto',
   'Não se preenche: é a contagem de apontamentos recentes sem horas ou sem job vinculado.',
   'Hora lançada sem horas ou sem job não vira custo nem produtividade: o agente aponta para você completar.',
   '2 apontamentos sem horas nos últimos 14 dias',
   'Ignorar apontamento sem job: ele não entra no custo do job nem na margem.',
   'pm', 21, 1, 'publicado'),
  ('pm.bot.sinal_fatura', '/dashboard/pm/bot', 'Agentes operacionais', 'Fatura sem dado',
   'Não se preenche: é a contagem de cobranças lançadas (não estornadas) sem cliente ou sem valor.',
   'Cobrança sem cliente ou sem valor trava o faturamento: o agente aponta para você completar antes de enviar.',
   '1 cobrança sem cliente',
   'Confundir com cobrança estornada: a estornada não entra; só as abertas sem dado.',
   'pm', 22, 1, 'publicado'),
  ('pm.bot.sinal_orcamento', '/dashboard/pm/bot', 'Agentes operacionais', 'Orçamento em risco',
   'Não se preenche: é a contagem de jobs ativos cujas horas realizadas já chegaram a 90% ou mais das horas estimadas (e quantos já passaram de 100%).',
   'Antecipa o estouro de horas do job: o agente aponta enquanto ainda dá para renegociar prazo, escopo ou equipe.',
   '5 jobs em risco, 5 já estourados',
   'Olhar só os estourados: o valor do agente é avisar no 90%, antes de estourar.',
   'pm', 23, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, versao = excluded.versao, status = excluded.status;
