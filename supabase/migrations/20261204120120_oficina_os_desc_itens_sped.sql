-- OS da oficina (pedido Jordana): (1) descrição opcional — sem "Ordem de servico" na impressão/PDF;
-- (2) editar itens no centralizado sem aprovação ajusta/estorna o estoque e bloqueia OS faturada/entregue;
-- (3) tipo Sped na busca de peças (fn_oficina_pecas_buscar_v2 devolve o campo). Não toca fiscal. Aditiva/idempotente, faixa 20.

-- ╔═══ (1) impressão/PDF: não mostrar o sentinel "Ordem de servico" — usar os nomes dos serviços dos itens ═══╗
CREATE OR REPLACE FUNCTION public.fn_os_imprimir_dados(p_os_id uuid, p_incluir_fotos boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_os erp_os%ROWTYPE; v_ped erp_pedidos%ROWTYPE; v_emp companies%ROWTYPE; v_ramo text; v_doc_cadastro text; v_desc_srv text;
BEGIN
  SELECT * INTO v_os FROM erp_os WHERE id = p_os_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'OS nao encontrada'); END IF;
  IF NOT (v_os.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT * INTO v_ped FROM erp_pedidos WHERE id = v_os.pedido_id;
  SELECT * INTO v_emp FROM companies WHERE id = v_os.company_id;
  SELECT COALESCE(ramo, 'automotiva') INTO v_ramo FROM erp_oficina_parametros WHERE company_id = v_os.company_id;
  v_ramo := COALESCE(v_ramo, 'automotiva');
  SELECT NULLIF(btrim(COALESCE(c.cpf_cnpj, c.cnpj_cpf, '')), '') INTO v_doc_cadastro
    FROM erp_clientes c
   WHERE c.id = COALESCE(v_os.cliente_id, v_ped.cliente_id) AND c.company_id = v_os.company_id;

  -- descrição opcional: vazia OU o sentinel 'Ordem de servico' → usa os nomes dos serviços dos itens (não o sentinel).
  v_desc_srv := NULLIF(btrim(COALESCE(v_os.descricao_servico, '')), '');
  IF v_desc_srv IS NULL OR v_desc_srv = 'Ordem de servico' THEN
    SELECT NULLIF(string_agg(DISTINCT btrim(i.descricao), ' · ' ORDER BY btrim(i.descricao)), '')
      INTO v_desc_srv
      FROM erp_os_diagnostico_item i
     WHERE i.os_id = p_os_id AND i.company_id = v_os.company_id AND i.tipo = 'servico'
       AND NULLIF(btrim(COALESCE(i.descricao, '')), '') IS NOT NULL
       AND NOT (i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL);
  END IF;

  RETURN jsonb_build_object(
    'ok', true, 'ramo', v_ramo,
    'company_id', v_os.company_id,
    'empresa', jsonb_build_object(
      'nome', COALESCE(v_emp.nome_fantasia, v_emp.razao_social),
      'razao_social', v_emp.razao_social, 'cnpj', v_emp.cnpj,
      'endereco', v_emp.endereco, 'cidade_estado', v_emp.cidade_estado,
      'ie', v_emp.inscricao_estadual, 'im', v_emp.inscricao_municipal,
      'logo', v_emp.logo_url),
    'cabecalho', jsonb_build_object(
      'numero', v_os.numero, 'status', v_os.status,
      'data_abertura', v_os.data_abertura, 'data_conclusao', v_os.data_conclusao,
      'data_execucao', v_os.data_execucao, 'entregue_em', v_os.entregue_em,
      'placa', v_os.placa, 'km', v_os.km,
      'veiculo', NULLIF(btrim(COALESCE(v_os.marca,'') || ' ' || COALESCE(v_os.modelo,'')), ''),
      'marca', v_os.marca, 'modelo', v_os.modelo, 'ano', v_os.ano,
      'cliente_nome', btrim(COALESCE(v_os.cliente_nome, v_ped.cliente_nome, '')),
      'cliente_cnpj', COALESCE(v_doc_cadastro, v_os.cliente_cnpj, v_ped.cliente_cnpj),
      'defeito_relatado', v_os.defeito_relatado, 'diagnostico', v_os.diagnostico,
      'tecnico_nome', v_os.tecnico_nome),
    'itens', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'descricao', i.descricao, 'detalhe', NULLIF(btrim(COALESCE(i.observacao,'')), ''),
        'tipo', i.tipo, 'quantidade', i.quantidade,
        'preco_unit', CASE WHEN i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL THEN NULL ELSE i.preco END,
        'subtotal',   CASE WHEN i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL THEN NULL
                           ELSE ROUND(COALESCE(i.preco,0) * COALESCE(i.quantidade,1), 2) END,
        'aprovado', i.aprovado,
        'status_item', CASE WHEN i.aprovado IS TRUE THEN 'aprovado'
                            WHEN i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL THEN 'recusado' ELSE 'pendente' END,
        'severidade', i.severidade) ORDER BY i.ordem, i.created_at)
      FROM erp_os_diagnostico_item i WHERE i.os_id = p_os_id AND i.company_id = v_os.company_id), '[]'::jsonb),
    'resumo', (
      SELECT jsonb_build_object(
        'total_aprovado', COALESCE(SUM(ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1),2)) FILTER (WHERE i.aprovado IS TRUE), 0),
        'total_orcamento', COALESCE(SUM(ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1),2)) FILTER (WHERE NOT (i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL)), 0),
        'qtd_aprovados', COUNT(*) FILTER (WHERE i.aprovado IS TRUE),
        'qtd_pendentes', COUNT(*) FILTER (WHERE i.aprovado IS NULL OR (i.aprovado IS FALSE AND i.aprovado_em IS NULL)),
        'qtd_recusados', COUNT(*) FILTER (WHERE i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL))
      FROM erp_os_diagnostico_item i WHERE i.os_id = p_os_id AND i.company_id = v_os.company_id),
    'fotos', CASE WHEN p_incluir_fotos THEN COALESCE((
        SELECT jsonb_agg(jsonb_build_object('foto_path', f.foto_path, 'descricao', f.descricao,
          'autor', f.criado_por_nome, 'data', f.created_at, 'etapa', f.etapa) ORDER BY f.created_at)
        FROM erp_os_registro_foto f WHERE f.os_id = p_os_id AND f.company_id = v_os.company_id), '[]'::jsonb) ELSE NULL END,
    'os', jsonb_build_object(
      'numero', v_os.numero, 'status', v_os.status, 'equipamento', v_os.equipamento, 'defeito_relatado', v_os.defeito_relatado,
      -- descrição opcional: sentinel/vazia → nomes dos serviços (ou null), nunca "Ordem de servico"
      'descricao_servico', v_desc_srv, 'diagnostico', v_os.diagnostico, 'solucao', v_os.solucao,
      'tecnico_nome', v_os.tecnico_nome, 'assinatura_cliente', v_os.assinatura_cliente, 'assinatura_data', v_os.assinatura_data,
      'data_abertura', v_os.data_abertura, 'data_conclusao', v_os.data_conclusao),
    'pedido', CASE WHEN v_ped.id IS NULL THEN NULL ELSE jsonb_build_object(
      'numero', v_ped.numero, 'data_pedido', v_ped.data_pedido, 'cliente_nome', v_ped.cliente_nome,
      'cliente_cnpj', COALESCE(v_doc_cadastro, v_ped.cliente_cnpj), 'subtotal', v_ped.subtotal, 'desconto_valor', v_ped.desconto_valor, 'total', v_ped.total) END,
    'parcelas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('numero', pa.numero, 'valor', pa.valor, 'vencimento', pa.vencimento,
        'forma_pagamento', pa.forma_pagamento) ORDER BY pa.numero)
      FROM erp_pedidos_parcelas pa WHERE pa.pedido_id = v_os.pedido_id), '[]'::jsonb));
END; $function$;
REVOKE ALL ON FUNCTION public.fn_os_imprimir_dados(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_imprimir_dados(uuid, boolean) TO authenticated, service_role;

-- ╔═══ (3) tipo Sped na busca de peças: a v2 passa a devolver tipo_item_sped (JOIN em erp_produtos; view é 1:1) ═══╗
CREATE OR REPLACE FUNCTION public.fn_oficina_pecas_buscar_v2(
  p_company_id uuid, p_termo text DEFAULT NULL::text, p_modo text DEFAULT 'contendo'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH termo AS (SELECT public.fn_texto_busca_norm(btrim(coalesce(p_termo, ''))) AS norm)
  SELECT coalesce(jsonb_agg(q.x ORDER BY q.ord, q.nome_ord), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', v.id, 'codigo', v.codigo, 'nome', v.nome, 'marca', v.marca, 'unidade', v.unidade,
      'preco_venda', v.preco_venda, 'estoque_atual', v.estoque_atual, 'status_estoque', v.status_estoque,
      'preco_custo_medio', v.preco_custo_medio, 'preco_custo', v.preco_custo,
      'tipo_item_sped', ep.tipo_item_sped) AS x,
      public.fn_oficina_busca_ord(t.norm, v.codigo, v.codigo_barras, v.nome) AS ord,
      v.nome AS nome_ord
    FROM v_erp_produtos_estoque v CROSS JOIN termo t
    LEFT JOIN erp_produtos ep ON ep.id = v.id AND ep.company_id = v.company_id
    WHERE v.company_id = p_company_id
      AND coalesce(v.ativo, true) = true
      AND coalesce(v.tipo, '') <> 'servico'
      AND (p_company_id IN (SELECT get_user_company_ids()) OR is_admin())
      AND public.fn_oficina_busca_casa(p_modo, t.norm, v.codigo, v.codigo_barras, v.nome, v.descricao)
    ORDER BY ord, v.nome
    LIMIT 20
  ) q;
$function$;
REVOKE ALL ON FUNCTION public.fn_oficina_pecas_buscar_v2(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_pecas_buscar_v2(uuid, text, text) TO authenticated, service_role;

-- ╔═══ (2) salvar itens: bloquear OS faturada/entregue/cancelada; ajustar/estornar o estoque de item já baixado ═══╗
CREATE OR REPLACE FUNCTION public.fn_oficina_diagnostico_salvar(p_company_id uuid, p_os_id uuid, p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_item jsonb; v_n int := 0; v_id uuid; v_ids uuid[] := ARRAY[]::uuid[]; v_bloqueados int := 0;
        v_prod uuid; v_custo numeric; v_pode_preco boolean; v_preco numeric;
        v_has_fiscal boolean; v_serv_fiscal uuid; v_auto_aprova boolean; v_modelo jsonb;
        v_status text; v_fat boolean; v_local uuid;
        v_old_qtd numeric; v_old_mov uuid; v_old_prod uuid; v_new_qtd numeric; v_delta numeric; v_del record;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;
  SELECT status, COALESCE(titulos_gerados,false) INTO v_status, v_fat FROM erp_os WHERE id = p_os_id AND company_id = p_company_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'OS nao encontrada nesta empresa');
  END IF;
  -- bloqueia edição de OS faturada (títulos gerados / NF→financeiro), entregue ou cancelada (mensagem clara)
  IF v_fat OR v_status IN ('entregue','cancelada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'os_bloqueada',
      'msg', 'Esta OS não pode ter os itens editados (faturada, entregue ou cancelada). Reabra ou estorne a nota/faturamento antes.');
  END IF;

  v_modelo := public.fn_oficina_modelo_atendimento(p_company_id);
  v_pode_preco := COALESCE((v_modelo->>'pode_preco')::boolean, false);
  v_auto_aprova := (v_modelo->>'modelo') = 'centralizado' AND COALESCE((v_modelo->>'trabalha_com_aprovacao')::boolean, true) = false;
  v_local := public.fn_estoque_local_principal(p_company_id);

  UPDATE erp_os SET
    diagnostico = nullif(btrim(coalesce(p_dados->>'diagnostico','')), ''),
    km = coalesce(nullif(p_dados->>'km','')::int, km),
    updated_at = now()
  WHERE id = p_os_id AND company_id = p_company_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_dados->'itens', '[]'::jsonb))
  LOOP
    IF length(btrim(coalesce(v_item->>'descricao',''))) = 0 THEN CONTINUE; END IF;
    v_id := nullif(v_item->>'id','')::uuid;
    v_preco := CASE WHEN v_pode_preco THEN nullif(v_item->>'preco','')::numeric ELSE NULL END;

    v_prod := nullif(v_item->>'produto_id','')::uuid;
    v_custo := CASE WHEN v_prod IS NOT NULL THEN (
        SELECT coalesce(ve.preco_custo_medio, ve.preco_custo)
        FROM v_erp_produtos_estoque ve
        WHERE ve.id = v_prod AND ve.company_id = p_company_id LIMIT 1
      ) ELSE NULL END;

    v_has_fiscal := (v_item ? 'servico_fiscal_id');
    v_serv_fiscal := CASE WHEN v_has_fiscal
      THEN (SELECT s.id FROM erp_servicos s WHERE s.id = nullif(v_item->>'servico_fiscal_id','')::uuid AND s.company_id = p_company_id)
      ELSE NULL END;

    IF v_id IS NOT NULL THEN
      -- estado anterior (p/ ajuste de estoque se o item já teve saída)
      SELECT COALESCE(quantidade,1), estoque_saida_mov_id, produto_id INTO v_old_qtd, v_old_mov, v_old_prod
        FROM erp_os_diagnostico_item WHERE id = v_id AND os_id = p_os_id AND company_id = p_company_id;
      v_new_qtd := coalesce(nullif(v_item->>'quantidade','')::numeric, 1);
      UPDATE erp_os_diagnostico_item SET
        tipo             = coalesce(nullif(v_item->>'tipo',''), tipo),
        servico_id       = nullif(v_item->>'servico_id','')::uuid,
        produto_id       = v_prod,
        descricao        = btrim(v_item->>'descricao'),
        quantidade       = v_new_qtd,
        tempo_estimado_h = nullif(v_item->>'tempo_estimado_h','')::numeric,
        severidade       = coalesce(nullif(v_item->>'severidade',''), severidade),
        observacao       = nullif(v_item->>'observacao',''),
        custo_unitario   = COALESCE(custo_unitario, v_custo),
        -- preço: não muda item aprovado por decisão do cliente; MAS no centralizado SEM aprovação (auto) pode mudar
        preco            = CASE WHEN v_preco IS NOT NULL AND (aprovado IS DISTINCT FROM true OR v_auto_aprova) THEN v_preco ELSE preco END,
        servico_fiscal_id = CASE WHEN v_has_fiscal THEN v_serv_fiscal ELSE servico_fiscal_id END,
        aprovado         = CASE WHEN v_auto_aprova AND aprovado IS NULL THEN true ELSE aprovado END,
        aprovado_em      = CASE WHEN v_auto_aprova AND aprovado IS NULL THEN now() ELSE aprovado_em END
      WHERE id = v_id AND os_id = p_os_id AND company_id = p_company_id;
      IF FOUND THEN
        v_ids := array_append(v_ids, v_id);
        -- item já baixado + quantidade mudou + mesmo produto → ajusta a saída pela diferença (nunca deixa o estoque errado)
        IF v_old_mov IS NOT NULL AND v_local IS NOT NULL AND v_old_prod IS NOT NULL AND v_old_prod = v_prod
           AND v_new_qtd IS DISTINCT FROM v_old_qtd THEN
          v_delta := round(v_new_qtd - v_old_qtd, 2);
          PERFORM public.fn_movimentar_estoque(
            p_produto_id := v_old_prod, p_local_id := v_local,
            p_tipo := CASE WHEN v_delta > 0 THEN 'saida' ELSE 'entrada' END,
            p_quantidade := abs(v_delta), p_custo_unitario := coalesce(v_custo, 0),
            p_motivo := 'Ajuste de item na OS (edição)', p_observacoes := 'OS edição de item',
            p_ref_tipo := 'os', p_ref_id := p_os_id, p_ref_numero := NULL);
        END IF;
      ELSE v_id := NULL; END IF;
    END IF;
    IF v_id IS NULL THEN
      INSERT INTO erp_os_diagnostico_item (company_id, os_id, tipo, servico_id, produto_id, descricao,
        quantidade, tempo_estimado_h, severidade, observacao, custo_unitario, ordem, criado_por, preco, servico_fiscal_id,
        aprovado, aprovado_em)
      VALUES (p_company_id, p_os_id, coalesce(nullif(v_item->>'tipo',''), 'servico'),
        nullif(v_item->>'servico_id','')::uuid, v_prod, btrim(v_item->>'descricao'),
        coalesce(nullif(v_item->>'quantidade','')::numeric, 1), nullif(v_item->>'tempo_estimado_h','')::numeric,
        coalesce(nullif(v_item->>'severidade',''), 'recomendado'), nullif(v_item->>'observacao',''), v_custo, v_n, auth.uid(), v_preco, v_serv_fiscal,
        CASE WHEN v_auto_aprova THEN true ELSE NULL END,
        CASE WHEN v_auto_aprova THEN now() ELSE NULL END)
      RETURNING id INTO v_id;
      v_ids := array_append(v_ids, v_id);
    END IF;
    v_n := v_n + 1;
  END LOOP;

  SELECT count(*) INTO v_bloqueados
  FROM erp_os_diagnostico_item d
  WHERE d.os_id = p_os_id AND d.company_id = p_company_id AND NOT (d.id = ANY(v_ids))
    AND ( EXISTS (SELECT 1 FROM erp_cotacoes_itens ci WHERE ci.origem_diag_item_id = d.id)
       OR EXISTS (SELECT 1 FROM erp_os_apontamento ap WHERE ap.diagnostico_item_id = d.id) );

  -- estorno de estoque dos itens que SERÃO excluídos e já tiveram saída (devolve ao estoque)
  IF v_local IS NOT NULL THEN
    FOR v_del IN
      SELECT di.produto_id, COALESCE(di.quantidade,1) AS qtd, COALESCE(di.custo_unitario,0) AS custo
      FROM erp_os_diagnostico_item di
      WHERE di.os_id = p_os_id AND di.company_id = p_company_id AND NOT (di.id = ANY(v_ids))
        AND di.estoque_saida_mov_id IS NOT NULL AND di.produto_id IS NOT NULL
        AND NOT ( EXISTS (SELECT 1 FROM erp_cotacoes_itens ci WHERE ci.origem_diag_item_id = di.id)
               OR EXISTS (SELECT 1 FROM erp_os_apontamento ap WHERE ap.diagnostico_item_id = di.id) )
    LOOP
      PERFORM public.fn_movimentar_estoque(
        p_produto_id := v_del.produto_id, p_local_id := v_local, p_tipo := 'entrada',
        p_quantidade := v_del.qtd, p_custo_unitario := v_del.custo,
        p_motivo := 'Estorno de item excluído da OS', p_observacoes := 'OS exclusão de item',
        p_ref_tipo := 'os', p_ref_id := p_os_id, p_ref_numero := NULL);
    END LOOP;
  END IF;

  BEGIN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    SELECT p_company_id, auth.uid(), (SELECT email FROM users WHERE id = auth.uid()),
           'erp_os_diagnostico_item', d.id::text, 'EXCLUIU_ITEM',
           jsonb_build_object('os_id', p_os_id, 'tipo', d.tipo, 'descricao', d.descricao,
                              'quantidade', d.quantidade, 'preco', d.preco,
                              'produto_id', d.produto_id, 'servico_id', d.servico_id),
           NULL
    FROM erp_os_diagnostico_item d
    WHERE d.os_id = p_os_id AND d.company_id = p_company_id AND NOT (d.id = ANY(v_ids))
      AND NOT ( EXISTS (SELECT 1 FROM erp_cotacoes_itens ci WHERE ci.origem_diag_item_id = d.id)
             OR EXISTS (SELECT 1 FROM erp_os_apontamento ap WHERE ap.diagnostico_item_id = d.id) );
  EXCEPTION WHEN OTHERS THEN NULL; END;

  DELETE FROM erp_os_diagnostico_item d
  WHERE d.os_id = p_os_id AND d.company_id = p_company_id AND NOT (d.id = ANY(v_ids))
    AND NOT ( EXISTS (SELECT 1 FROM erp_cotacoes_itens ci WHERE ci.origem_diag_item_id = d.id)
           OR EXISTS (SELECT 1 FROM erp_os_apontamento ap WHERE ap.diagnostico_item_id = d.id) );

  IF v_auto_aprova THEN PERFORM public.fn_os_recalcular_total_interno(p_os_id); END IF;

  RETURN jsonb_build_object('ok', true, 'os_id', p_os_id, 'itens', v_n, 'nao_removidos', v_bloqueados);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_diagnostico_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_diagnostico_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

-- ╔═══ AJUDA "?" RD-95 (descrição opcional na criação da OS) ═══╗
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT 'oficina.os.descricao_servico', 'Oficina · OS', 'Descrição do serviço (opcional)',
  'O que será feito na OS. É opcional — pode deixar em branco e descrever pelos itens.',
  'Aparece na impressão/PDF. Em branco, usa os nomes dos serviços lançados.',
  'Troca de pastilhas dianteiras.', 'Achar que é obrigatório — não é mais.', 5, '/dashboard/os', 'oficina', 'publicado'
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
