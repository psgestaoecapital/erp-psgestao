-- Aprovação dos sócios: justificativa OPCIONAL (CEO 12/12/2026 10:43 — "não peça justificativa como obrigatório;
-- se necessário eu coloco, senão não precisa, só me dá trabalho sem necessidade").
-- Muda SÓ a validação do texto: quem pode aprovar (fn__aprovador_pr_assert, auth.uid), a trava pelo patch-id da
-- bandeja e a autoria continuam iguais. Sem texto, grava "Aprovado por <nome>" / "Recusado por <nome> (sem motivo
-- escrito)" — o registro e o comentário na PR continuam dizendo quem decidiu e quando.
CREATE OR REPLACE FUNCTION public.fn_pr_bandeja_aprovar(p_pr_numero integer, p_patch_id text, p_decisao text, p_justificativa text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_nome text := public.fn__aprovador_pr_assert();
  b record;
  v_just text := nullif(btrim(coalesce(p_justificativa, '')), '');
BEGIN
  IF p_decisao NOT IN ('aprovada','recusada') THEN RETURN jsonb_build_object('ok', false, 'erro', 'decisao_invalida'); END IF;
  SELECT * INTO b FROM public.erp_pr_bandeja WHERE pr_numero = p_pr_numero FOR UPDATE;
  IF NOT FOUND OR b.situacao <> 'aguardando' THEN RETURN jsonb_build_object('ok', false, 'erro', 'pr_fora_da_bandeja'); END IF;
  -- a decisão vale para a versão que está na bandeja: se o código mudou depois, o revisor revisa de novo
  IF b.patch_id IS NOT NULL AND b.patch_id IS DISTINCT FROM p_patch_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'versao_mudou', 'patch_id_atual', b.patch_id);
  END IF;
  v_just := coalesce(v_just, CASE p_decisao WHEN 'aprovada' THEN 'Aprovado por ' || v_nome
                                            ELSE 'Recusado por ' || v_nome || ' (sem motivo escrito)' END);
  INSERT INTO public.erp_pr_aprovacao (pr_numero, patch_id, decisao, justificativa, aprovado_por, aprovado_nome)
  VALUES (p_pr_numero, b.patch_id, p_decisao, v_just, auth.uid(), v_nome);
  UPDATE public.erp_pr_bandeja SET situacao = p_decisao, atualizado_em = now() WHERE pr_numero = p_pr_numero;
  RETURN jsonb_build_object('ok', true, 'pr', p_pr_numero, 'decisao', p_decisao, 'por', v_nome);
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_pr_bandeja_aprovar(integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pr_bandeja_aprovar(integer, text, text, text) TO authenticated;

-- "?" do campo (RD-95): texto passa a dizer que é opcional
UPDATE public.erp_ajuda_campo
   SET rotulo = 'Justificativa (opcional)',
       o_que_preencher = 'Opcional. Escreva só se quiser deixar um motivo — por exemplo, o que precisa mudar quando recusa.',
       erro_comum = 'Achar que é obrigatório: sem texto, fica gravado "Aprovado por <seu nome>" com data e hora.'
 WHERE chave = 'dev.aprovar.justificativa';
