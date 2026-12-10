-- Hub · Obras · Follow-up de segurança da #8235 (publicada com OK de sócio antes dos AJUSTES do Eng. Chefe)
-- Tarefa (caixa auditor_pdca_2, Eng. Chefe 10/12):
--   (1) tirar a escrita direta do papel `authenticated` em public.obra_subempreiteiro_documento — a tela NÃO
--       faz INSERT/UPDATE/DELETE direto (só RPC), e as 3 RPCs de escrita (_salvar/_excluir) e a de leitura
--       (_listar) são SECURITY DEFINER; logo authenticated só precisa de SELECT (RLS por company_id continua).
--   (2) o soft-delete (_excluir) passa a gravar atualizado_por/atualizado_em, como o _salvar já faz.
-- Tudo ADITIVO e idempotente; nenhum dado de cliente real é tocado (só privilégios e corpo de função).
--
-- Plano de volta (reverter o estado anterior desta migration):
--   GRANT INSERT, UPDATE, DELETE ON public.obra_subempreiteiro_documento TO authenticated;
--   (e republicar o corpo anterior de fn_obra_subempreiteiro_documento_excluir, sem atualizado_*)

-- 1) Escrita só pelas RPCs SECURITY DEFINER: authenticated fica só com SELECT (RLS segue valendo) ---------
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.obra_subempreiteiro_documento FROM authenticated;
REVOKE ALL ON public.obra_subempreiteiro_documento FROM anon, PUBLIC;
GRANT SELECT ON public.obra_subempreiteiro_documento TO authenticated;
-- service_role mantém escrita plena (uso administrativo/serviço); as RPCs rodam como owner.

-- 2) Soft-delete rastreável: grava atualizado_por/atualizado_em junto do excluido_* -----------------------
CREATE OR REPLACE FUNCTION public.fn_obra_subempreiteiro_documento_excluir(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE
  v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.obra_subempreiteiro_documento
   WHERE id = p_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Documento não encontrado ou já excluído');
  END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  UPDATE public.obra_subempreiteiro_documento
     SET excluido_em = now(), excluido_por = auth.uid(),
         atualizado_em = now(), atualizado_por = auth.uid()
   WHERE id = p_id AND excluido_em IS NULL;

  RETURN jsonb_build_object('ok', true, 'id', p_id);
END; $f$;

REVOKE ALL ON FUNCTION public.fn_obra_subempreiteiro_documento_excluir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_subempreiteiro_documento_excluir(uuid) TO authenticated, service_role;
