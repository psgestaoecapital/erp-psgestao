-- P&M · tela 124 (follow-up) · req 3b85b6cb · fatia 2b (banco · "lembrar agora" + histórico).
-- Completa o estado honesto do follow-up: além de VER a proposta enviada parada (fn_pm_proposta_lembrete_followup),
-- o gestor registra que fez o follow-up ("lembrar agora") e vê o HISTÓRICO desses registros. Sem envio pago
-- (RD-42): é só o registro manual de que a cobrança de resposta foi feita, com data e quem fez.
--
-- SEGURANÇA: RLS por company_id, REVOKE anon/PUBLIC, guarda de empresa (fn_agency_assert) nas RPCs.
-- Tabela ADITIVA; escrita só via RPC SECURITY DEFINER (nunca direto). Idempotente (IF NOT EXISTS / OR REPLACE).

CREATE TABLE IF NOT EXISTS public.agency_proposta_lembrete (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL,
  proposta_id   uuid NOT NULL,
  canal         text NOT NULL DEFAULT 'manual',
  observacao    text,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agency_proposta_lembrete_company_prop
  ON public.agency_proposta_lembrete (company_id, proposta_id, criado_em DESC);

ALTER TABLE public.agency_proposta_lembrete ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_proposta_lembrete FROM anon;
REVOKE ALL ON public.agency_proposta_lembrete FROM PUBLIC;
GRANT SELECT ON public.agency_proposta_lembrete TO authenticated;

DROP POLICY IF EXISTS agency_proposta_lembrete_sel ON public.agency_proposta_lembrete;
CREATE POLICY agency_proposta_lembrete_sel ON public.agency_proposta_lembrete
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- Registra um follow-up manual numa proposta enviada e ainda não aceita (write)
CREATE OR REPLACE FUNCTION public.fn_pm_proposta_lembrete_registrar(
  p_company_id uuid,
  p_proposta_id uuid,
  p_observacao text DEFAULT NULL
) RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id  uuid;
  v_em  timestamptz;
BEGIN
  IF p_company_id IS NULL OR p_proposta_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_obrigatorios');
  END IF;

  PERFORM public.fn_agency_assert(p_company_id);  -- membro da empresa (fail-closed)

  -- a proposta tem de ser desta empresa, enviada, ainda sem aceite e não excluída
  IF NOT EXISTS (
    SELECT 1 FROM public.agency_propostas p
     WHERE p.id = p_proposta_id
       AND p.company_id = p_company_id
       AND p.status = 'enviada'
       AND p.aceite_em IS NULL
       AND p.deleted_at IS NULL
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'proposta_invalida_ou_nao_pendente');
  END IF;

  INSERT INTO public.agency_proposta_lembrete (company_id, proposta_id, canal, observacao, criado_por)
  VALUES (p_company_id, p_proposta_id, 'manual', NULLIF(btrim(COALESCE(p_observacao, '')), ''), v_uid)
  RETURNING id, criado_em INTO v_id, v_em;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado_em', v_em);
END;
$function$;

-- Histórico dos follow-ups de uma proposta (read)
CREATE OR REPLACE FUNCTION public.fn_pm_proposta_lembrete_historico(
  p_company_id uuid,
  p_proposta_id uuid
) RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL OR p_proposta_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_obrigatorios');
  END IF;

  PERFORM public.fn_agency_assert(p_company_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',         l.id,
    'criado_em',  l.criado_em,
    'canal',      l.canal,
    'observacao', l.observacao
  ) ORDER BY l.criado_em DESC), '[]'::jsonb) INTO v_rows
  FROM public.agency_proposta_lembrete l
  WHERE l.company_id = p_company_id AND l.proposta_id = p_proposta_id;

  RETURN jsonb_build_object('ok', true, 'lembretes', v_rows);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_proposta_lembrete_registrar(uuid, uuid, text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_proposta_lembrete_historico(uuid, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_proposta_lembrete_registrar(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pm_proposta_lembrete_historico(uuid, uuid) TO authenticated;

-- Ajuda RD-95 da ação "Lembrar agora" / histórico de follow-up.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/propostas', 'pm', 'publicado'
FROM (VALUES
 ('pm.propostas.lembrar_agora', 'Propostas · Follow-up', 'Lembrar agora',
  'Botão de ação: registra que você fez o follow-up da proposta (cobrou uma resposta do cliente). Sem envio automático — o contato com o cliente é feito por você.',
  'Guarda o histórico de quando e quantas vezes você cobrou a resposta de cada proposta enviada, para a equipe não perder o acompanhamento nem cobrar duas vezes sem saber.',
  'Depois de ligar para o cliente, clique em "Lembrar agora": fica registrado "follow-up feito em 09/12".',
  'Achar que o botão envia e-mail/WhatsApp ao cliente: ele só registra o follow-up que você fez (RD-42).',
  31)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
