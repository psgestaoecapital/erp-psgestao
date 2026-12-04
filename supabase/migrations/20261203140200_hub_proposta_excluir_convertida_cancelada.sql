-- Hub · Propostas: o próprio usuário exclui proposta CANCELADA ou que virou pedido JÁ CANCELADO (CEO 01/12 15:17,
-- FC Pisos: "tudo pelo sistema" — ex.: proposta de teste da Nissin cujo pedido foi cancelado).
-- Regra: sem obra; e todo pedido ligado (pedido_id ou orcamento_origem_id) está cancelado/revertido, sem NF e sem título.
-- Pedido ainda aberto/faturado → recusa com a mensagem exata do que fazer. Soft delete + motivo + auditoria (inalterado).
-- ADITIVA: CREATE OR REPLACE a partir do corpo vivo; mesma assinatura e mesmos grants.
CREATE OR REPLACE FUNCTION public.fn_proposta_excluir(p_orcamento_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  o public.erp_orcamentos%ROWTYPE;
  v_ped record;
BEGIN
  SELECT * INTO o FROM public.erp_orcamentos WHERE id = p_orcamento_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposta não encontrada.'; END IF;
  PERFORM public.fn__guarda_empresa(o.company_id);
  IF length(btrim(coalesce(p_motivo, ''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo da exclusão.'; END IF;
  IF o.obra_id IS NOT NULL THEN
    RAISE EXCEPTION 'Esta proposta já virou obra e não pode ser excluída. Cancele ou encerre a obra primeiro.';
  END IF;
  -- Pedidos ligados que ainda contam como negócio (não cancelados/revertidos, ou com nota/título).
  SELECT p.numero, p.status, coalesce(p.nf_emitida, false) AS nf, coalesce(p.titulos_gerados, false) AS tit INTO v_ped
    FROM public.erp_pedidos p
   WHERE p.company_id = o.company_id
     AND (p.id = o.pedido_id OR p.orcamento_origem_id = o.id)
     AND (coalesce(p.status, '') NOT IN ('cancelado', 'cancelada', 'revertido')
          OR coalesce(p.nf_emitida, false) OR coalesce(p.titulos_gerados, false))
   ORDER BY p.created_at DESC
   LIMIT 1;
  IF FOUND THEN
    IF v_ped.nf OR v_ped.tit THEN
      RAISE EXCEPTION 'O pedido % já tem nota fiscal ou conta a receber gerada; a proposta não pode ser excluída. Fale com o financeiro para estornar antes.', v_ped.numero;
    END IF;
    RAISE EXCEPTION 'O pedido % desta proposta está "%". Cancele o pedido primeiro (Vendas › Pedidos) e depois exclua a proposta.', v_ped.numero, v_ped.status;
  END IF;
  UPDATE public.erp_orcamentos
     SET deleted_at = now(), deleted_by = auth.uid(), motivo_exclusao = btrim(p_motivo), status = 'cancelado'
   WHERE id = p_orcamento_id;
  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (o.company_id, auth.uid(), 'erp_orcamentos', p_orcamento_id::text, 'excluir',
          jsonb_build_object('numero', o.numero, 'cliente_nome', o.cliente_nome, 'status', o.status, 'total', o.total),
          jsonb_build_object('motivo', btrim(p_motivo)));
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_proposta_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_proposta_excluir(uuid, text) TO authenticated, service_role;
