-- Memória EDITÁVEL por fornecedor+item: CFOP de entrada + unidade/fator de conversão
-- ----------------------------------------------------------------------------------
-- Núcleo/compras (todas as empresas). NÃO trava nada: é sugestão lembrada, sempre editável na nota.
-- O de-para erp_produto_depara_fornecedor (company_id + fornecedor_cnpj + codigo_fornecedor) já lembra o
-- PRODUTO e o fator; aqui ele passa a lembrar também o CFOP de entrada. A memória entra como DEFAULT nas
-- notas futuras (via trigger), mas o operador troca na nota quando quiser, e a troca atualiza a memória.
--
-- Parte A · coluna cfop_entrada no de-para (unidade_fornecedor/fator_conversao já existem). Aditiva/idempotente.
-- Parte B · gravar a memória ao editar na nota (fn_nfe_item_set_cfop_entrada + nova fn_nfe_item_set_conversao).
-- Parte C · aplicar a memória como DEFAULT editável no trigger tg_nfe_item_cfop_entrada (memória antes do genérico).
-- Chave única do de-para: (company_id, fornecedor_cnpj, codigo_fornecedor) — a mesma usada por fn_nfe_item_vincular.

-- ── Parte A ────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE erp_produto_depara_fornecedor ADD COLUMN IF NOT EXISTS cfop_entrada text;

-- ── Parte B · CFOP de entrada: edita o item e lembra no de-para (editável) ───────────────────────
CREATE OR REPLACE FUNCTION public.fn_nfe_item_set_cfop_entrada(p_item_id uuid, p_cfop_entrada text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_cfop text := btrim(COALESCE(p_cfop_entrada,'')); v_cat text;
        v_cnpj text; v_codigo text; v_produto uuid; v_ncm text; v_descr text;
BEGIN
  SELECT n.company_id, regexp_replace(COALESCE(n.emitente_cnpj,''),'\D','','g'),
         i.codigo_produto, i.produto_id, i.ncm, i.descricao
    INTO v_company, v_cnpj, v_codigo, v_produto, v_ncm, v_descr
    FROM erp_nfe_recebidas_itens i
    JOIN erp_nfe_recebidas n ON n.id = i.nfe_recebida_id
   WHERE i.id = p_item_id;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'item nao encontrado'); END IF;
  IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao'); END IF;

  -- CFOP de ENTRADA começa com 1 (dentro do estado) ou 2 (de fora) e tem 4 dígitos.
  IF v_cfop !~ '^[12]\d{3}$' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cfop_invalido',
      'detalhe', 'O CFOP de entrada começa com 1 (dentro do estado) ou 2 (de fora) e tem 4 dígitos.'); END IF;

  v_cat := fn_cfop_categoria(v_cfop, v_company);  -- recalcula a categoria sugerida pelo novo CFOP
  UPDATE erp_nfe_recebidas_itens
     SET cfop_entrada = v_cfop, categoria_codigo = v_cat
   WHERE id = p_item_id;

  -- MEMÓRIA editável por fornecedor+item: lembra o CFOP de entrada para as próximas notas deste fornecedor.
  IF v_cnpj <> '' AND NULLIF(btrim(COALESCE(v_codigo,'')),'') IS NOT NULL THEN
    IF v_produto IS NOT NULL THEN
      INSERT INTO erp_produto_depara_fornecedor
        (company_id, fornecedor_cnpj, codigo_fornecedor, produto_id, ncm, descricao_fornecedor, cfop_entrada, criado_por)
      VALUES (v_company, v_cnpj, v_codigo, v_produto, v_ncm, v_descr, v_cfop, auth.uid())
      ON CONFLICT (company_id, fornecedor_cnpj, codigo_fornecedor)
      DO UPDATE SET cfop_entrada = EXCLUDED.cfop_entrada;
    ELSE
      -- sem produto vinculado o de-para não pode nascer (produto_id é obrigatório): só atualiza se já existir
      UPDATE erp_produto_depara_fornecedor
         SET cfop_entrada = v_cfop
       WHERE company_id = v_company
         AND regexp_replace(COALESCE(fornecedor_cnpj,''),'\D','','g') = v_cnpj
         AND codigo_fornecedor = v_codigo;
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'cfop_entrada', v_cfop, 'categoria_codigo', v_cat,
    'memoria_fornecedor', (v_cnpj <> '' AND NULLIF(btrim(COALESCE(v_codigo,'')),'') IS NOT NULL));
END $function$;

REVOKE ALL ON FUNCTION public.fn_nfe_item_set_cfop_entrada(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nfe_item_set_cfop_entrada(uuid, text) TO authenticated, service_role;

-- ── Parte B · unidade/fator de conversão: edita o item e lembra no de-para (editável) ─────────────
CREATE OR REPLACE FUNCTION public.fn_nfe_item_set_conversao(p_item_id uuid, p_unidade_fornecedor text, p_fator_conversao numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_cnpj text; v_codigo text; v_produto uuid; v_ncm text; v_descr text;
        v_un text := NULLIF(btrim(COALESCE(p_unidade_fornecedor,'')),''); v_fator numeric := p_fator_conversao;
BEGIN
  SELECT n.company_id, regexp_replace(COALESCE(n.emitente_cnpj,''),'\D','','g'),
         i.codigo_produto, i.produto_id, i.ncm, i.descricao
    INTO v_company, v_cnpj, v_codigo, v_produto, v_ncm, v_descr
    FROM erp_nfe_recebidas_itens i
    JOIN erp_nfe_recebidas n ON n.id = i.nfe_recebida_id
   WHERE i.id = p_item_id;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'item nao encontrado'); END IF;
  IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao'); END IF;
  IF v_fator IS NOT NULL AND v_fator <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'fator_invalido',
      'detalhe', 'O fator de conversão precisa ser maior que zero.'); END IF;

  -- grava a unidade recebida no item (não trava: editável)
  IF v_un IS NOT NULL THEN
    UPDATE erp_nfe_recebidas_itens SET unidade = v_un WHERE id = p_item_id;
  END IF;

  -- MEMÓRIA por fornecedor+item (só com produto vinculado — produto_id é obrigatório no de-para)
  IF v_cnpj <> '' AND NULLIF(btrim(COALESCE(v_codigo,'')),'') IS NOT NULL THEN
    IF v_produto IS NOT NULL THEN
      INSERT INTO erp_produto_depara_fornecedor
        (company_id, fornecedor_cnpj, codigo_fornecedor, produto_id, ncm, descricao_fornecedor, unidade_fornecedor, fator_conversao, criado_por)
      VALUES (v_company, v_cnpj, v_codigo, v_produto, v_ncm, v_descr, v_un, v_fator, auth.uid())
      ON CONFLICT (company_id, fornecedor_cnpj, codigo_fornecedor)
      DO UPDATE SET unidade_fornecedor = COALESCE(EXCLUDED.unidade_fornecedor, erp_produto_depara_fornecedor.unidade_fornecedor),
                    fator_conversao    = COALESCE(EXCLUDED.fator_conversao,    erp_produto_depara_fornecedor.fator_conversao);
    ELSE
      UPDATE erp_produto_depara_fornecedor
         SET unidade_fornecedor = COALESCE(v_un, unidade_fornecedor),
             fator_conversao    = COALESCE(v_fator, fator_conversao)
       WHERE company_id = v_company
         AND regexp_replace(COALESCE(fornecedor_cnpj,''),'\D','','g') = v_cnpj
         AND codigo_fornecedor = v_codigo;
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'unidade_fornecedor', v_un, 'fator_conversao', v_fator,
    'memoria_fornecedor', (v_produto IS NOT NULL AND v_cnpj <> '' AND NULLIF(btrim(COALESCE(v_codigo,'')),'') IS NOT NULL));
END $function$;

REVOKE ALL ON FUNCTION public.fn_nfe_item_set_conversao(uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nfe_item_set_conversao(uuid, text, numeric) TO authenticated, service_role;

-- ── Parte C · aplicar a memória como DEFAULT editável ─────────────────────────────────────────────
-- O trigger dispara BEFORE INSERT OR UPDATE OF cfop (NÃO em UPDATE de cfop_entrada), então a edição manual
-- do CFOP de entrada na nota continua NÃO sendo sobrescrita → segue editável. Aqui, ao nascer o item (ou se o
-- cfop mudar), o CFOP de entrada vem da MEMÓRIA do fornecedor+item quando existir; senão, da conversão genérica.
CREATE OR REPLACE FUNCTION public.tg_nfe_item_cfop_entrada()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE v_emit text; v_comp text; v_cnpj text; v_ent text; v_mem text;
BEGIN
  SELECT n.emitente_uf, regexp_replace(COALESCE(n.emitente_cnpj,''),'\D','','g'),
         upper(btrim(split_part(c.cidade_estado,'/',2)))
    INTO v_emit, v_cnpj, v_comp
    FROM erp_nfe_recebidas n JOIN companies c ON c.id = n.company_id
   WHERE n.id = NEW.nfe_recebida_id;

  -- memória do fornecedor+item primeiro (sugestão lembrada, editável depois)
  IF v_cnpj <> '' AND NULLIF(btrim(COALESCE(NEW.codigo_produto,'')),'') IS NOT NULL THEN
    SELECT NULLIF(btrim(COALESCE(cfop_entrada,'')),'') INTO v_mem
      FROM erp_produto_depara_fornecedor
     WHERE company_id = NEW.company_id
       AND regexp_replace(COALESCE(fornecedor_cnpj,''),'\D','','g') = v_cnpj
       AND codigo_fornecedor = NEW.codigo_produto
       AND cfop_entrada IS NOT NULL
     LIMIT 1;
  END IF;

  v_ent := COALESCE(v_mem, fn_cfop_para_entrada(NEW.cfop, v_emit, v_comp, NEW.company_id));
  NEW.cfop_entrada := v_ent;
  IF v_ent IS NOT NULL THEN NEW.categoria_codigo := fn_cfop_categoria(v_ent, NEW.company_id); END IF;
  RETURN NEW;
END $function$;

-- ── RD-95 · ajuda ────────────────────────────────────────────────────────────────────────────────
-- As chaves das colunas CFOP de entrada / unidade / fator já existem (item_cfop_entrada, item_unidade_estoque,
-- item_fator_conversao). Nenhuma chave nova é necessária.

-- ── Blueprint tela 437 ─────────────────────────────────────────────────────────────────────────────
INSERT INTO blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline)
SELECT 'gestao_empresarial', 437, 'Documentos Recebidos (NF-e) — Conferência de entrada',
       '/dashboard/compras/documentos-recebidos',
       'Memória editável por fornecedor+item: o CFOP de entrada e a unidade/fator de conversão ficam lembrados no de-para do fornecedor e entram como sugestão nas notas futuras do mesmo fornecedor+item; nunca travam — o operador troca na nota e a troca atualiza a memória.',
       'funcao', 'essencial', 'atendido',
       'erp_produto_depara_fornecedor.cfop_entrada + fn_nfe_item_set_cfop_entrada/fn_nfe_item_set_conversao (upsert) + tg_nfe_item_cfop_entrada (memória antes do genérico)'
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_requisito
  WHERE tela_num = 437 AND requisito LIKE 'Memória editável por fornecedor+item:%'
);
