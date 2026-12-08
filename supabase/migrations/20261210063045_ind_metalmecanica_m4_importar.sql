-- Indústria › Metal-mecânica · M4 · Importar (apoio às telas 201/202: ficha e estoque).
-- Code: code-desenvolvedor-3. Depende de: M3 20261210062045, M2 20261210061045, M1 20261210060045.
--
-- Planilha (xlsx/csv) de materiais → ficha do modelo/opcional, com mapeamento de colunas e prévia na tela:
--   cada linha {codigo, descricao, unidade, quantidade, perda_pct, custo, conjunto, kg_m}; item que não existe no estoque da GE
--   é criado (quando a pessoa marca "criar itens que faltam"), com uso na produção; o custo de item que JÁ existe não é tocado
--   (o custo médio é do estoque). Conjunto pelo nome (cria quando falta; vazio = "Importados"). Até 1.000 linhas por envio.
--   p_simular = true devolve a prévia linha a linha sem gravar nada.
-- XML de NF-e de compra: reaproveita a entrada de XML que já existe (Documentos recebidos: fn_nfe_recebida_upload_xml →
--   vincular itens → dar entrada no estoque, que atualiza o custo médio). Pessoas e cargos: reaproveita a importação da folha.
-- ADITIVA: 1 função nova (SECURITY DEFINER + fn__guarda_empresa, REVOKE anon/PUBLIC), 1 tela no menu, system_screens e "?".

CREATE OR REPLACE FUNCTION public.fn_mm_importar_materiais(p_company_id uuid, p_ficha_id uuid, p_linhas jsonb,
                                                          p_criar_itens boolean DEFAULT true, p_simular boolean DEFAULT true)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_tipo text; l jsonb; n int := 0; v_cod text; v_desc text; v_un text; v_q numeric; v_perda numeric; v_custo numeric; v_kgm numeric;
  v_conj_nome text; v_conj uuid; v_prod uuid; v_status text; v_motivo text; v_res jsonb := '[]'::jsonb;
  v_ok int := 0; v_criados int := 0; v_conj_criados int := 0; v_erros int := 0; v_ordem int;
  v_vistos text[] := '{}';
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_tipo := public.fn__mm_ficha_assert(p_company_id, p_ficha_id);
  IF jsonb_typeof(p_linhas) <> 'array' OR jsonb_array_length(p_linhas) = 0 THEN RAISE EXCEPTION 'A planilha não tem linhas para importar.'; END IF;
  IF jsonb_array_length(p_linhas) > 1000 THEN RAISE EXCEPTION 'Envie até 1.000 linhas por vez (a planilha tem %).', jsonb_array_length(p_linhas); END IF;

  FOR l IN SELECT x FROM jsonb_array_elements(p_linhas) x LOOP
    n := n + 1; v_status := NULL; v_motivo := NULL; v_prod := NULL; v_conj := NULL;
    v_cod := NULLIF(btrim(COALESCE(l->>'codigo', '')), '');
    v_desc := NULLIF(btrim(COALESCE(l->>'descricao', '')), '');
    v_un := upper(COALESCE(NULLIF(btrim(COALESCE(l->>'unidade', '')), ''), 'UN'));
    v_conj_nome := COALESCE(NULLIF(btrim(COALESCE(l->>'conjunto', '')), ''), 'Importados');
    BEGIN
      v_q := NULLIF(replace(btrim(COALESCE(l->>'quantidade', '')), ',', '.'), '')::numeric;
      v_perda := COALESCE(NULLIF(replace(btrim(COALESCE(l->>'perda_pct', '')), ',', '.'), '')::numeric, 0);
      v_custo := NULLIF(replace(btrim(COALESCE(l->>'custo', '')), ',', '.'), '')::numeric;
      v_kgm := NULLIF(replace(btrim(COALESCE(l->>'kg_m', '')), ',', '.'), '')::numeric;
    EXCEPTION WHEN invalid_text_representation THEN
      v_status := 'erro'; v_motivo := 'Número inválido em quantidade, perda, custo ou kg/m.';
    END;
    IF v_status IS NULL THEN
      IF v_cod IS NULL THEN v_status := 'erro'; v_motivo := 'Sem código do item.';
      ELSIF length(v_cod) > 30 THEN v_status := 'erro'; v_motivo := 'Código com mais de 30 caracteres.';
      ELSIF v_q IS NULL OR v_q <= 0 THEN v_status := 'erro'; v_motivo := 'Quantidade vazia ou zero.';
      ELSIF v_perda < 0 OR v_perda >= 100 THEN v_status := 'erro'; v_motivo := 'Perda precisa ficar entre 0 e 99%.';
      ELSIF v_custo IS NOT NULL AND v_custo < 0 THEN v_status := 'erro'; v_motivo := 'Custo negativo.';
      END IF;
    END IF;
    IF v_status IS NULL THEN
      SELECT e.id INTO v_prod FROM erp_produtos e WHERE e.company_id = p_company_id AND e.codigo = v_cod AND e.deleted_at IS NULL LIMIT 1;
      IF v_prod IS NULL AND NOT (v_cod = ANY (v_vistos)) THEN
        IF NOT p_criar_itens THEN v_status := 'erro'; v_motivo := 'Item não existe no estoque (marque "criar itens que faltam").';
        ELSIF v_desc IS NULL THEN v_status := 'erro'; v_motivo := 'Item novo sem descrição.';
        ELSE v_status := 'criar_item';
        END IF;
      ELSE
        v_status := 'ok';
      END IF;
    END IF;

    IF NOT p_simular AND v_status IN ('ok','criar_item') THEN
      IF v_prod IS NULL THEN
        SELECT e.id INTO v_prod FROM erp_produtos e WHERE e.company_id = p_company_id AND e.codigo = v_cod AND e.deleted_at IS NULL LIMIT 1;
      END IF;
      IF v_prod IS NULL THEN
        INSERT INTO erp_produtos (company_id, codigo, nome, tipo, unidade, unidade_compra, unidade_inventario, fator_conversao, preco_custo,
                                  peso_liquido, uso_venda, uso_compra, uso_producao, ativo, classificacao_bom)
        VALUES (p_company_id, v_cod, left(v_desc, 200), 'produto', left(v_un, 10), v_un, v_un, 1, COALESCE(v_custo, 0), COALESCE(v_kgm, 0),
                false, true, true, true, 'material')
        RETURNING id INTO v_prod;
        v_criados := v_criados + 1;
      END IF;
      IF v_tipo = 'modelo' THEN
        SELECT k.id INTO v_conj FROM ficha_conjunto k WHERE k.ficha_id = p_ficha_id AND k.excluido_em IS NULL AND lower(btrim(k.nome)) = lower(v_conj_nome) LIMIT 1;
        IF v_conj IS NULL THEN
          INSERT INTO ficha_conjunto (company_id, ficha_id, nome, ordem, criado_por)
          VALUES (p_company_id, p_ficha_id, v_conj_nome,
                  (SELECT COALESCE(max(ordem), 0) + 1 FROM ficha_conjunto WHERE ficha_id = p_ficha_id AND excluido_em IS NULL), auth.uid())
          RETURNING id INTO v_conj;
          v_conj_criados := v_conj_criados + 1;
        END IF;
      END IF;
      SELECT COALESCE(max(ordem), 0) + 1 INTO v_ordem FROM ficha_itens WHERE ficha_id = p_ficha_id AND conjunto_id IS NOT DISTINCT FROM v_conj;
      INSERT INTO ficha_itens (ficha_id, conjunto_id, produto_id, ordem, codigo, nome, unidade, quantidade, perda_pct, tipo_item,
                               metodo_coeficiente, calculo_params, memoria_calculo, acao_opcional)
      SELECT p_ficha_id, v_conj, e.id, v_ordem, e.codigo, e.nome, e.unidade, round(v_q, 4), v_perda, 'material', 'direto',
             jsonb_build_object('quantidade', v_q), 'importado da planilha (linha ' || n || ')',
             CASE WHEN v_tipo = 'opcional' THEN 'soma' END
        FROM erp_produtos e WHERE e.id = v_prod;
      v_ok := v_ok + 1;
    ELSIF v_status = 'erro' THEN
      v_erros := v_erros + 1;
    ELSE
      v_ok := v_ok + 1;
      IF v_status = 'criar_item' THEN v_criados := v_criados + 1; END IF;
    END IF;
    IF v_status = 'criar_item' THEN v_vistos := v_vistos || v_cod; END IF;
    IF n <= 1000 THEN
      v_res := v_res || jsonb_build_object('linha', n, 'codigo', v_cod, 'descricao', v_desc, 'quantidade', v_q, 'unidade', v_un, 'perda_pct', v_perda,
                                           'conjunto', CASE WHEN v_tipo = 'modelo' THEN v_conj_nome END, 'status', v_status, 'motivo', v_motivo);
    END IF;
  END LOOP;

  IF NOT p_simular AND v_ok > 0 THEN
    PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Importação de planilha: ' || v_ok || ' material(is)' ||
      CASE WHEN v_criados > 0 THEN ', ' || v_criados || ' item(ns) criado(s) no estoque' ELSE '' END ||
      CASE WHEN v_conj_criados > 0 THEN ', ' || v_conj_criados || ' conjunto(s) novo(s)' ELSE '' END ||
      CASE WHEN v_erros > 0 THEN ', ' || v_erros || ' linha(s) recusada(s)' ELSE '' END);
  END IF;
  RETURN jsonb_build_object('ok', true, 'simulado', p_simular, 'linhas', n, 'importadas', v_ok, 'itens_criados', v_criados,
                            'conjuntos_criados', v_conj_criados, 'erros', v_erros, 'detalhe', v_res);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_importar_materiais(uuid, uuid, jsonb, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_importar_materiais(uuid, uuid, jsonb, boolean, boolean) TO authenticated, service_role;

-- Menu, system_screens e "?" (RD-95)
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups, descricao) VALUES
  ('metalmecanica_importar', 'Importar', '/dashboard/industrial/metalmecanica/importar', 'industrial', 'metalmecanica', 'Upload', 304, true, true,
   ARRAY['metalmecanica']::text[], ARRAY[]::text[], 'Planilha de materiais para a ficha, XML de compra para o estoque e folha para o custo/hora dos cargos.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.plan_modules (id, plan_id, module_id)
SELECT gen_random_uuid(), pm.plan_id, 'metalmecanica_importar' FROM (SELECT DISTINCT plan_id FROM public.plan_modules WHERE module_id = 'producao_montar_produto') pm
 WHERE NOT EXISTS (SELECT 1 FROM public.plan_modules x WHERE x.plan_id = pm.plan_id AND x.module_id = 'metalmecanica_importar');

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('mm_importar', '/dashboard/industrial/metalmecanica/importar', 'industria', 'Metal-mecânica · Importar',
   'Planilha (xlsx/csv) de materiais para a ficha do modelo ou opcional, com mapeamento de colunas, prévia linha a linha, criação dos itens que faltam no estoque e gravação na ficha (com trilha); XML de NF-e de compra pela entrada de XML existente (Documentos recebidos), que cria/vincula itens e atualiza o custo médio; atalhos para a importação da folha e das pessoas (custo/hora dos cargos).',
   'metalmecanica', 'pronto', 'alta', ARRAY['fn_mm_modelos','fn_mm_importar_materiais','fn_nfe_recebida_upload_xml']::text[], true, NULL)
ON CONFLICT (id) DO UPDATE SET rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional,
  modulo = EXCLUDED.modulo, estado_real = EXCLUDED.estado_real, rpcs_chamadas = EXCLUDED.rpcs_chamadas, atualizado_em = now();

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Metal-mecânica · Importar', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/industrial/metalmecanica/importar', 'industria', 'publicado'
FROM (VALUES
  ('mm.importar.tela', 'Importar', 'Traga a lista de materiais de uma planilha, as notas de compra em XML e a folha para o custo/hora.', 'Montar a ficha sem digitar item por item.', 'Lista de materiais do RB-3E em Excel', 'Importar duas vezes a mesma planilha na mesma ficha.', 1),
  ('mm.importar.ficha', 'Ficha de destino', 'O modelo ou opcional que vai receber os materiais.', 'Os itens entram nesta ficha.', 'RB-3E · Reboque boiadeiro 3 eixos', 'Importar no modelo errado.', 2),
  ('mm.importar.arquivo', 'Arquivo', 'Planilha .xlsx ou .csv com uma linha por material.', 'É lida no seu navegador; nada é gravado antes de você conferir a prévia.', 'materiais-rb3e.xlsx', 'Planilha com várias abas: só a primeira é lida.', 3),
  ('mm.importar.modelo_planilha', 'Baixar planilha modelo', 'Baixa a planilha com as colunas esperadas e uma linha de exemplo.', 'Começar no formato certo.', 'modelo-materiais.xlsx', 'Apagar a linha de títulos.', 4),
  ('mm.importar.coluna_codigo', 'Coluna do código', 'Qual coluna da planilha tem o código do item no estoque.', 'Liga a linha ao item do estoque (ou cria o item).', 'Código', 'Escolher a coluna da descrição.', 5),
  ('mm.importar.coluna_descricao', 'Coluna da descrição', 'Qual coluna tem a descrição do item.', 'Usada para criar o item que falta.', 'Descrição', 'Deixar sem: item novo não é criado.', 6),
  ('mm.importar.coluna_unidade', 'Coluna da unidade', 'Qual coluna tem a unidade (KG, M, UN, M2).', 'Unidade do item novo.', 'Unid.', 'Unidade diferente da do estoque.', 7),
  ('mm.importar.coluna_quantidade', 'Coluna da quantidade', 'Qual coluna tem a quantidade por reboque.', 'Quantidade na ficha.', 'Qtde', 'Usar a quantidade de um lote.', 8),
  ('mm.importar.coluna_perda', 'Coluna da perda %', 'Qual coluna tem a perda (opcional).', 'Perda na ficha.', 'Perda', 'Perda em fração (0,05) em vez de % (5).', 9),
  ('mm.importar.coluna_custo', 'Coluna do custo', 'Qual coluna tem o custo (opcional). Só vale para item novo; item que já existe mantém o custo do estoque.', 'Custo inicial do item criado.', 'Custo unit.', 'Achar que o custo do estoque será trocado.', 10),
  ('mm.importar.coluna_conjunto', 'Coluna do conjunto', 'Qual coluna diz o conjunto (opcional). Vazio vai para "Importados".', 'Coloca cada material no conjunto certo.', 'Conjunto', 'Nome diferente do conjunto da ficha cria um conjunto novo.', 11),
  ('mm.importar.coluna_kg_m', 'Coluna do kg/m', 'Peso por metro do perfil (opcional), gravado no item novo.', 'Permite calcular perfil por metro na ficha.', 'kg/m', 'Informar kg total.', 12),
  ('mm.importar.criar_itens', 'Criar itens que faltam', 'Marcado: código que não existe no estoque vira item novo (uso na produção).', 'Não perder linha por item ainda não cadastrado.', 'Marcado', 'Criar item repetido por erro de digitação no código.', 13),
  ('mm.importar.previa', 'Prévia', 'Mostra linha a linha o que vai acontecer: entra, cria item ou erro (com o motivo).', 'Conferir antes de gravar.', 'Linha 12: Quantidade vazia ou zero', 'Importar sem olhar os erros.', 14),
  ('mm.importar.importar', 'Importar', 'Grava as linhas sem erro na ficha e registra na trilha da ficha.', 'Fecha a importação.', '48 materiais, 3 itens criados', 'Clicar duas vezes (importa duas vezes).', 15),
  ('mm.importar.xml', 'XML de compra', 'Envie os XMLs das notas de compra (ou o .zip do contador). Eles entram em Documentos recebidos.', 'Vincular itens e dar entrada no estoque, que atualiza o custo médio.', 'NF-e do fornecedor de aço', 'Enviar nota de venda em vez de compra.', 16),
  ('mm.importar.documentos', 'Abrir Documentos recebidos', 'Abre a tela onde se vincula cada item da nota ao estoque e se dá a entrada.', 'Atualizar o custo médio que a ficha usa.', 'Vincular "CHAPA 3MM" a MM-003', 'Dar entrada sem vincular o item.', 17),
  ('mm.importar.folha', 'Folha e pessoas', 'Importe a folha do mês e as pessoas: o custo/hora de cada cargo sai da folha (3 pessoas ou mais).', 'Custo de mão de obra real no custo do reboque.', 'Folha 11/2026', 'Cargo da folha com nome diferente do cargo da fábrica sem vínculo.', 18)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
