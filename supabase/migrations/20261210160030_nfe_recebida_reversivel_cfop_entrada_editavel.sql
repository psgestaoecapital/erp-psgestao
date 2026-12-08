-- Núcleo/fiscal · NF-e recebida totalmente reversível e editável (origem R.R Serviços / Tryo · #5730)
-- Tela do blueprint: Documentos Recebidos (NF-e) — Conferência de entrada (/dashboard/compras/documentos-recebidos).
--
-- Causa-raiz provada (RD-38), nota 18179 da R.R (CNPJ 42.261.213…/0003-48, chave …181791001148860):
--   o único título a pagar da nota (import_hash 'nfe:<chave>:total') foi EXCLUÍDO (deleted_at preenchido,
--   status 'vencido'), mas lancado_pagar=true. Com isso:
--     (A) o estorno via v_pagar_ids pegava esse título excluído e a GUARDA 1 (status <> 'aberto') travava com
--         "título já pago ou conciliado" — não dava nem para estornar;
--     (B) a re-geração do financeiro era barrada pela guarda inicial (lancado_pagar) e pela idempotência por
--         import_hash, que achavam o título excluído e pulavam a criação.
--   (C) o CFOP de entrada do item (uso/consumo × comercialização) não era editável na tela.
--
-- O fix (aditivo, idempotente): filtrar deleted_at IS NULL nas duas funções, reconsiderar "já lançado" por título
-- ATIVO e abrir a edição manual do CFOP de entrada por item. Assinaturas, SECURITY DEFINER, search_path e GRANTs
-- vivos preservados (conferidos em pg_get_functiondef e pg_proc.proacl).

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- PARTE A · Estorno robusto — ignora títulos já EXCLUÍDOS ao montar v_pagar_ids (os dois ramos)
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_nfe_recebida_estornar_entrada(p_nfe_recebida_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v            erp_nfe_recebidas%ROWTYPE;
  r            record;
  v_pagar_ids  uuid[] := '{}';
  v_hash_total text;
  v_custo_depois numeric;
  v_custo_antes  numeric;
  v_mov_estornados int := 0;
  v_titulos_cancelados int := 0;
  v_snapshot   jsonb;
BEGIN
  IF COALESCE(btrim(p_motivo), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio',
      'detalhe', 'Informe o motivo do estorno.');
  END IF;

  SELECT * INTO v FROM erp_nfe_recebidas WHERE id = p_nfe_recebida_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nota_nao_encontrada');
  END IF;
  IF NOT (v.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao');
  END IF;

  IF COALESCE(v.estoque_status, 'pendente') NOT IN ('completo', 'parcial')
     AND NOT COALESCE(v.lancado_pagar, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nada_a_estornar',
      'detalhe', 'A nota não tem entrada de estoque nem título a pagar lançado.');
  END IF;

  v_hash_total := 'nfe:' || COALESCE(v.chave_acesso, '') || ':total';

  -- títulos ligados à nota: duplicatas (pagar_id) + título único "total" (import_hash).
  -- #5730 · só contam os títulos ATIVOS (deleted_at IS NULL): um título já excluído não pode travar o estorno.
  SELECT COALESCE(array_agg(DISTINCT pid), '{}') INTO v_pagar_ids FROM (
    SELECT dup.pagar_id AS pid FROM erp_nfe_recebidas_duplicatas dup
      JOIN erp_pagar pg ON pg.id = dup.pagar_id AND pg.company_id = dup.company_id AND pg.deleted_at IS NULL
      WHERE dup.nfe_recebida_id = v.id AND dup.company_id = v.company_id AND dup.pagar_id IS NOT NULL
    UNION
    SELECT id FROM erp_pagar
      WHERE company_id = v.company_id AND v.chave_acesso IS NOT NULL AND import_hash = v_hash_total
        AND deleted_at IS NULL
  ) t;

  -- GUARDA 1 · nenhum título pode estar pago/conciliado/com baixa/não-aberto
  IF array_length(v_pagar_ids, 1) IS NOT NULL AND EXISTS (
    SELECT 1 FROM erp_pagar p WHERE p.id = ANY(v_pagar_ids)
      AND (p.status <> 'aberto' OR COALESCE(p.valor_pago, 0) <> 0 OR p.data_pagamento IS NOT NULL
           OR COALESCE(p.conciliado, false) OR p.movimento_banco_id IS NOT NULL)
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_pago_ou_conciliado',
      'detalhe', 'Há título a pagar já pago ou conciliado. Desfaça o pagamento/conciliação antes de estornar.');
  END IF;

  -- GUARDA 2 · cada movimento de entrada desta nota precisa ser o ÚLTIMO do produto e o saldo não pode
  -- ter sido consumido — senão a reversão (inclusive do custo médio) não é provável. Trava o produto.
  FOR r IN
    SELECT m.* FROM erp_estoque_movimentacoes m
     WHERE m.ref_id = v.id AND m.ref_tipo = 'nfe_recebida' AND m.tipo = 'entrada' AND m.company_id = v.company_id
  LOOP
    PERFORM 1 FROM erp_produtos WHERE id = r.produto_id AND company_id = v.company_id FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM erp_estoque_movimentacoes m2
       WHERE m2.produto_id = r.produto_id AND m2.company_id = v.company_id AND m2.id <> r.id
         AND (m2.data_movimento > r.data_movimento
              OR (m2.data_movimento = r.data_movimento AND m2.id > r.id))
    ) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'itens_movimentados_apos_entrada',
        'detalhe', 'Houve outra movimentação de estoque após esta entrada; o estorno automático poderia deixar o custo médio incorreto. Faça o estorno manual com o Eng. Chefe.');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM erp_produtos p WHERE p.id = r.produto_id AND p.company_id = v.company_id
        AND COALESCE(p.estoque_atual, 0) >= r.quantidade
    ) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'estoque_insuficiente',
        'detalhe', 'O saldo atual é menor que a quantidade da entrada; itens já consumidos. Faça o estorno manual.');
    END IF;
  END LOOP;

  -- ── passou nas guardas: snapshot antes de alterar ─────────────────────────────────────────────────────────────
  v_snapshot := jsonb_build_object(
    'nota', to_jsonb(v) - 'xml_raw',
    'itens', (SELECT COALESCE(jsonb_agg(to_jsonb(i)), '[]'::jsonb)
                FROM erp_nfe_recebidas_itens i WHERE i.nfe_recebida_id = v.id),
    'duplicatas', (SELECT COALESCE(jsonb_agg(to_jsonb(d)), '[]'::jsonb)
                FROM erp_nfe_recebidas_duplicatas d WHERE d.nfe_recebida_id = v.id),
    'movimentos', (SELECT COALESCE(jsonb_agg(to_jsonb(m)), '[]'::jsonb)
                FROM erp_estoque_movimentacoes m
                WHERE m.ref_id = v.id AND m.ref_tipo = 'nfe_recebida' AND m.tipo = 'entrada'),
    'titulos', (SELECT COALESCE(jsonb_agg(to_jsonb(p)), '[]'::jsonb)
                FROM erp_pagar p WHERE p.id = ANY(v_pagar_ids))
  );

  -- 1) estoque: devolve a quantidade (SAÍDA de estorno) e restaura o custo médio anterior à entrada
  FOR r IN
    SELECT m.* FROM erp_estoque_movimentacoes m
     WHERE m.ref_id = v.id AND m.ref_tipo = 'nfe_recebida' AND m.tipo = 'entrada' AND m.company_id = v.company_id
  LOOP
    SELECT COALESCE(preco_custo_medio, 0) INTO v_custo_depois FROM erp_produtos WHERE id = r.produto_id;
    IF COALESCE(r.quantidade_antes, 0) > 0 AND COALESCE(r.custo_unitario, 0) > 0 THEN
      -- custo_depois = (qtd_antes*custo_antes + qtd_ent*custo_ent) / qtd_depois  → isola custo_antes
      v_custo_antes := (v_custo_depois * r.quantidade_depois - r.quantidade * r.custo_unitario) / r.quantidade_antes;
    ELSIF COALESCE(r.custo_unitario, 0) > 0 THEN
      v_custo_antes := 0;                 -- entrada foi o primeiro recebimento
    ELSE
      v_custo_antes := v_custo_depois;    -- entrada sem custo não mexeu no custo médio
    END IF;

    PERFORM fn_movimentar_estoque(
      p_produto_id := r.produto_id, p_local_id := r.local_id, p_tipo := 'saida',
      p_quantidade := r.quantidade, p_custo_unitario := COALESCE(r.custo_unitario, 0),
      p_motivo := 'Estorno de entrada NF-e ' || COALESCE(v.numero, ''),
      p_observacoes := 'Estorno (#5730) — ' || p_motivo,
      p_ref_tipo := 'estorno_nfe_recebida', p_ref_id := v.id, p_ref_numero := v.numero);

    UPDATE erp_produtos SET preco_custo_medio = GREATEST(v_custo_antes, 0), updated_at = now()
     WHERE id = r.produto_id AND company_id = v.company_id;
    v_mov_estornados := v_mov_estornados + 1;
  END LOOP;

  -- 2) título(s) a pagar: cancelar e liberar as chaves para uma eventual reentrada
  IF array_length(v_pagar_ids, 1) IS NOT NULL THEN
    UPDATE erp_pagar SET
      status = 'cancelado', updated_at = now(),
      observacoes = COALESCE(observacoes, '') || ' | Cancelado: estorno da entrada NF-e '
                    || COALESCE(v.numero, '') || ' (#5730) — ' || p_motivo,
      import_hash = CASE WHEN import_hash IS NULL THEN NULL ELSE import_hash || ':estornado' END,
      ref_externa_id = CASE WHEN ref_externa_id IS NULL THEN NULL ELSE ref_externa_id || ':estornado' END
     WHERE id = ANY(v_pagar_ids) AND company_id = v.company_id;
    GET DIAGNOSTICS v_titulos_cancelados = ROW_COUNT;

    UPDATE erp_nfe_recebidas_duplicatas SET pagar_id = NULL
     WHERE nfe_recebida_id = v.id AND company_id = v.company_id;
  END IF;

  -- 3) itens e nota voltam ao estado anterior à entrada
  UPDATE erp_nfe_recebidas_itens SET estoque_movimentado = false, movimentacao_id = NULL
   WHERE nfe_recebida_id = v.id AND company_id = v.company_id;
  UPDATE erp_nfe_recebidas SET
     estoque_status = 'pendente', estoque_dado_em = NULL,
     lancado_pagar = false, sem_financeiro = false,
     concluida_em = NULL, concluida_por = NULL, updated_at = now()
   WHERE id = v.id AND company_id = v.company_id;

  INSERT INTO erp_nfe_recebida_estorno
    (company_id, nfe_recebida_id, motivo, estornado_por, titulos_cancelados, movimentos_estornados, snapshot)
  VALUES
    (v.company_id, v.id, p_motivo, auth.uid(), v_titulos_cancelados, v_mov_estornados, v_snapshot);

  RETURN jsonb_build_object('ok', true, 'nfe_recebida_id', v.id,
    'titulos_cancelados', v_titulos_cancelados, 'movimentos_estornados', v_mov_estornados);
END $function$;

REVOKE ALL ON FUNCTION public.fn_nfe_recebida_estornar_entrada(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nfe_recebida_estornar_entrada(uuid, text) TO authenticated, service_role;

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- PARTE B · Re-geração do financeiro robusta — "já lançado" só por título ATIVO; idempotência ignora excluídos
-- ci-sem-guarda: fn_nfe_recebida_gerar_pagar — service_role-only (proacl vivo = service_role); chamada só
--   server-side por fn_nfe_recebida_enviar_financeiro e fn_nfe_recebida_concluir, que já conferem
--   get_user_company_ids()/is_admin(); não é exposta a authenticated/anon. Guarda de empresa fica nos chamadores.
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_nfe_recebida_gerar_pagar(p_nfe_recebida_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v erp_nfe_recebidas%ROWTYPE; d record; v_forn uuid; v_hash text; v_ref text; v_pid uuid;
  v_ndup int := 0; v_criadas int := 0; v_total numeric := 0; v_cnpj text; v_categoria text; v_ncat int := 0;
  v_itens int := 0; v_com_fin int := 0;
BEGIN
  SELECT * INTO v FROM erp_nfe_recebidas WHERE id = p_nfe_recebida_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'nfe nao encontrada'); END IF;

  -- #5730 · só é "já lançado" se existir título ATIVO (deleted_at IS NULL, não cancelado) da nota. Se o título
  -- foi excluído/estornado, PROSSEGUIR e regenerar. A idempotência por import_hash abaixo (também com
  -- deleted_at IS NULL) garante que NUNCA duplica quando já existe título ativo.
  IF v.lancado_pagar AND EXISTS (
       SELECT 1 FROM erp_pagar
        WHERE company_id = v.company_id
          AND import_hash LIKE 'nfe:' || COALESCE(v.chave_acesso, '') || ':%'
          AND deleted_at IS NULL AND status <> 'cancelado'
     ) THEN
    RETURN jsonb_build_object('ok', true, 'ja_lancado', true, 'fornecedor_id', v.fornecedor_id);
  END IF;

  -- E6 · se a nota TEM itens e NENHUM gera financeiro (bonificação/brinde/frete embutido) → sem título
  SELECT count(*), count(*) FILTER (WHERE COALESCE(gera_financeiro,true)) INTO v_itens, v_com_fin
    FROM erp_nfe_recebidas_itens WHERE nfe_recebida_id = v.id;
  IF v_itens > 0 AND v_com_fin = 0 THEN
    UPDATE erp_nfe_recebidas SET sem_financeiro=true, lancado_pagar=true, updated_at=now() WHERE id=v.id;
    RETURN jsonb_build_object('ok', true, 'sem_financeiro', true, 'pagar_criadas', 0); END IF;

  SELECT categoria_codigo INTO v_categoria FROM (
    SELECT categoria_codigo, sum(COALESCE(valor_total,0)) s FROM erp_nfe_recebidas_itens
     WHERE nfe_recebida_id = v.id AND categoria_codigo IS NOT NULL GROUP BY categoria_codigo ORDER BY s DESC LIMIT 1) t;
  v_categoria := COALESCE(v_categoria, v.categoria_codigo);
  SELECT count(DISTINCT categoria_codigo) INTO v_ncat FROM erp_nfe_recebidas_itens WHERE nfe_recebida_id = v.id AND categoria_codigo IS NOT NULL;

  v_cnpj := regexp_replace(COALESCE(v.emitente_cnpj, ''), '\D', '', 'g');
  v_forn := v.fornecedor_id;
  IF v_forn IS NULL AND v_cnpj <> '' THEN
    SELECT id INTO v_forn FROM erp_fornecedores WHERE company_id = v.company_id AND regexp_replace(COALESCE(cpf_cnpj, cnpj_cpf, ''), '\D', '', 'g') = v_cnpj LIMIT 1;
    IF v_forn IS NULL THEN
      INSERT INTO erp_fornecedores (company_id, nome_fantasia, razao_social, cnpj_cpf, cpf_cnpj, ie, tipo_pessoa, ativo, ref_externa_id, ref_externa_sistema)
      VALUES (v.company_id, COALESCE(v.emitente_razao,'Fornecedor '||v_cnpj), COALESCE(v.emitente_razao,'Fornecedor '||v_cnpj), v.emitente_cnpj, v.emitente_cnpj, v.emitente_ie, 'J', true, v.emitente_cnpj, 'nfe_distribuicao')
      RETURNING id INTO v_forn;
    END IF;
    UPDATE erp_nfe_recebidas SET fornecedor_id = v_forn WHERE id = v.id;
  END IF;

  SELECT count(*) INTO v_ndup FROM erp_nfe_recebidas_duplicatas WHERE nfe_recebida_id = v.id;
  IF v_ndup > 0 THEN
    FOR d IN SELECT * FROM erp_nfe_recebidas_duplicatas WHERE nfe_recebida_id = v.id ORDER BY numero_dup LOOP
      v_hash := 'nfe:'||v.chave_acesso||':dup:'||COALESCE(d.numero_dup, d.id::text);
      v_ref  := v.chave_acesso||':'||COALESCE(d.numero_dup, d.id::text);
      -- #5730 · idempotência só contra título ATIVO: um título excluído não bloqueia a reemissão
      SELECT id INTO v_pid FROM erp_pagar WHERE company_id = v.company_id AND import_hash = v_hash AND deleted_at IS NULL LIMIT 1;
      IF v_pid IS NULL THEN
        -- #5730 · um título EXCLUÍDO (deleted_at) ainda ocupa o ref_externa_id (uq_erp_pagar_ref_externa NÃO exclui
        -- soft-delete); libera a chave do excluído para a reemissão não colidir
        UPDATE erp_pagar SET ref_externa_id = ref_externa_id || ':excluido',
               import_hash = CASE WHEN import_hash IS NULL THEN NULL ELSE import_hash || ':excluido' END, updated_at = now()
         WHERE company_id = v.company_id AND ref_externa_sistema = 'nfe_distribuicao' AND ref_externa_id = v_ref AND deleted_at IS NOT NULL;
        INSERT INTO erp_pagar (company_id, fornecedor_id, fornecedor_nome, descricao, categoria, valor,
          data_emissao, data_vencimento, data_competencia, status, numero_nf, numero_documento, parcela, ref_externa_id, ref_externa_sistema, import_hash, importado_em, observacoes, forma_pagamento, conta_bancaria, codigo_barras)
        VALUES (v.company_id, v_forn, v.emitente_razao, 'NF-e compra '||COALESCE(v.numero,'')||' - '||COALESCE(v.emitente_razao,''), v_categoria, d.valor,
          v.data_emissao::date, d.data_vencimento, v.data_emissao::date, 'aberto', v.numero, v.chave_acesso, d.numero_dup, v_ref, 'nfe_distribuicao', v_hash, now(),
          'Gerado automaticamente da NF-e de compra (DF-e). Chave '||v.chave_acesso, d.forma_pagamento, (SELECT bc.nome FROM erp_banco_contas bc WHERE bc.id = d.conta_bancaria_id), d.codigo_barras)
        RETURNING id INTO v_pid;
        v_criadas := v_criadas + 1; v_total := v_total + COALESCE(d.valor, 0);
      END IF;
      UPDATE erp_nfe_recebidas_duplicatas SET pagar_id = v_pid WHERE id = d.id;
    END LOOP;
  ELSE
    v_hash := 'nfe:'||v.chave_acesso||':total'; v_ref := v.chave_acesso||':total';
    -- #5730 · idem: só título ATIVO conta para a idempotência
    SELECT id INTO v_pid FROM erp_pagar WHERE company_id = v.company_id AND import_hash = v_hash AND deleted_at IS NULL LIMIT 1;
    IF v_pid IS NULL THEN
      -- #5730 · libera a chave de um título EXCLUÍDO com o mesmo ref_externa_id (índice único ignora soft-delete)
      UPDATE erp_pagar SET ref_externa_id = ref_externa_id || ':excluido',
             import_hash = CASE WHEN import_hash IS NULL THEN NULL ELSE import_hash || ':excluido' END, updated_at = now()
       WHERE company_id = v.company_id AND ref_externa_sistema = 'nfe_distribuicao' AND ref_externa_id = v_ref AND deleted_at IS NOT NULL;
      INSERT INTO erp_pagar (company_id, fornecedor_id, fornecedor_nome, descricao, categoria, valor,
        data_emissao, data_vencimento, data_competencia, status, numero_nf, numero_documento, ref_externa_id, ref_externa_sistema, import_hash, importado_em, observacoes)
      VALUES (v.company_id, v_forn, v.emitente_razao, 'NF-e compra '||COALESCE(v.numero,'')||' - '||COALESCE(v.emitente_razao,''), v_categoria, v.valor_total,
        v.data_emissao::date, COALESCE(v.data_emissao::date, CURRENT_DATE), v.data_emissao::date, 'aberto', v.numero, v.chave_acesso, v_ref, 'nfe_distribuicao', v_hash, now(),
        'Gerado automaticamente da NF-e de compra (DF-e), sem duplicatas. Chave '||v.chave_acesso)
      RETURNING id INTO v_pid;
      v_criadas := 1; v_total := COALESCE(v.valor_total, 0);
    END IF;
  END IF;

  UPDATE erp_nfe_recebidas SET lancado_pagar = true, updated_at = now() WHERE id = v.id;
  RETURN jsonb_build_object('ok', true, 'fornecedor_id', v_forn, 'duplicatas', v_ndup, 'pagar_criadas', v_criadas, 'valor_total', v_total, 'categoria', v_categoria, 'categoria_divergente', (v_ncat > 1));
END $function$;

REVOKE ALL ON FUNCTION public.fn_nfe_recebida_gerar_pagar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nfe_recebida_gerar_pagar(uuid) TO service_role;

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- PARTE C · CFOP de entrada editável por item (irmã de fn_nfe_item_set_entra_estoque)
--   O trigger tg_nfe_item_cfop_entrada só dispara em BEFORE INSERT OR UPDATE OF cfop — este UPDATE mexe só em
--   cfop_entrada/categoria_codigo, então NÃO é sobrescrito.
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_nfe_item_set_cfop_entrada(p_item_id uuid, p_cfop_entrada text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_movido boolean; v_cfop text := btrim(COALESCE(p_cfop_entrada,'')); v_cat text;
BEGIN
  SELECT n.company_id, COALESCE(i.estoque_movimentado, false)
    INTO v_company, v_movido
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
  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'cfop_entrada', v_cfop, 'categoria_codigo', v_cat);
END $function$;

REVOKE ALL ON FUNCTION public.fn_nfe_item_set_cfop_entrada(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nfe_item_set_cfop_entrada(uuid, text) TO authenticated, service_role;

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- RD-95 · ajuda "?" do novo campo editável (uso/consumo × comercialização)
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES (
  'compras.docs_recebidos.item_cfop_entrada',
  '/dashboard/compras/documentos-recebidos',
  'Item da nota',
  'CFOP de entrada',
  'O CFOP da SUA entrada deste item (começa com 1 = dentro do estado, ou 2 = de fora). Corrija quando o automático não refletir o uso real.',
  'Classifica a entrada no fiscal e sugere a categoria financeira. Item de uso/consumo (não vai para revenda) usa o CFOP de uso/consumo (ex.: 1407/2407), diferente do de comercialização (ex.: 1403/2403).',
  'Energético comprado para consumo próprio: troque de 1403 (comercialização) para 1407 (uso/consumo) — a categoria é recalculada.',
  'Deixar o CFOP de comercialização num item que é uso/consumo distorce o crédito e a categoria. Confira item a item.',
  'gestao_empresarial',
  50
)
ON CONFLICT (chave) DO NOTHING;

-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Blueprint vivo · requisito da tela Documentos Recebidos (NF-e) — Conferência de entrada (atendido por esta PR)
-- ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.blueprint_tela_requisito
  (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline)
SELECT 'gestao_empresarial', 437, 'Documentos Recebidos (NF-e) — Conferência de entrada',
       '/dashboard/compras/documentos-recebidos',
       'NF-e recebida totalmente reversível: estornar funciona mesmo com o título a pagar já excluído (a nota volta para pendente); reenviar ao financeiro regenera o contas a pagar (aberto) sem duplicar quando já existe título ativo; e o CFOP de entrada de cada item é editável (uso/consumo x comercialização), recalculando a categoria.',
       'funcao', 'essencial', 'atendido',
       'Code rodrigo-manual · branch rodrigo/nfe-recebida-reversivel: fn_nfe_recebida_estornar_entrada e fn_nfe_recebida_gerar_pagar passam a filtrar deleted_at IS NULL; nova fn_nfe_item_set_cfop_entrada; campo editavel na tela.'
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito
   WHERE vertical='gestao_empresarial' AND rota_padrao='/dashboard/compras/documentos-recebidos'
     AND requisito LIKE 'NF-e recebida totalmente reversível%'
);
