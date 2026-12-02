-- P&M · tela 16 · cobrança por etapa: o estorno cancela o título na Gestão Empresarial
-- (ou recusa com o motivo quando o título já foi recebido).
--
-- Antes: fn_agency_cobranca_etapa_estornar só marcava a cobrança como 'estornada' na P&M
-- e deixava o título a receber vivo na GE — dinheiro fantasma/em dobro (AJUSTES do revisor #7257).
-- Agora (fronteira financeira):
--   - título ainda sem baixa  -> chama a canônica da GE fn_receber_cancelar(receber_id, motivo)
--     e só então estorna a cobrança na P&M;
--   - título já recebido (baixa viva em erp_receber_baixa, ou status pago/parcial)
--     -> RECUSA: estorne a baixa na GE primeiro;
--   - cobrança sem receber_id (sem módulo GE / título não emitido) -> estorna só na P&M, como antes.
-- Aditiva: apenas CREATE OR REPLACE + UPDATE de uma chave de ajuda existente. Não toca dado de cliente.

CREATE OR REPLACE FUNCTION public.fn_agency_cobranca_etapa_estornar(p_id uuid, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid        uuid := auth.uid();
  v_company    uuid;
  v_status     text;
  v_receber_id uuid;
  v_rec_status text;
  v_tem_baixa  boolean := false;
  v_cancel     jsonb;
BEGIN
  SELECT company_id, status, receber_id
    INTO v_company, v_status, v_receber_id
    FROM public.agency_cobranca_etapa WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'cobranca_nao_encontrada'); END IF;
  PERFORM public.fn_agency_assert(v_company);
  IF v_status = 'estornada' THEN RETURN jsonb_build_object('ok', true, 'id', p_id, 'ja_estornada', true); END IF;

  -- Fronteira financeira: quando a GE emitiu o título, o cancelamento passa pela própria GE.
  IF v_receber_id IS NOT NULL THEN
    SELECT r.status INTO v_rec_status
      FROM public.erp_receber r
     WHERE r.id = v_receber_id AND r.deleted_at IS NULL;

    SELECT EXISTS (
      SELECT 1 FROM public.erp_receber_baixa b
       WHERE b.receber_id = v_receber_id AND b.deleted_at IS NULL
    ) INTO v_tem_baixa;

    -- título já recebido (tem baixa viva, ou já está pago/parcial): não estorna aqui
    IF v_tem_baixa OR v_rec_status IN ('pago', 'parcial') THEN
      RETURN jsonb_build_object(
        'ok', false,
        'erro', 'titulo_ja_recebido',
        'mensagem', 'O título já foi recebido na Gestão Empresarial; estorne a baixa lá antes de estornar a cobrança.');
    END IF;

    -- título ainda sem baixa e não cancelado: cancela pela função canônica da GE
    IF COALESCE(v_rec_status, '') <> 'cancelado' THEN
      v_cancel := public.fn_receber_cancelar(
        v_receber_id,
        COALESCE(NULLIF(btrim(p_motivo), ''), 'Estorno da cobrança por etapa (P&M)'));
      IF NOT COALESCE((v_cancel->>'sucesso')::boolean, false) THEN
        RETURN jsonb_build_object(
          'ok', false,
          'erro', 'falha_cancelar_ge',
          'mensagem', 'Não foi possível cancelar o título na Gestão Empresarial: '
                       || COALESCE(v_cancel->>'erro', 'erro desconhecido'));
      END IF;
    END IF;
  END IF;

  UPDATE public.agency_cobranca_etapa
     SET status = 'estornada', estornado_em = now(), estornado_por = v_uid,
         motivo_estorno = NULLIF(btrim(p_motivo), ''), atualizado_em = now()
   WHERE id = p_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_company, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_cobranca_etapa', p_id::text, 'cobranca_etapa_estornar', NULL,
            jsonb_build_object('motivo', NULLIF(btrim(p_motivo), ''),
                               'receber_id', v_receber_id,
                               'ge_cancelado', (v_receber_id IS NOT NULL)));
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', p_id, 'receber_id', v_receber_id,
                            'ge_cancelado', (v_receber_id IS NOT NULL));
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_cobranca_etapa_estornar(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_cobranca_etapa_estornar(uuid, text) TO authenticated;

-- Ajuda RD-95: o estorno agora trata a GE sozinho — o texto não manda mais "cancele também na GE".
UPDATE public.erp_ajuda_campo
   SET para_que_serve = 'Mantém o histórico (livro imutável, RD-98) e, quando o título já foi emitido na Gestão Empresarial, cancela esse título na própria GE pelo caminho canônico.',
       erro_comum = 'Se o título já foi recebido na Gestão Empresarial, o estorno é recusado: estorne a baixa na GE primeiro e tente de novo.',
       versao = COALESCE(versao, 1) + 1,
       atualizado_em = now()
 WHERE chave = 'pm.cobranca.etapa_acao_estornar';
