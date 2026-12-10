-- P&M · tela Propostas (/dashboard/pm/propostas) · req 3b85b6cb (a) — FOLLOW-UP AUTOMÁTICO
--
-- Hoje o lembrete de follow-up só existe no canal 'manual' (fn_pm_proposta_lembrete_registrar, "Lembrar agora").
-- A fatia anterior (20261209154045) só LÊ as propostas paradas (fn_pm_proposta_lembrete_followup) sem gravar nada.
-- Esta fatia FECHA a parte (a) do requisito: um REGISTRO AUTOMÁTICO do follow-up — a "rotina" grava, para toda
-- proposta ENVIADA e ainda SEM ACEITE que passou de N dias parada, um lembrete com canal='automatico', que aparece
-- no mesmo histórico (fn_pm_proposta_lembrete_historico já devolve o canal). Sem envio pago: o registro é só o rastro
-- honesto de que o sistema sinalizou o atraso (RD-42); o envio real continua pelo canal do próprio cliente.
--
-- Sem cron novo pelo banco (sem OK do CEO): a rotina usa o MESMO mecanismo das outras rotinas de leitura da P&M —
-- é disparada pela tela de Propostas quando o gestor a abre (via RPC), de forma IDEMPOTENTE: um único lembrete
-- automático por proposta em cada ciclo de "enviada" (não duplica a cada abertura). Aditiva, guarda por empresa,
-- REVOKE anon/PUBLIC.

CREATE OR REPLACE FUNCTION public.fn_pm_proposta_lembrete_followup_registrar(
  p_company_id uuid,
  p_dias       integer DEFAULT 5
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ref  date    := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_dias integer := GREATEST(COALESCE(p_dias, 5), 0);
  v_ins  integer := 0;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- membro da empresa (fail-closed); mesma guarda das demais RPCs de proposta
  PERFORM public.fn_agency_assert(p_company_id);

  WITH alvo AS (
    SELECT p.id,
           COALESCE(p.data_envio, p.created_at) AS parada_desde
    FROM public.agency_propostas p
    WHERE p.company_id = p_company_id
      AND p.status = 'enviada'
      AND p.aceite_em IS NULL
      AND p.deleted_at IS NULL
      -- passou do limite configurado (N dias) sem decisão do cliente
      AND GREATEST(0, (v_ref - COALESCE(p.data_envio, p.created_at)::date)) >= v_dias
      -- idempotência: só se ainda NÃO há um lembrete automático neste ciclo de envio
      AND NOT EXISTS (
        SELECT 1
        FROM public.agency_proposta_lembrete l
        WHERE l.company_id = p_company_id
          AND l.proposta_id = p.id
          AND l.canal = 'automatico'
          AND l.criado_em >= COALESCE(p.data_envio, p.created_at)
      )
  ), ins AS (
    INSERT INTO public.agency_proposta_lembrete (company_id, proposta_id, canal, observacao, criado_por)
    SELECT p_company_id,
           a.id,
           'automatico',
           'Follow-up automático: proposta enviada sem resposta do cliente há ' || v_dias || ' dias ou mais.',
           NULL  -- registro do sistema; sem autor humano
    FROM alvo a
    RETURNING 1
  )
  SELECT count(*) INTO v_ins FROM ins;

  RETURN jsonb_build_object('ok', true, 'dias_limite', v_dias, 'registrados', v_ins);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_proposta_lembrete_followup_registrar(uuid, integer) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_proposta_lembrete_followup_registrar(uuid, integer) TO authenticated;

-- Ajuda RD-95 do novo rastro "Follow-up automático" no histórico de follow-ups da proposta.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/propostas', 'pm', 'publicado'
FROM (VALUES
 ('pm.propostas.lembrete_automatico', 'Propostas · Follow-up', 'Follow-up automático',
  'Indicador de leitura: não se preenche. O sistema registra sozinho, no histórico de follow-ups, quando uma proposta enviada passa do prazo (padrão 5 dias) sem o cliente aceitar.',
  'Deixa o rastro honesto de que a proposta ficou parada além do prazo, junto com os follow-ups manuais que você fez ("Lembrar agora"), sem nenhum envio automático pago (RD-42) — o envio ao cliente continua pelo seu próprio canal.',
  'Uma proposta enviada há 6 dias e ainda sem aceite ganha, ao abrir a tela, uma linha "Follow-up automático: proposta enviada sem resposta do cliente há 5 dias ou mais".',
  'Achar que o cliente foi avisado: o registro automático é só um lembrete interno; quem cobra a resposta é o gestor.',
  31)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
