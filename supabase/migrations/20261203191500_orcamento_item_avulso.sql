-- Orçamento · ITEM AVULSO (texto livre) nos itens do orçamento (P0 · CEO 01/12 17:18).
-- ADITIVA: coluna avulso (marca a linha digitada à mão) em erp_orcamentos_itens e erp_pedidos_itens; estende as DUAS
-- check-constraints de referência para aceitar TAMBÉM serviço avulso (servico sem servico_id, com descrição); grava/
-- converte o avulso (fn_orcamento_salvar_itens, fn_converter_orcamento_em_pedido); ajuda "?" (RD-95). Produto avulso já
-- era aceito (produto sem produto_id, com produto_nome). Nenhum caso existente muda — só acrescenta um OR.

-- 1) coluna avulso nas duas tabelas de item
ALTER TABLE public.erp_orcamentos_itens ADD COLUMN IF NOT EXISTS avulso boolean NOT NULL DEFAULT false;
ALTER TABLE public.erp_pedidos_itens    ADD COLUMN IF NOT EXISTS avulso boolean NOT NULL DEFAULT false;

-- 2) check de referência: + caso de SERVIÇO AVULSO (servico sem cadastro, com descrição). Casos antigos intactos.
ALTER TABLE public.erp_orcamentos_itens DROP CONSTRAINT IF EXISTS chk_orc_item_ref_compativel;
ALTER TABLE public.erp_orcamentos_itens ADD CONSTRAINT chk_orc_item_ref_compativel CHECK (
     (tipo_item = 'produto' AND produto_id IS NOT NULL)
  OR (tipo_item = 'servico' AND servico_id IS NOT NULL)
  OR (tipo_item = 'produto' AND produto_id IS NULL AND produto_nome IS NOT NULL)
  OR (tipo_item = 'despesa' AND produto_nome IS NOT NULL AND produto_id IS NULL AND servico_id IS NULL)
  OR (tipo_item = 'servico' AND servico_id IS NULL AND avulso AND coalesce(btrim(servico_descricao),'') <> '')
);

ALTER TABLE public.erp_pedidos_itens DROP CONSTRAINT IF EXISTS chk_ped_item_ref_compativel;
ALTER TABLE public.erp_pedidos_itens ADD CONSTRAINT chk_ped_item_ref_compativel CHECK (
     (tipo_item = 'produto' AND produto_id IS NOT NULL)
  OR (tipo_item = 'servico' AND servico_id IS NOT NULL)
  OR (tipo_item = 'produto' AND produto_id IS NULL AND produto_nome IS NOT NULL)
  OR (tipo_item = 'servico' AND servico_id IS NULL AND avulso AND coalesce(btrim(servico_descricao),'') <> '')
);

-- 3) salvar itens: grava a coluna avulso (serviço avulso já serializa com servico_id vazio + servico_descricao).
CREATE OR REPLACE FUNCTION public.fn_orcamento_salvar_itens(p_orcamento_id uuid, p_itens jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_status text; v_company uuid; v_pode boolean;
        v_item jsonb; v_count int:=0; v_total_antes numeric; v_total_depois numeric; v_nome text;
        v_qtd numeric; v_preco numeric; v_dpct numeric; v_dval numeric; v_sub numeric;
        v_tipo text; v_aliq numeric; v_valor_iss numeric;
BEGIN
  SELECT status, company_id, total INTO v_status, v_company, v_total_antes
  FROM erp_orcamentos WHERE id=p_orcamento_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Orçamento não encontrado'); END IF;
  IF v_company NOT IN (SELECT get_user_company_ids()) AND NOT is_admin() THEN
    RETURN jsonb_build_object('ok',false,'erro','Sem acesso'); END IF;
  v_pode := v_status IN ('rascunho','revisao','enviado','visualizado');
  IF NOT v_pode THEN
    RETURN jsonb_build_object('ok',false,'erro','Orçamento aprovado é imutável — a alteração agora é no pedido.'); END IF;
  DELETE FROM erp_orcamentos_itens WHERE orcamento_id=p_orcamento_id;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens) LOOP
    v_qtd  := COALESCE((v_item->>'quantidade')::numeric,1);
    v_preco:= COALESCE((v_item->>'preco_unitario')::numeric,0);
    v_dpct := COALESCE((v_item->>'desconto_percentual')::numeric,0);
    v_dval := COALESCE((v_item->>'desconto_valor')::numeric,0);
    v_sub  := GREATEST((v_qtd*v_preco) - (v_qtd*v_preco*v_dpct/100) - v_dval, 0);
    v_tipo := COALESCE(v_item->>'tipo_item','produto');
    v_aliq := NULLIF(v_item->>'aliquota_iss','')::numeric;
    v_valor_iss := CASE WHEN v_tipo='servico' AND COALESCE(v_aliq,0)>0 THEN round(v_sub*v_aliq/100, 2) ELSE NULL END;
    INSERT INTO erp_orcamentos_itens(
      orcamento_id,company_id,ordem,produto_id,produto_codigo,produto_nome,produto_descricao,
      unidade,quantidade,preco_unitario,preco_custo,desconto_percentual,desconto_valor,subtotal,
      observacoes,tipo_item,servico_id,servico_codigo,servico_descricao,
      margem_percentual,bdi_percentual,aliquota_iss,iss_retido,valor_iss,setor_id,centro_custo_id,
      categoria_despesa,frente,reembolsavel,avulso)
    VALUES(
      p_orcamento_id,v_company,v_count,
      CASE WHEN v_tipo='despesa' THEN NULL ELSE NULLIF(v_item->>'produto_id','')::uuid END,
      v_item->>'produto_codigo',v_item->>'produto_nome',v_item->>'produto_descricao',
      COALESCE(v_item->>'unidade','UN'),v_qtd,v_preco,COALESCE((v_item->>'preco_custo')::numeric,0),
      v_dpct,v_dval,v_sub,v_item->>'observacoes',v_tipo,
      CASE WHEN v_tipo='despesa' THEN NULL ELSE NULLIF(v_item->>'servico_id','')::uuid END,
      v_item->>'servico_codigo',v_item->>'servico_descricao',
      NULLIF(v_item->>'margem_percentual','')::numeric, NULLIF(v_item->>'bdi_percentual','')::numeric,
      v_aliq,
      CASE WHEN v_tipo='servico' THEN NULLIF(v_item->>'iss_retido','')::boolean ELSE NULL END,
      v_valor_iss,
      NULLIF(v_item->>'setor_id','')::uuid,NULLIF(v_item->>'centro_custo_id','')::uuid,
      CASE WHEN v_tipo='despesa' THEN NULLIF(v_item->>'categoria_despesa','') ELSE NULL END,
      NULLIF(v_item->>'frente',''),
      CASE WHEN v_tipo='despesa' THEN NULLIF(v_item->>'reembolsavel','')::boolean ELSE NULL END,
      COALESCE((v_item->>'avulso')::boolean, false));
    v_count:=v_count+1;
  END LOOP;
  SELECT total INTO v_total_depois FROM erp_orcamentos WHERE id=p_orcamento_id;
  SELECT COALESCE(raw_user_meta_data->>'full_name', email) INTO v_nome FROM auth.users WHERE id=auth.uid();
  INSERT INTO erp_orcamento_historico(orcamento_id,company_id,evento,detalhe,usuario_id,usuario_nome,metadata)
  VALUES(p_orcamento_id,v_company,'itens_alterados',v_count||' item(ns) salvos',auth.uid(),v_nome,
    jsonb_build_object('total_antes',v_total_antes,'total_depois',v_total_depois,'itens',v_count));
  RETURN jsonb_build_object('ok',true,'itens',v_count,'total',v_total_depois);
END; $function$;
REVOKE ALL ON FUNCTION public.fn_orcamento_salvar_itens(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_orcamento_salvar_itens(uuid,jsonb) TO authenticated, service_role;

-- 4) conversão em pedido: copia a coluna avulso (o serviço avulso passa pelo novo check de erp_pedidos_itens).
CREATE OR REPLACE FUNCTION public.fn_converter_orcamento_em_pedido(p_orcamento_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pedido_id uuid;
  v_orc record;
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
  v_base text;
  v_numero text;
  v_sufixo text;
  v_n int := 1;
  v_ativo text;
BEGIN
  SELECT * INTO v_orc FROM erp_orcamentos WHERE id = p_orcamento_id FOR UPDATE;
  IF v_orc IS NULL THEN
    RAISE EXCEPTION 'Orçamento não encontrado.';
  END IF;
  IF NOT (v_interno OR auth.role() = 'service_role' OR v_orc.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode = '42501';
  END IF;
  IF v_orc.status NOT IN ('rascunho', 'enviado', 'visualizado', 'aprovado') THEN
    RAISE EXCEPTION 'Este orçamento não pode virar pedido na situação atual (%).', v_orc.status;
  END IF;
  IF v_orc.pedido_id IS NOT NULL THEN
    RAISE EXCEPTION 'Este orçamento já foi convertido em pedido.';
  END IF;

  SELECT numero INTO v_ativo FROM erp_pedidos
   WHERE orcamento_origem_id = p_orcamento_id
     AND status NOT IN ('revertido', 'cancelado')
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Este orçamento já tem o pedido % em andamento.', COALESCE(v_ativo, '');
  END IF;

  v_base := 'PED-' || COALESCE(v_orc.numero, p_orcamento_id::text);
  v_numero := left(v_base, 20);
  WHILE EXISTS (SELECT 1 FROM erp_pedidos WHERE company_id = v_orc.company_id AND numero = v_numero) LOOP
    v_n := v_n + 1;
    IF v_n > 99 THEN
      RAISE EXCEPTION 'Não foi possível gerar o número do pedido para este orçamento.';
    END IF;
    v_sufixo := '-' || v_n;
    v_numero := left(v_base, 20 - length(v_sufixo)) || v_sufixo;
  END LOOP;

  INSERT INTO erp_pedidos (
    company_id, numero, orcamento_origem_id, cliente_id, cliente_nome,
    cliente_cnpj, cliente_email, cliente_telefone, data_pedido, status,
    vendedor_id, vendedor_nome, comissao_percentual,
    condicao_pagamento, forma_pagamento, prazo_entrega_dias,
    frete_tipo, frete_valor,
    subtotal, desconto_percentual, desconto_valor, acrescimo_valor, total,
    observacoes, observacoes_internas,
    obra_id, obra_cno, obra_logradouro, obra_numero, obra_complemento,
    obra_bairro, obra_cidade, obra_uf, obra_cep, obra_codigo_ibge,
    created_by
  )
  VALUES (
    v_orc.company_id,
    v_numero,
    v_orc.id,
    v_orc.cliente_id, v_orc.cliente_nome, v_orc.cliente_cnpj,
    v_orc.cliente_email, v_orc.cliente_telefone, CURRENT_DATE, 'aberto',
    v_orc.vendedor_id, v_orc.vendedor_nome, v_orc.comissao_percentual,
    v_orc.condicao_pagamento, v_orc.forma_pagamento, v_orc.prazo_entrega_dias,
    v_orc.frete_tipo, v_orc.frete_valor,
    v_orc.subtotal, v_orc.desconto_percentual, v_orc.desconto_valor,
    v_orc.acrescimo_valor, v_orc.total,
    v_orc.observacoes, v_orc.observacoes_internas,
    v_orc.obra_id, v_orc.obra_cno, v_orc.obra_logradouro, v_orc.obra_numero, v_orc.obra_complemento,
    v_orc.obra_bairro, v_orc.obra_cidade, v_orc.obra_uf, v_orc.obra_cep, v_orc.obra_codigo_ibge,
    auth.uid()
  )
  RETURNING id INTO v_pedido_id;

  INSERT INTO erp_pedidos_itens (
    pedido_id, company_id, ordem,
    tipo_item, servico_id, servico_codigo, servico_descricao,
    produto_id, produto_codigo,
    produto_nome, produto_descricao, unidade, quantidade,
    preco_unitario, preco_custo, desconto_percentual, desconto_valor,
    subtotal, margem_percentual, observacoes, avulso
  )
  SELECT
    v_pedido_id, company_id, ordem,
    COALESCE(tipo_item, 'produto'), servico_id, servico_codigo, servico_descricao,
    produto_id, produto_codigo,
    produto_nome, produto_descricao, unidade, quantidade,
    preco_unitario, preco_custo, desconto_percentual, desconto_valor,
    subtotal, margem_percentual, observacoes, COALESCE(avulso, false)
  FROM erp_orcamentos_itens
  WHERE orcamento_id = p_orcamento_id AND excluido_em IS NULL
  ORDER BY ordem ASC NULLS LAST;

  UPDATE erp_orcamentos
  SET status = 'convertido', pedido_id = v_pedido_id,
      convertido_em = NOW(), updated_at = NOW()
  WHERE id = p_orcamento_id;

  INSERT INTO erp_orcamento_historico (
    orcamento_id, company_id, evento, detalhe, usuario_id, metadata
  ) VALUES (
    p_orcamento_id, v_orc.company_id, 'convertido_pedido',
    'Convertido no pedido ' || v_numero, auth.uid(),
    jsonb_build_object('pedido_id', v_pedido_id, 'numero', v_numero, 'status_origem', v_orc.status)
  );

  RETURN v_pedido_id;
END $function$;
REVOKE ALL ON FUNCTION public.fn_converter_orcamento_em_pedido(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_converter_orcamento_em_pedido(uuid) TO authenticated, service_role;

-- 5) Ajuda "?" (RD-95) dos campos novos da linha avulsa.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('orcamentos.item.avulso','/dashboard/orcamentos','Itens','Item avulso (texto livre)',
  'Um item que você digita à mão, sem buscar no catálogo de serviços nem no cadastro de produtos.',
  'Permite orçar um serviço ou venda que ainda não está cadastrado, com descrição, quantidade, unidade, preço e desconto próprios — entra no total como qualquer outra linha.',
  'Remoção de entulho · 2 VB × R$ 350,00 · 10% de desconto.',
  'Usar item avulso para algo que já existe no catálogo: prefira buscar, para manter preço e histórico.', 'projetos', 30, 'publicado'),
 ('orcamentos.item.avulso_natureza','/dashboard/orcamentos','Itens','Natureza do item avulso',
  'Escolha Serviço (mão de obra, execução) ou Produto (mercadoria). O padrão é Serviço.',
  'Separa serviço de produto para o cálculo fiscal e os relatórios; na nota, serviço pede código do serviço e produto pede NCM.',
  'Serviço — para "Remoção de entulho"; Produto — para "Saco de cimento avulso".',
  'Marcar como Produto um serviço (ou vice-versa): confere antes de emitir a nota.', 'projetos', 31, 'publicado'),
 ('orcamentos.item.unidade','/dashboard/orcamentos','Itens','Unidade',
  'A unidade de medida do item (UN, M², M, H, DIA, KG, VB para verba, SV para serviço). Pode digitar uma nova.',
  'Diz em que o item é medido e multiplica pela quantidade no subtotal.',
  'M² para piso; VB para uma verba fechada; H para hora de mão de obra.',
  'Deixar a unidade errada muda a leitura do orçamento (ex.: M em vez de M²).', 'projetos', 32, 'publicado'),
 ('orcamentos.item.preco_unitario','/dashboard/orcamentos','Itens','Preço unitário',
  'O preço de UMA unidade do item, em reais.',
  'Multiplicado pela quantidade (menos o desconto) forma o subtotal do item e soma no total do orçamento.',
  'R$ 350,00 por VB; R$ 42,90 por M².',
  'Informar o valor total no lugar do unitário: aqui é o preço de 1 unidade.', 'projetos', 33, 'publicado'),
 ('orcamentos.item.desconto','/dashboard/orcamentos','Itens','Desconto (%)',
  'O desconto desta linha, em porcentagem de 0 a 100.',
  'Reduz o subtotal do item: subtotal = quantidade × preço × (1 − desconto/100).',
  '10 para 10% de desconto.',
  'Passar de 100% ou pôr número negativo: o desconto fica entre 0 e 100.', 'projetos', 34, 'publicado')
ON CONFLICT (chave) DO NOTHING;
