-- P0 Hub · Propostas (FC Pisos, CEO 01/12): o usuário não conseguia excluir
-- proposta CANCELADA nem proposta de teste que virou pedido. Regra nova (banco):
--   1) CANCELADA pode ser excluída (soft delete com motivo), desde que sem obra.
--   2) Proposta que virou pedido pode ser excluída SE todos os pedidos ligados
--      estiverem cancelados ou revertidos, sem NF emitida, sem título gerado e sem obra.
--      Senão, a mensagem diz exatamente o que impede e cita o pedido.
--   4) Excluída some da lista/indicadores (deleted_at) e fica num filtro "Excluídas".
-- Aditiva: CREATE OR REPLACE a partir do corpo vivo + função de leitura para a tela.
-- "Pedidos ligados" = erp_pedidos.orcamento_origem_id (o pedido_id do orçamento é
-- zerado quando o pedido é revertido, então NÃO serve para enumerar os pedidos).

-- Leitura: diz se a proposta pode ser excluída e, se não, exatamente o que impede.
-- Usada pela tela para escolher entre "Excluir" direto e o fluxo combinado
-- "Cancelar pedido e excluir proposta". Não escreve nada.
CREATE OR REPLACE FUNCTION public.fn_proposta_pode_excluir(p_orcamento_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  o public.erp_orcamentos%ROWTYPE;
  v_tem_pedido boolean;
  v_ped record;
BEGIN
  SELECT * INTO o FROM public.erp_orcamentos WHERE id = p_orcamento_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('pode', false, 'motivo', 'Proposta não encontrada.');
  END IF;
  PERFORM public.fn__guarda_empresa(o.company_id);

  IF o.obra_id IS NOT NULL THEN
    RETURN jsonb_build_object('pode', false,
      'motivo', 'Esta proposta tem uma obra ligada. Desfaça a obra antes de excluir a proposta.');
  END IF;

  v_tem_pedido := EXISTS (SELECT 1 FROM public.erp_pedidos WHERE orcamento_origem_id = o.id);

  IF NOT v_tem_pedido THEN
    -- Sem pedido: rascunho/enviado/visualizado/recusado/expirado e CANCELADA saem direto.
    IF o.status IN ('rascunho','enviado','visualizado','recusado','expirado','cancelado') THEN
      RETURN jsonb_build_object('pode', true, 'combinado', false);
    END IF;
    RETURN jsonb_build_object('pode', false,
      'motivo', 'Proposta aprovada sem exclusão direta. Cancele a proposta antes de excluir.');
  END IF;

  -- Virou pedido: percorre TODOS os pedidos ligados. Só sai se todos estiverem
  -- cancelados/revertidos, sem NF e sem título. Senão, aponta o pedido que impede.
  FOR v_ped IN
    SELECT id, numero, status, nf_emitida, titulos_gerados
      FROM public.erp_pedidos WHERE orcamento_origem_id = o.id
  LOOP
    IF v_ped.nf_emitida IS TRUE THEN
      RETURN jsonb_build_object('pode', false, 'pedido_id', v_ped.id, 'pedido_numero', v_ped.numero,
        'motivo', 'O pedido ' || COALESCE(v_ped.numero,'(sem número)') ||
                  ' tem nota fiscal emitida e não pode ser excluído.');
    END IF;
    IF v_ped.titulos_gerados IS TRUE THEN
      RETURN jsonb_build_object('pode', false, 'pedido_id', v_ped.id, 'pedido_numero', v_ped.numero,
        'motivo', 'O pedido ' || COALESCE(v_ped.numero,'(sem número)') ||
                  ' tem título financeiro gerado e não pode ser excluído.');
    END IF;
    IF v_ped.status NOT IN ('cancelado','cancelado_parcial','revertido') THEN
      RETURN jsonb_build_object('pode', false, 'combinado', (v_ped.status = 'aberto'),
        'pedido_id', v_ped.id, 'pedido_numero', v_ped.numero, 'pedido_status', v_ped.status,
        'motivo', 'O pedido ' || COALESCE(v_ped.numero,'(sem número)') ||
                  CASE WHEN v_ped.status = 'aberto'
                       THEN ' está aberto: cancele o pedido primeiro (ou use "Cancelar pedido e excluir proposta").'
                       ELSE ' está ' || v_ped.status || ' e não pode ser excluído.' END);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('pode', true, 'combinado', false);
END
$function$;

-- Exclusão: soft delete com motivo e auditoria. Aplica as mesmas regras da leitura
-- no servidor (fonte da verdade); a tela só espelha para escolher o botão.
CREATE OR REPLACE FUNCTION public.fn_proposta_excluir(p_orcamento_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  o public.erp_orcamentos%ROWTYPE;
  v_tem_pedido boolean;
  v_ped record;
BEGIN
  SELECT * INTO o FROM public.erp_orcamentos WHERE id = p_orcamento_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposta não encontrada.'; END IF;
  PERFORM public.fn__guarda_empresa(o.company_id);
  IF length(btrim(coalesce(p_motivo, ''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo da exclusão.'; END IF;

  IF o.obra_id IS NOT NULL THEN
    RAISE EXCEPTION 'Esta proposta tem uma obra ligada. Desfaça a obra antes de excluir a proposta.';
  END IF;

  v_tem_pedido := EXISTS (SELECT 1 FROM public.erp_pedidos WHERE orcamento_origem_id = o.id);

  IF NOT v_tem_pedido THEN
    IF o.status NOT IN ('rascunho','enviado','visualizado','recusado','expirado','cancelado') THEN
      RAISE EXCEPTION 'Proposta aprovada sem exclusão direta. Cancele a proposta antes de excluir.';
    END IF;
  ELSE
    -- Virou pedido: todos os pedidos ligados têm de estar cancelados/revertidos, sem NF e sem título.
    FOR v_ped IN
      SELECT numero, status, nf_emitida, titulos_gerados
        FROM public.erp_pedidos WHERE orcamento_origem_id = o.id
    LOOP
      IF v_ped.nf_emitida IS TRUE THEN
        RAISE EXCEPTION 'O pedido % tem nota fiscal emitida e não pode ser excluído.', COALESCE(v_ped.numero,'(sem número)');
      END IF;
      IF v_ped.titulos_gerados IS TRUE THEN
        RAISE EXCEPTION 'O pedido % tem título financeiro gerado e não pode ser excluído.', COALESCE(v_ped.numero,'(sem número)');
      END IF;
      IF v_ped.status NOT IN ('cancelado','cancelado_parcial','revertido') THEN
        IF v_ped.status = 'aberto' THEN
          RAISE EXCEPTION 'O pedido % está aberto: cancele o pedido primeiro.', COALESCE(v_ped.numero,'(sem número)');
        ELSE
          RAISE EXCEPTION 'O pedido % está % e não pode ser excluído.', COALESCE(v_ped.numero,'(sem número)'), v_ped.status;
        END IF;
      END IF;
    END LOOP;
  END IF;

  UPDATE public.erp_orcamentos
     SET deleted_at = now(), deleted_by = auth.uid(), motivo_exclusao = btrim(p_motivo), status = 'cancelado'
   WHERE id = p_orcamento_id;

  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (o.company_id, auth.uid(), 'erp_orcamentos', p_orcamento_id::text, 'excluir',
            jsonb_build_object('numero', o.numero, 'cliente_nome', o.cliente_nome, 'status', o.status, 'total', o.total),
            jsonb_build_object('motivo', btrim(p_motivo)));
  RETURN jsonb_build_object('ok', true);
END
$function$;

REVOKE ALL ON FUNCTION public.fn_proposta_pode_excluir(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_proposta_pode_excluir(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_proposta_excluir(uuid, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_proposta_excluir(uuid, text) TO authenticated, service_role;
