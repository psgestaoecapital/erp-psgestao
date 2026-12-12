-- EHS · M13 Terceiros · req 32a0eca2 "Validação e vencimentos" (fatia 1: banco).
--
-- Hoje a "validade" do documento de compliance é só POR DATA (status_validade / data_validade /
-- dias_para_vencer). Falta a VALIDAÇÃO HUMANA: alguém confere o documento enviado e o APROVA ou
-- REPROVA, com quem validou, quando e o motivo. Sem isso, um documento vencido-por-data e um
-- documento dentro da validade mas ainda não conferido ficam indistinguíveis.
--
-- Genérico (RD-108): compliance_documentos é compartilhada por M13 (prestador), M11 e saúde
-- ocupacional (funcionário); a validação vale para documento de prestador E de funcionário, em
-- toda empresa/vertical que usa o EHS. Nada é específico de uma empresa.
--
-- Aditiva (RD-94.1 c): só ADD COLUMN (idempotente) + função NOVA. Nenhuma estrutura existente é
-- alterada ou removida, nenhum dado de cliente é tocado (todas as linhas atuais ficam 'pendente').

ALTER TABLE public.compliance_documentos
  ADD COLUMN IF NOT EXISTS validacao_situacao text NOT NULL DEFAULT 'pendente'
    CHECK (validacao_situacao IN ('pendente', 'aprovado', 'reprovado')),
  ADD COLUMN IF NOT EXISTS validado_por uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS validado_em timestamptz,
  ADD COLUMN IF NOT EXISTS validacao_motivo text;

COMMENT ON COLUMN public.compliance_documentos.validacao_situacao IS
  'Validação humana do documento (distinta do vencimento por data): pendente/aprovado/reprovado.';

-- RPC guardada: aprova/reprova/volta-a-pendente um documento, com trilha (quem/quando/motivo) e audit.
CREATE OR REPLACE FUNCTION public.fn_compliance_documento_validar(
  p_documento_id uuid,
  p_situacao text,
  p_motivo text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_doc public.compliance_documentos%ROWTYPE;
  v_uid uuid := auth.uid();
  v_ant jsonb;
BEGIN
  IF p_situacao IS NULL OR p_situacao NOT IN ('aprovado', 'reprovado', 'pendente') THEN
    RETURN jsonb_build_object('ok', false,
      'mensagem_humana', 'Situação inválida. Use aprovar, reprovar ou voltar a pendente.');
  END IF;

  SELECT * INTO v_doc FROM public.compliance_documentos WHERE id = p_documento_id;
  IF v_doc.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'mensagem_humana', 'Documento não encontrado.');
  END IF;

  -- Guarda de empresa: só valida documento de empresa do próprio usuário.
  IF NOT (v_doc.company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'mensagem_humana', 'Sem acesso a este documento.');
  END IF;

  -- Reprovar sem motivo induz a erro (não se sabe por que foi recusado): exige o motivo.
  IF p_situacao = 'reprovado' AND COALESCE(btrim(p_motivo), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'mensagem_humana', 'Para reprovar, informe o motivo.');
  END IF;

  v_ant := jsonb_build_object(
    'validacao_situacao', v_doc.validacao_situacao,
    'validado_por', v_doc.validado_por,
    'validado_em', v_doc.validado_em,
    'validacao_motivo', v_doc.validacao_motivo);

  UPDATE public.compliance_documentos
     SET validacao_situacao = p_situacao,
         validado_por = CASE WHEN p_situacao = 'pendente' THEN NULL ELSE v_uid END,
         validado_em  = CASE WHEN p_situacao = 'pendente' THEN NULL ELSE now() END,
         validacao_motivo = NULLIF(btrim(p_motivo), ''),
         updated_at = now()
   WHERE id = p_documento_id;

  INSERT INTO public.audit_log_global(
    company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_doc.company_id, v_uid, 'compliance_documentos', p_documento_id::text, 'validacao_documento',
    v_ant,
    jsonb_build_object(
      'validacao_situacao', p_situacao,
      'validado_por', v_uid,
      'validacao_motivo', NULLIF(btrim(p_motivo), '')));

  RETURN jsonb_build_object('ok', true,
    'documento_id', p_documento_id,
    'validacao_situacao', p_situacao,
    'validado_em', CASE WHEN p_situacao = 'pendente' THEN NULL ELSE now() END);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_compliance_documento_validar(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_compliance_documento_validar(uuid, text, text) TO authenticated, service_role;
