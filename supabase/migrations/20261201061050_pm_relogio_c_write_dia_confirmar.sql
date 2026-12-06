-- P&M · Relógio automático · fatia C (WRITE): confirmar o dia montado pelo sistema em 1 toque.
-- O sistema já MONTA o dia (fn_pm_dia_fechamento, fatia C leitura, já em produção): para cada job em que a pessoa
-- agiu, mostra as horas sugeridas (lançadas à mão, se houver, senão as inferidas pela atividade no sistema).
-- Esta função PERSISTE esse dia: grava em agency_timesheet as horas que o sistema inferiu e a pessoa ainda não lançou,
-- marcando origem='confirmada' (a pessoa viu e confirmou) e confianca='alta'. Nunca sobrescreve hora lançada à mão.
-- Aditiva (cria função nova), idempotente (não duplica a confirmação do mesmo job/dia) e escopada por company_id.
--
-- ## Base legal (LGPD)
-- Base: execução de contrato de trabalho/prestação e legítimo interesse do empregador em medir o tempo dedicado a cada
-- job para apurar custo e rentabilidade (art. 7º, V e IX, Lei 13.709/2018). A medição é SEM captura de tela, teclas ou
-- conteúdo: parte só de eventos que a própria pessoa já gerou no sistema (comentários, mudanças de situação do job,
-- lançamentos). O princípio da minimização é respeitado — nenhum dado novo é coletado aqui. Transparência e controle do
-- titular: a pessoa VÊ o dia montado antes de gravar e só é persistido quando ELA confirma (origem='confirmada'); cada
-- pessoa só confirma o PRÓPRIO dia (fn_pm_dia_fechamento usa auth.uid()), e pode excluir qualquer lançamento depois
-- (fn_pm_timesheet_excluir, soft-delete rastreável). Nenhum dado pessoal sai da empresa.

CREATE OR REPLACE FUNCTION public.fn_pm_dia_confirmar(
  p_company_id uuid,
  p_data date DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user    uuid := auth.uid();
  v_data    date := COALESCE(p_data, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_fim     timestamptz := ((v_data::timestamp + interval '18 hours') AT TIME ZONE 'America/Sao_Paulo');
  v_fech    jsonb;
  v_rec     record;
  v_criados int := 0;
  v_horas   numeric := 0;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Faça login' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  -- LGPD: só o PRÓPRIO dia. fn_pm_dia_fechamento recebe v_user = auth.uid() e já recusa dia de terceiro (não-admin).
  v_fech := public.fn_pm_dia_fechamento(p_company_id, v_user, v_data);

  FOR v_rec IN
    SELECT (e->>'job_id')::uuid                        AS job_id,
           COALESCE((e->>'horas_sugerida')::numeric, 0) AS horas,
           COALESCE((e->>'ja_lancado')::boolean, false) AS ja_lancado
      FROM jsonb_array_elements(COALESCE(v_fech->'jobs', '[]'::jsonb)) e
  LOOP
    -- Grava só o que o sistema inferiu e a pessoa ainda NÃO lançou: nunca toca hora lançada à mão (ja_lancado).
    CONTINUE WHEN v_rec.ja_lancado OR v_rec.horas <= 0 OR v_rec.job_id IS NULL;

    -- Idempotência: se já existe uma confirmação viva para este job/dia, não duplica (re-confirmar é inócuo).
    IF EXISTS (
      SELECT 1 FROM public.agency_timesheet t
       WHERE t.company_id = p_company_id
         AND t.user_id    = v_user
         AND t.data       = v_data
         AND t.job_id     = v_rec.job_id
         AND t.origem     = 'confirmada'
         AND t.excluido_em IS NULL
    ) THEN
      CONTINUE;
    END IF;

    -- custo_hora é preenchido pelo trigger BEFORE INSERT (fn__agency_timesheet_custo_auto) a partir do custo da equipe.
    -- inicio_em/fim_em preenchidos (fim_em NOT NULL) para a linha ser uma entrada CONCLUÍDA, não um cronômetro aberto
    -- (índice único ux_agency_timesheet_timer_ativo é só p/ timer aberto: fim_em IS NULL).
    INSERT INTO public.agency_timesheet
      (company_id, job_id, user_id, data, horas, descricao, origem, confianca, inicio_em, fim_em)
    VALUES
      (p_company_id, v_rec.job_id, v_user, v_data, round(v_rec.horas, 2),
       'Dia confirmado (relógio automático)', 'confirmada', 'alta',
       v_fim - (round(v_rec.horas, 2) * interval '1 hour'), v_fim);

    v_criados := v_criados + 1;
    v_horas   := v_horas + round(v_rec.horas, 2);
  END LOOP;

  RETURN jsonb_build_object(
    'ok',                true,
    'data',              v_data,
    'jobs_confirmados',  v_criados,
    'horas_confirmadas', round(v_horas, 2)
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_dia_confirmar(uuid, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_dia_confirmar(uuid, date) TO authenticated;

-- RD-95 · "?" do bloco "Fechar o dia" da tela de Apontamento (tela 135).
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status, atualizado_em, criado_em)
VALUES (
  'pm.apontamento.fechar_dia',
  '/dashboard/pm/apontamento-horas',
  'Apontamento',
  'Fechar o dia',
  'Nada a digitar: o sistema MONTA o seu dia pelos jobs em que você agiu hoje (comentários, mudanças de situação, lançamentos) e sugere as horas de cada um. Você confere e clica em "Confirmar o dia" — as horas sugeridas que você ainda não tinha lançado entram de uma vez, marcadas como confirmadas por você.',
  'Tirar o atrito de lançar hora a hora: no fim do dia o sistema já sabe onde você trabalhou e quanto, e um toque transforma isso em apontamento real — alimentando custo, margem e rentabilidade sem você digitar.',
  'Ex.: o dia mostra "Job 142 · 2,5 h (inferido)" e "Job 150 · 1 h (inferido)". Ao confirmar, os dois viram lançamentos com origem "confirmada". O que você já tinha lançado à mão fica como está — não é duplicado.',
  'Achar que vai sobrescrever o que já lançou: não acontece — só entram os jobs ainda sem hora lançada. Confirmar de novo no mesmo dia também não duplica. Se um número veio errado, exclua o lançamento (coluna Ações); a exclusão fica registrada.',
  'pm',
  20,
  1,
  'publicado',
  now(),
  now()
)
ON CONFLICT (chave) DO NOTHING;
