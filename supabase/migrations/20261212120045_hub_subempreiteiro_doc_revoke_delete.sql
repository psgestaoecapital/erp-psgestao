-- Follow-up #8235 (publicada com OK de sócio antes dos ajustes do Eng. Chefe).
-- Objetivo: a escrita em obra_subempreiteiro_documento é feita SÓ pelas RPCs
-- SECURITY DEFINER (fn_obra_subempreiteiro_documento_salvar / _excluir), que rodam
-- como owner. A tela NÃO faz INSERT/UPDATE/DELETE direto (zero referências em src/).
-- Portanto o papel `authenticated` só precisa de SELECT (via RLS por empresa).
-- RD-98: exclusão é soft-delete pela RPC; nada apaga linha de fato.
-- Aditiva e idempotente.

-- 1) authenticated passa a ter só SELECT (tira DELETE/INSERT/UPDATE/TRUNCATE/REFERENCES/TRIGGER).
REVOKE ALL ON public.obra_subempreiteiro_documento FROM authenticated;
GRANT SELECT ON public.obra_subempreiteiro_documento TO authenticated;

-- Defesa em profundidade: anon e PUBLIC nunca tocam a tabela.
REVOKE ALL ON public.obra_subempreiteiro_documento FROM anon;
REVOKE ALL ON public.obra_subempreiteiro_documento FROM PUBLIC;

-- 2) A RPC de exclusão (soft-delete) passa a gravar atualizado_por/atualizado_em,
--    além de excluido_por/excluido_em, para a trilha de alteração ficar completa.
CREATE OR REPLACE FUNCTION public.fn_obra_subempreiteiro_documento_excluir(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
END; $function$;

-- Defesa em profundidade na própria função SECURITY DEFINER (Regra 1 do check_fn_guards):
-- fecha anon/PUBLIC e concede EXECUTE só a quem deve. Aditivo e idempotente.
REVOKE ALL ON FUNCTION public.fn_obra_subempreiteiro_documento_excluir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_subempreiteiro_documento_excluir(uuid) TO authenticated, service_role;
