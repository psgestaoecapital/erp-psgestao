-- P0 Hub · Propostas (FC Pisos, CEO 01/12 — item 4 da auditoria do Eng. Chefe):
-- proposta aprovada "sem obra". A obra não herda valor nem escopo, então Obras,
-- Cockpit e Resultado ficam em R$ 0. Além do "Criar obra" (que já existe em
-- fn_obra_criar_de_orcamento), o usuário precisa poder LIGAR a proposta a uma
-- OBRA EXISTENTE do cliente. Esta migration adiciona só essa função (banco).
--
-- Regra (CEO): ao ligar, grava orcamento_id na obra, valor_previsto = soma do
-- escopo congelado e copia os itens do escopo da proposta (mesmo congelamento de
-- fn_obra_criar_de_orcamento). Ligar a obra que JÁ tem orçamento pede confirmação
-- (p_confirmar). Nada em lote — um clique por obra. Aditiva: função nova, idempotente.
--
-- AJUSTES #7203 (gilberto-revisor):
--  1) Troca de proposta não pode deixar o escopo inconsistente: numa troca confirmada,
--     se os itens vieram da proposta anterior e NENHUM tem medição/apontamento, troca o
--     escopo (exclusão lógica dos antigos + cópia dos novos) e recalcula o valor_previsto;
--     se algum item já tem medição/apontamento, BLOQUEIA e manda ajustar pelo escopo.
--  2) Cliente diferente: ligar proposta de um cliente numa obra de outro pede confirmação
--     (mesmo mecanismo do p_confirmar).

CREATE OR REPLACE FUNCTION public.fn_obra_ligar_orcamento(
  p_obra_id uuid,
  p_orcamento_id uuid,
  p_confirmar boolean DEFAULT false
) RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_obra public.projetos_obras%ROWTYPE;
  v_orc  public.erp_orcamentos%ROWTYPE;
  v_outra_obra public.projetos_obras%ROWTYPE;
  v_orc_atual  public.erp_orcamentos%ROWTYPE;
  v_orc_anterior uuid;
  v_tem_medicao boolean;
BEGIN
  SELECT * INTO v_obra FROM public.projetos_obras
    WHERE id = p_obra_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Obra não encontrada.'; END IF;
  PERFORM public.fn__guarda_empresa(v_obra.company_id);

  SELECT * INTO v_orc FROM public.erp_orcamentos
    WHERE id = p_orcamento_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposta não encontrada.'; END IF;
  IF v_orc.company_id <> v_obra.company_id THEN
    RAISE EXCEPTION 'A proposta e a obra são de empresas diferentes.';
  END IF;

  -- A proposta não pode já estar ligada a OUTRA obra (índice único uq_obra_orcamento).
  SELECT * INTO v_outra_obra FROM public.projetos_obras
    WHERE orcamento_id = p_orcamento_id AND id <> p_obra_id AND deleted_at IS NULL;
  IF FOUND THEN
    RAISE EXCEPTION 'Esta proposta já está ligada à obra % (%). Desfaça essa ligação antes.',
      COALESCE(v_outra_obra.numero, '(sem número)'), v_outra_obra.nome;
  END IF;

  -- Já ligado a esta mesma proposta: idempotente, não refaz nada.
  IF v_obra.orcamento_id = p_orcamento_id THEN
    RETURN jsonb_build_object('ok', true, 'ja_ligado', true, 'obra_id', v_obra.id);
  END IF;

  -- CONFIRMAÇÃO 1 — cliente diferente (AJUSTES #7203 item 2): ligar proposta de um cliente numa
  -- obra de outro cliente passava sem aviso. Pede confirmação (mesmo mecanismo do p_confirmar).
  IF v_obra.cliente_id IS NOT NULL AND v_orc.cliente_id IS NOT NULL
     AND v_obra.cliente_id <> v_orc.cliente_id AND NOT p_confirmar THEN
    RETURN jsonb_build_object('ok', false, 'requer_confirmacao', true, 'motivo', 'cliente_diferente',
      'mensagem', 'A obra ' || COALESCE(v_obra.numero,'') || ' é do cliente ' ||
                  COALESCE(NULLIF(v_obra.cliente_nome,''),'(sem nome)') || ' e a proposta ' ||
                  COALESCE(v_orc.numero,'') || ' é do cliente ' ||
                  COALESCE(NULLIF(v_orc.cliente_nome,''),'(sem nome)') || '. Ligar mesmo assim?');
  END IF;

  -- CONFIRMAÇÃO 2 — a obra já tem OUTRA proposta: troca só com confirmação do usuário.
  IF v_obra.orcamento_id IS NOT NULL AND v_obra.orcamento_id <> p_orcamento_id AND NOT p_confirmar THEN
    SELECT * INTO v_orc_atual FROM public.erp_orcamentos WHERE id = v_obra.orcamento_id;
    RETURN jsonb_build_object('ok', false, 'requer_confirmacao', true, 'motivo', 'troca_proposta',
      'orcamento_atual_id', v_obra.orcamento_id,
      'mensagem', 'A obra ' || COALESCE(v_obra.numero,'') || ' já está ligada à proposta ' ||
                  COALESCE(v_orc_atual.numero, '(sem número)') ||
                  '. Confirmar a troca para a proposta ' || COALESCE(v_orc.numero,'') || '?');
  END IF;

  v_orc_anterior := v_obra.orcamento_id;

  -- TROCA DE ESCOPO (AJUSTES #7203 item 1): numa troca confirmada em que a obra já tem itens vindos
  -- da proposta anterior, o escopo e o valor_previsto NÃO podem continuar os da proposta antiga.
  IF v_orc_anterior IS NOT NULL AND v_orc_anterior <> p_orcamento_id THEN
    -- Se qualquer item do escopo já tem medição (quantidade_medida > 0 ou medição lançada) ou
    -- apontamento (OS / tarefa do item), a troca seria destrutiva: bloqueia e manda ajustar o escopo.
    SELECT EXISTS (
      SELECT 1 FROM public.projetos_obra_item oi
      WHERE oi.obra_id = p_obra_id AND oi.excluido_em IS NULL
        AND ( COALESCE(oi.quantidade_medida, 0) > 0
          OR EXISTS (SELECT 1 FROM public.projetos_obra_medicao_item mi WHERE mi.obra_item_id = oi.id)
          OR EXISTS (SELECT 1 FROM public.projetos_obra_os os WHERE os.obra_item_id = oi.id)
          OR EXISTS (SELECT 1 FROM public.projetos_obra_tarefa_item ti WHERE ti.obra_item_id = oi.id) )
    ) INTO v_tem_medicao;
    IF v_tem_medicao THEN
      RAISE EXCEPTION 'A obra % já tem medição ou apontamento no escopo da proposta anterior. A troca precisa ser feita pelo ajuste de escopo da obra.', COALESCE(v_obra.numero, '');
    END IF;

    -- Sem medição/apontamento: exclusão lógica dos itens que vieram da proposta anterior.
    UPDATE public.projetos_obra_item oi
       SET excluido_em = now()
     WHERE oi.obra_id = p_obra_id AND oi.excluido_em IS NULL
       AND oi.orcamento_item_id IN (
         SELECT id FROM public.erp_orcamentos_itens WHERE orcamento_id = v_orc_anterior);
  END IF;

  -- Liga a proposta à obra.
  UPDATE public.projetos_obras
     SET orcamento_id = p_orcamento_id,
         updated_at = now()
   WHERE id = p_obra_id;

  -- Escopo congelado: copia os itens da proposta que ainda não estão no escopo ATIVO da obra
  -- (por orcamento_item_id). Cobre a 1ª ligação (obra sem itens) e a troca (itens antigos já
  -- excluídos acima). Idempotente: não duplica item já copiado.
  INSERT INTO public.projetos_obra_item (
    company_id, obra_id, orcamento_item_id, servico_id, ordem,
    descricao, unidade, quantidade_contratada, preco_unitario,
    custo_unitario_previsto, bdi_percentual, observacoes)
  SELECT i.company_id, p_obra_id, i.id, i.servico_id,
    COALESCE(i.ordem, (row_number() OVER (ORDER BY i.ordem NULLS LAST, i.created_at))::int),
    COALESCE(NULLIF(btrim(i.servico_descricao),''), NULLIF(btrim(i.produto_nome),''), NULLIF(btrim(i.produto_descricao),''), 'Item'),
    COALESCE(NULLIF(btrim(i.unidade),''), 'un'),
    COALESCE(i.quantidade, 0), COALESCE(i.preco_unitario, 0), COALESCE(i.preco_custo, 0),
    i.bdi_percentual, i.observacoes
  FROM public.erp_orcamentos_itens i
  WHERE i.orcamento_id = p_orcamento_id AND i.excluido_em IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.projetos_obra_item oi
      WHERE oi.obra_id = p_obra_id AND oi.excluido_em IS NULL AND oi.orcamento_item_id = i.id);

  UPDATE public.erp_orcamentos SET escopo_congelado_em = COALESCE(escopo_congelado_em, now())
    WHERE id = p_orcamento_id;

  -- valor_previsto = soma do escopo congelado ativo (cai para o total da proposta se vazio).
  UPDATE public.projetos_obras
     SET escopo_congelado_em = COALESCE(escopo_congelado_em, now()),
         valor_previsto = COALESCE(
           (SELECT SUM(valor_contratado) FROM public.projetos_obra_item WHERE obra_id = p_obra_id AND excluido_em IS NULL),
           COALESCE(v_orc.total, 0))
   WHERE id = p_obra_id;

  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_obra.company_id, auth.uid(), 'projetos_obras', p_obra_id::text, 'ligar_orcamento',
            jsonb_build_object('orcamento_anterior', v_orc_anterior),
            jsonb_build_object('orcamento_id', p_orcamento_id, 'proposta_numero', v_orc.numero));

  RETURN jsonb_build_object('ok', true, 'obra_id', p_obra_id, 'orcamento_id', p_orcamento_id,
    'trocou_escopo', (v_orc_anterior IS NOT NULL AND v_orc_anterior <> p_orcamento_id));
END
$function$;

REVOKE ALL ON FUNCTION public.fn_obra_ligar_orcamento(uuid, uuid, boolean) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_obra_ligar_orcamento(uuid, uuid, boolean) TO authenticated, service_role;
