-- P&M · tela 135 "Meu dia" · item (6) — confirmação do dia com CONSENTIMENTO VERSIONADO (LGPD).
-- O "relógio automático" estima as horas da pessoa pelo que ela fez no sistema (comentário, troca de etapa,
-- cronômetro). Isso é tratamento de dado comportamental da própria pessoa: a base legal é CONSENTIMENTO e o
-- consentimento tem de ser VERSIONADO (muda a política → re-consente). Esta migration é a base de banco:
--   1) nova finalidade de tratamento 'pm_relogio_automatico' (catálogo global, aditivo e idempotente);
--   2) fn_pm_relogio_consentimento_status(): lê o status do consentimento do PRÓPRIO usuário (LGPD, titular)
--      na versão vigente da política — usado pela tela para pedir/gravar o consentimento ao confirmar o dia;
--   3) ajuda "?" (RD-95) do controle de consentimento no Meu dia.
-- O registro do consentimento reaproveita fn_lgpd_registrar_consentimento (já valida titular + finalidade ativa
-- + grava versao_termos em lgpd_consentimentos_granulares). Nada aqui toca dado de cliente nem política existente.

-- 1) Finalidade de tratamento (reference catalog; sem company_id, sem RLS). Idempotente.
INSERT INTO public.lgpd_finalidades_tratamento
  (id, nome, descricao, base_legal_id, modulo_relacionado, retencao_dias, exige_consentimento_explicito, ativo)
VALUES
  ('pm_relogio_automatico',
   'Relogio automatico do Meu dia (P&M)',
   'Estimar as horas de trabalho da propria pessoa a partir das acoes dela no sistema (comentarios, trocas de etapa, cronometro), para o fechamento do dia em 1 toque. Dado comportamental do titular, com consentimento versionado.',
   'consentimento',
   'pm',
   1825,
   true,
   true)
ON CONFLICT (id) DO NOTHING;

-- 2) Status do consentimento versionado do PRÓPRIO usuário para o relógio automático.
--    Versão = privacidade_versao vigente (lgpd_versao_vigente). Sem política vigente → FAIL-CLOSED (exige, não consentido).
--    Só lê o consentimento do auth.uid() (LGPD: titular). STABLE/SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.fn_pm_relogio_consentimento_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_versao    text;
  v_consentido boolean;
  v_data      timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_sessao');
  END IF;

  SELECT privacidade_versao INTO v_versao FROM public.lgpd_versao_vigente WHERE id LIMIT 1;

  -- Sem política vigente parametrizada: FAIL-CLOSED (LGPD, AJUSTE gilberto-revisor). Sem versão da política não há
  -- base legal versionada para o tratamento comportamental, então o relógio automático NÃO pode ser usado: exige
  -- consentimento e não libera (consentido=false). A tela mostra o estado honesto e não estima horas sem base legal.
  IF v_versao IS NULL THEN
    RETURN jsonb_build_object(
      'ok', true, 'finalidade', 'pm_relogio_automatico',
      'versao_vigente', NULL, 'exige', true, 'consentido', false,
      'motivo', 'sem_versao_vigente', 'data_consentimento', NULL);
  END IF;

  SELECT g.consentido, g.data_consentimento
    INTO v_consentido, v_data
    FROM public.lgpd_consentimentos_granulares g
   WHERE g.user_id = v_uid
     AND g.finalidade_id = 'pm_relogio_automatico'
     AND g.versao_termos = v_versao
     AND g.data_revogacao IS NULL
   ORDER BY g.data_consentimento DESC NULLS LAST, g.criado_em DESC
   LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'finalidade', 'pm_relogio_automatico',
    'versao_vigente', v_versao,
    'exige', true,
    'consentido', COALESCE(v_consentido, false),
    'data_consentimento', v_data);
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_relogio_consentimento_status() FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_relogio_consentimento_status() TO authenticated;

-- 3) Ajuda "?" (RD-95) do controle de consentimento no Meu dia. Idempotente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('pm.dia.consentimento',
   '/dashboard/pm/meu-dia',
   'Meu dia',
   'Uso das minhas ações para estimar horas',
   'Marque para autorizar que suas ações no sistema (comentários, trocas de etapa, cronômetro) sejam usadas para estimar suas horas do dia. É o seu consentimento, só você marca ou revoga.',
   'Dá base legal (consentimento, LGPD) ao relógio automático do Meu dia. Fica registrado com a versão da política vigente; se a política mudar, o consentimento é pedido de novo.',
   'Antes de confirmar o dia pela primeira vez, marque a autorização e confirme.',
   'Achar que é obrigatório: é opcional e revogável; sem o consentimento você segue lançando horas à mão e pelo cronômetro.',
   'pm', 964)
ON CONFLICT (chave) DO NOTHING;
