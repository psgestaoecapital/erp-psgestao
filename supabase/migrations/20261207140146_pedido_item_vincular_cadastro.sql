-- Item avulso · AJUSTE do revisor na #7254 (CEO 01/12): a NF-e de um PEDIDO que já existe não podia ser destravada —
-- o "Salvar no catálogo" só existia no orçamento e não atualizava o item do pedido. Esta RPC liga um item avulso do
-- pedido a um cadastro (produto OU serviço) recém-criado, direto do card de emissão. ADITIVA: só a função nova.
-- SECURITY DEFINER + fn__guarda_empresa + REVOKE anon. Só item avulso, de pedido SEM DF-e autorizado; recusa com o motivo.
CREATE OR REPLACE FUNCTION public.fn_pedido_item_vincular_cadastro(p_item_id uuid, p_produto_id uuid, p_servico_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_item record; v_tem_dfe boolean;
BEGIN
  SELECT i.id, i.company_id, i.pedido_id, i.avulso INTO v_item
  FROM erp_pedidos_itens i WHERE i.id = p_item_id;
  IF v_item.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Item do pedido não encontrado.');
  END IF;
  PERFORM public.fn__guarda_empresa(v_item.company_id);
  IF NOT COALESCE(v_item.avulso, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Só um item avulso (digitado à mão) pode ser vinculado a um cadastro.');
  END IF;
  IF (p_produto_id IS NULL) = (p_servico_id IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe o produto OU o serviço do cadastro (um dos dois, não ambos).');
  END IF;
  -- ISOLAMENTO MULTI-TENANT (revisor #7254, item 1): o cadastro referenciado tem de ser DA MESMA empresa do item.
  -- fn__guarda_empresa só confere a empresa do item (a do chamador); sem FK/trigger de consistência de empresa em
  -- erp_pedidos_itens, um usuário da empresa A poderia ligar o item avulso dela a um produto/serviço da empresa B e
  -- a emissão (service_role, sem RLS) traria NCM/descrição/preço do catálogo alheio para a nota. Recusa aditiva.
  IF p_produto_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM erp_produtos WHERE id = p_produto_id AND company_id = v_item.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Produto não encontrado nesta empresa.');
  END IF;
  IF p_servico_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM erp_servicos WHERE id = p_servico_id AND company_id = v_item.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Serviço não encontrado nesta empresa.');
  END IF;
  -- pedido com DF-e autorizado é imutável (Req. VIII do PAF): o item não pode mais mudar.
  SELECT EXISTS (
     SELECT 1 FROM erp_nfe_emitidas  WHERE pedido_id = v_item.pedido_id AND status = 'autorizada'
     UNION ALL
     SELECT 1 FROM erp_nfse_emitidas WHERE pedido_id = v_item.pedido_id AND status = 'autorizada'
  ) INTO v_tem_dfe;
  IF v_tem_dfe THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'O pedido já tem nota fiscal autorizada — o item não pode mais ser alterado.');
  END IF;
  UPDATE erp_pedidos_itens
     SET avulso    = false,
         tipo_item = CASE WHEN p_servico_id IS NOT NULL THEN 'servico' ELSE 'produto' END,
         produto_id = p_produto_id,
         servico_id = p_servico_id,
         updated_at = now()
   WHERE id = p_item_id;
  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id,
                            'tipo_item', CASE WHEN p_servico_id IS NOT NULL THEN 'servico' ELSE 'produto' END);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_pedido_item_vincular_cadastro(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_item_vincular_cadastro(uuid, uuid, uuid) TO authenticated, service_role;
