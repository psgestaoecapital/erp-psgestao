-- P&M · tela 124 (follow-up) · req 3b85b6cb · fatia 2b (banco): leitura do follow-up da PROPOSTA.
-- Objetivo: estado HONESTO na lista de propostas — quais propostas foram ENVIADAS e ainda NÃO foram
-- aceitas pelo cliente, paradas há mais de N dias (N configurável pela tela). Sem envio pago (RD-42):
-- é só um indicador de leitura; o "lembrar agora"/histórico vem em fatia seguinte.
--
-- Função de LEITURA nova (aditiva), SECURITY DEFINER, com a MESMA régua de acesso de
-- fn_pm_fee_lembrete_faturar (membro da empresa ou admin, fail-closed). Lê agency_propostas
-- com status='enviada', aceite ainda NULO e não excluída; calcula os dias parada a partir do envio
-- (fallback created_at quando não houver data_envio) e marca se a validade já passou. Não escreve nada.
-- Idempotente: CREATE OR REPLACE da função NOVA + ajuda ON CONFLICT.

CREATE OR REPLACE FUNCTION public.fn_pm_proposta_lembrete_followup(p_company_id uuid, p_dias integer DEFAULT 5)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ref       date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_dias      integer := GREATEST(COALESCE(p_dias, 5), 0);
  v_propostas jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_fee_lembrete_faturar: membro da empresa ou admin (fail-closed)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH enviadas AS (
    SELECT
      p.id,
      p.numero,
      p.titulo,
      p.cliente_id,
      c.nome            AS cliente_nome,
      p.valor_final,
      p.data_envio,
      p.validade_proposta,
      -- referência honesta de "parada desde": o envio; se não houver, a criação.
      COALESCE(p.data_envio, p.created_at) AS parada_desde,
      GREATEST(0, (v_ref - COALESCE(p.data_envio, p.created_at)::date))::int AS dias_parada,
      (p.validade_proposta IS NOT NULL AND p.validade_proposta < v_ref)       AS validade_vencida
    FROM agency_propostas p
    LEFT JOIN agency_clientes c
      ON c.id = p.cliente_id AND c.company_id = p.company_id
    WHERE p.company_id = p_company_id
      AND p.status = 'enviada'
      AND p.aceite_em IS NULL
      AND p.deleted_at IS NULL
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'proposta_id',      id,
    'numero',           numero,
    'titulo',           titulo,
    'cliente_id',       cliente_id,
    'cliente_nome',     cliente_nome,
    'valor_final',      valor_final,
    'data_envio',       data_envio,
    'parada_desde',     parada_desde,
    'dias_parada',      dias_parada,
    'validade_proposta', validade_proposta,
    'validade_vencida', validade_vencida,
    -- sinaliza ao front o que já passou do limite configurado (N dias) sem decisão do cliente
    'precisa_followup', (dias_parada >= v_dias)
  ) ORDER BY dias_parada DESC, numero) , '[]'::jsonb) INTO v_propostas
  FROM enviadas;

  RETURN jsonb_build_object(
    'ok', true,
    'periodo_ref', v_ref,
    'dias_limite', v_dias,
    'propostas', v_propostas
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_proposta_lembrete_followup(uuid, integer) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_proposta_lembrete_followup(uuid, integer) TO authenticated;

-- Ajuda RD-95 do novo indicador "Aguardando o cliente" na lista de propostas.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/propostas', 'pm', 'publicado'
FROM (VALUES
 ('pm.propostas.lembrete_followup', 'Propostas · Follow-up', 'Aguardando o cliente',
  'Indicador de leitura: aparece sozinho nas propostas que você enviou e o cliente ainda não aceitou. Não se preenche — é calculado a partir do envio da proposta.',
  'Mostra, de forma honesta, há quantos dias cada proposta enviada está parada sem decisão do cliente, para o gestor decidir fazer o follow-up (cobrar uma resposta) sem depender de envio automático pago.',
  'Uma proposta enviada há 8 dias e ainda não aceita aparece como "Aguardando o cliente há 8 dias".',
  'Confundir com proposta recusada: aqui só entram as que foram enviadas e seguem sem aceite nem recusa.',
  30)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
