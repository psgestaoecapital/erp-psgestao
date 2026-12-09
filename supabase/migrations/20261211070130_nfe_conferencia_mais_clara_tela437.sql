-- Tela 437 · Documentos Recebidos (NF-e) · "Conferência mais clara" (CEO) — NÚCLEO (todas as empresas)
-- ====================================================================================================================
-- CONTEXTO / RD-38 (defs vivas lidas antes de alterar):
--   · fn_nfe_recebida_aplicar_xml INSERE o item SEM entra_estoque → o item nasce NULL ("a decidir"/limbo).
--   · tg_nfe_item_cfop_entrada (BEFORE INSERT OR UPDATE OF cfop) já calcula o CFOP de ENTRADA (memória do
--     fornecedor+item primeiro, senão fn_cfop_para_entrada) e a categoria. É o lugar natural do PADRÃO de estoque.
--   · fn_nfe_recebida_concluir bloqueava a conclusão quando havia item com entra_estoque IS NULL (o "limbo").
--   · fn_nfe_recebida_gerar_pagar é idempotente (só "já lançado" com título ATIVO) — concluir NÃO duplica o a pagar.
--
-- O QUE MUDA (decisão do CEO — a conferência fica mais clara):
--   PARTE 3 · PADRÃO = movimenta estoque. O item deixa de nascer "a decidir":
--       - no INSERT (e só quando o operador ainda não decidiu, entra_estoque IS NULL) o gatilho define o padrão;
--       - SEGURANÇA fiscal: item de USO/CONSUMO ou ATIVO IMOBILIZADO conhecido pelo CFOP de ENTRADA (final 406/407
--         com ST, 551–557 ativo/uso-consumo) nasce já "não movimenta"; o resto nasce "movimenta".
--       - a memória do fornecedor+item (#8244) já entra aqui: se o CFOP de entrada lembrado for de uso/consumo,
--         o item nasce fora do estoque automaticamente.
--   PARTE 1 · Integração só na CONCLUSÃO. A fn_nfe_recebida_concluir passa a RESOLVER os itens ainda sem decisão
--       pelo mesmo PADRÃO (movimenta, exceto uso/consumo) ANTES de dar entrada/gerar o financeiro, em vez de
--       bloquear com "faltam itens para decidir". Acaba o estado "lançada mas não concluída": o único caminho
--       (Concluir) dá entrada no estoque + gera o a pagar (sem duplicar quando já existe título ativo) e marca
--       a nota como concluída. (A tela remove os botões soltos "Dar entrada" e "Enviar pro financeiro".)
--
-- SEGURANÇA / RD-38:
--   · ADITIVA e IDEMPOTENTE. NÃO altera dado de cliente em massa: o gatilho só define o PADRÃO de NOVOS itens
--     (INSERT) e só quando ainda não há decisão; a conclusão resolve o padrão por nota, apenas nos itens sem
--     decisão e ainda não movimentados, no momento em que o operador clica Concluir.
--   · O item que o operador marcou "não movimenta" (entra_estoque=false) e o que marcou "movimenta" (true) são
--     respeitados — nada sobrescreve decisão explícita.
--   · Guarda de empresa mantida (get_user_company_ids/is_admin). REVOKE anon + GRANT authenticated/service_role.
--   · Prova no dado (BEGIN…ROLLBACK, statement_timeout curto) no corpo da PR, na R.R Serviços (nota 18179 =
--     "lançada mas não concluída", 2 itens uso/consumo CFOP entrada 1407/1556): concluir NÃO duplica o a pagar,
--     não movimenta estoque (ambos uso/consumo) e marca concluída; e um item novo com CFOP de saída comum nasce
--     "movimenta", um com CFOP de uso/consumo nasce "não movimenta".

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- PARTE 3 · gatilho: PADRÃO de estoque no nascimento do item (sem tocar decisão já tomada)
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.tg_nfe_item_cfop_entrada()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE v_emit text; v_comp text; v_cnpj text; v_ent text; v_mem text; v_fim text;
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

  -- Tela 437 · PADRÃO = movimenta estoque. A decisão deixa de nascer "a decidir": só no INSERT e só quando o
  -- operador ainda não decidiu (entra_estoque IS NULL). SEGURANÇA fiscal: uso/consumo ou ativo imobilizado
  -- conhecido pelo CFOP de ENTRADA (final 406/407 c/ ST, 551–557 ativo/uso-consumo) nasce "não movimenta".
  IF TG_OP = 'INSERT' AND NEW.entra_estoque IS NULL THEN
    v_fim := right(regexp_replace(COALESCE(v_ent,''),'\D','','g'), 3);
    NEW.entra_estoque := NOT (
      v_ent IS NOT NULL
      AND v_fim IN ('406','407','551','552','553','554','555','556','557')
    );
  END IF;

  RETURN NEW;
END $function$;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- PARTE 1 · concluir resolve o padrão (sem limbo) e integra num caminho único
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_nfe_recebida_concluir(p_nfe_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v erp_nfe_recebidas%ROWTYPE; v_sem_produto jsonb; v_n_sem int; v_est jsonb; v_pag jsonb;
BEGIN
  SELECT * INTO v FROM erp_nfe_recebidas WHERE id = p_nfe_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'nota_nao_encontrada'); END IF;
  IF NOT (v.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v.concluida_em IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'ja_concluida', true); END IF;

  -- Tela 437 · sem "limbo": o item ainda sem decisão assume o PADRÃO (movimenta), exceto uso/consumo ou ativo
  -- imobilizado conhecido pelo CFOP de entrada (nasce/vira "não movimenta"). Só toca itens SEM decisão e ainda
  -- não movimentados, nesta nota — decisão explícita do operador é preservada.
  UPDATE erp_nfe_recebidas_itens i SET entra_estoque = NOT (
      i.cfop_entrada IS NOT NULL
      AND right(regexp_replace(i.cfop_entrada,'\D','','g'), 3) IN
          ('406','407','551','552','553','554','555','556','557'))
   WHERE i.nfe_recebida_id = v.id
     AND i.entra_estoque IS NULL
     AND COALESCE(i.estoque_movimentado, false) = false;

  -- o que falta é só vínculo de produto para o que VAI ao estoque (sem produto não dá pra dar entrada)
  SELECT jsonb_agg(jsonb_build_object('item', numero_item, 'descricao', descricao) ORDER BY numero_item)
    INTO v_sem_produto FROM erp_nfe_recebidas_itens
   WHERE nfe_recebida_id = v.id AND COALESCE(entra_estoque, true) = true AND produto_id IS NULL
     AND COALESCE(estoque_movimentado, false) = false;
  IF v_sem_produto IS NOT NULL THEN
    v_n_sem := jsonb_array_length(v_sem_produto);
    RETURN jsonb_build_object('ok', false, 'erro', 'itens_nao_resolvidos',
      'mensagem', v_n_sem || ' item(ns) vão para o estoque mas falta vincular o produto (ou marque "não movimenta estoque").',
      'indecisos', '[]'::jsonb, 'sem_produto', COALESCE(v_sem_produto, '[]'::jsonb)); END IF;

  BEGIN
    v_est := fn_nfe_recebida_dar_entrada_estoque(v.id);
    IF NOT COALESCE((v_est->>'ok')::boolean,false) THEN RAISE EXCEPTION 'estoque_falhou'; END IF;
    v_pag := fn_nfe_recebida_gerar_pagar(v.id);
    IF NOT COALESCE((v_pag->>'ok')::boolean,false) THEN RAISE EXCEPTION 'financeiro_falhou'; END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'falha_ao_concluir', 'estoque', v_est, 'financeiro', v_pag);
  END;

  UPDATE erp_nfe_recebidas SET concluida_em = now(), concluida_por = auth.uid(), updated_at = now() WHERE id = v.id;
  RETURN jsonb_build_object('ok', true, 'concluida_em', now(), 'estoque', v_est, 'financeiro', v_pag);
END $function$;

REVOKE ALL ON FUNCTION public.fn_nfe_recebida_concluir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nfe_recebida_concluir(uuid) TO authenticated, service_role;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- RD-95 · "?" das ações novas da Conferência de entrada (texto em linguagem do usuário)
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical)
SELECT v.chave, '/dashboard/compras/documentos-recebidos', 'Conferência de entrada', v.rotulo,
       v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, NULL
FROM (VALUES
  ('compras.docs_recebidos.item_nao_movimenta',
   'Não movimenta estoque',
   'Deixe o item como está (movimenta estoque) ou marque "Não movimenta estoque" quando for material de uso/consumo ou um serviço que não entra no seu estoque.',
   'Decide se este item soma no seu estoque. O padrão é movimentar; marque "não movimenta" para uso/consumo, ativo imobilizado ou serviço — ele fica fora do estoque e dispensa vínculo de produto.',
   'Compra de material de limpeza para uso interno → "Não movimenta estoque".',
   'Marcar "não movimenta" um item que você revende: ele deixaria de entrar no estoque.'),
  ('compras.docs_recebidos.item_registrar_divergencia',
   'Registrar divergência',
   'Use só quando o que chegou é diferente da nota. Abra e informe a quantidade recebida e o motivo (faltou, avaria, sobra, recusado).',
   'Mantém o "recebido" igual à nota por padrão e só abre o ajuste quando houve diferença física na entrega — com motivo obrigatório, para o estoque e o custo ficarem corretos.',
   'Nota diz 10, chegaram 8 por avaria → Registrar divergência: recebido 8, motivo "avaria".',
   'Alterar o recebido sem informar o motivo — o sistema não deixa salvar sem justificar.'),
  ('compras.docs_recebidos.acao_concluir',
   'Concluir nota',
   'Clique quando os itens estiverem conferidos. Um único passo dá entrada no estoque dos itens que movimentam e gera o contas a pagar da nota.',
   'É o caminho único de integração: encerra a conferência, movimenta o estoque e lança o financeiro de uma vez, sem duplicar o a pagar quando já existe título ativo.',
   'Conferiu os itens e as parcelas → Concluir nota.',
   'Esperar botões separados de estoque e financeiro: agora tudo acontece em "Concluir nota".')
) AS v(chave, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo e WHERE e.chave = v.chave);

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Blueprint vivo · tela 437 · requisito desta entrega (atendido)
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.blueprint_tela_requisito
  (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline)
SELECT b.vertical, b.tela_num, b.tela_nome, b.rota_padrao,
  'Conferência mais clara: integração só na conclusão (um caminho "Concluir nota" que dá entrada no estoque e gera o a pagar sem duplicar, acabando com o estado "lançada mas não concluída"); decisão de estoque com PADRÃO movimenta e um único botão "Não movimenta estoque" em destaque — item de uso/consumo conhecido (pelo CFOP de entrada ou pela memória do fornecedor) nasce fora do estoque; o card separa o dado da nota (quantidade e valor unitário, informativos) da decisão do operador; "recebido" é somente leitura e só muda em "Registrar divergência" (com motivo); unidade e fator de conversão editáveis; campos de estoque/conversão aparecem só quando o item movimenta.',
  'funcao', 'essencial', 'atendido',
  'ItensNfeRecebida.tsx + fn_nfe_recebida_concluir (resolve padrão, sem limbo) + tg_nfe_item_cfop_entrada (padrão movimenta/uso-consumo) · Code rodrigo-manual'
FROM public.blueprint_tela_requisito b
WHERE b.tela_num = 437
  AND NOT EXISTS (
    SELECT 1 FROM public.blueprint_tela_requisito e
     WHERE e.tela_num = 437 AND e.requisito LIKE 'Conferência mais clara:%')
LIMIT 1;
