-- Quantitativo · entrega por fração da embalagem (CEO 11/12 17:34 e 17:41, Tryo).
-- "Parafuso e bucha: 0,72 pacote vira 1; 0,45 vira 0,5. Nunca arredondar exuberantemente a mais. O mesmo quantitativo
-- para a entrega na empresa e para o cliente. A sobra do pacote volta para o estoque. Genérico para todo item
-- fracionado (fio elétrico, meio saco de cimento no piso…), não específico."
--  • erp_produtos.fracao_entrega (nova, opcional): a menor fração da embalagem de compra que sai para a obra
--    (0,5 = meia; 0,25 = um quarto; 0,01 = 1 m de um rolo de 100 m). Vazio = embalagem inteira (como hoje).
--  • fn_quantitativo_gerar: quantidade_compra = teto(bruta / fator / fração) × fração (para cima, só até a próxima
--    fração); quantidade_sobra = o que sobra em unidades base e volta ao estoque. Corpo vivo conferido por md5
--    (= 20261213140000), só o cálculo da compra e o LATERAL da embalagem mudam.
-- Aditiva: coluna nova anulável (sem reescrever a tabela), CHECK NOT VALID (não varre os 68 mil produtos; vale para
-- toda gravação nova), CREATE OR REPLACE da função e textos de ajuda. Não altera dado de cliente.

ALTER TABLE public.erp_produtos ADD COLUMN IF NOT EXISTS fracao_entrega numeric(9,4);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_produtos_fracao_entrega_chk') THEN
    ALTER TABLE public.erp_produtos ADD CONSTRAINT erp_produtos_fracao_entrega_chk
      CHECK (fracao_entrega IS NULL OR (fracao_entrega > 0 AND fracao_entrega <= 1)) NOT VALID;
  END IF;
END $$;
COMMENT ON COLUMN public.erp_produtos.fracao_entrega IS
  'Menor fração da embalagem de compra entregue na obra (0,5 = meia). NULL = inteira. Usada pelo quantitativo: arredonda para cima até a próxima fração; a sobra volta ao estoque.';

CREATE OR REPLACE FUNCTION public.fn_quantitativo_gerar(p_company_id uuid, p_orcamento_id uuid DEFAULT NULL::uuid, p_obra_id uuid DEFAULT NULL::uuid, p_tipo text DEFAULT 'orcamento'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_numero   text;
  v_versao   smallint;
  v_prev_id  uuid;
  v_quant_id uuid;
  v_n_insumo int := 0;
  v_n_mo     int := 0;
  v_c_insumo numeric := 0;
  v_c_mo     numeric := 0;
BEGIN
  -- 1) Guardas de usuário, empresa e tipo
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_usuario'); END IF;
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF p_tipo NOT IN ('orcamento', 'executivo') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido'); END IF;

  -- 2) Exatamente UMA origem (orçamento XOR obra), e que pertença à empresa
  IF (p_orcamento_id IS NULL) = (p_obra_id IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'origem_unica_obrigatoria'); END IF;

  IF p_orcamento_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM erp_orcamentos o
                   WHERE o.id = p_orcamento_id AND o.company_id = p_company_id AND o.deleted_at IS NULL) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'orcamento_nao_encontrado'); END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM projetos_obras ob
                   WHERE ob.id = p_obra_id AND ob.company_id = p_company_id AND ob.deleted_at IS NULL) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'obra_nao_encontrada'); END IF;
  END IF;

  -- 3) Precisa haver item de serviço COM composição (BOM) para gerar algo
  IF NOT EXISTS (
    SELECT 1
    FROM projetos_servicos_bom b
    WHERE b.tipo IN ('insumo', 'mao_obra')
      AND b.servico_id IN (
        SELECT i.servico_id FROM erp_orcamentos_itens i
          WHERE p_orcamento_id IS NOT NULL AND i.orcamento_id = p_orcamento_id AND i.company_id = p_company_id
            AND i.servico_id IS NOT NULL AND i.excluido_em IS NULL
        UNION
        SELECT oi.servico_id FROM projetos_obra_item oi
          WHERE p_obra_id IS NOT NULL AND oi.obra_id = p_obra_id AND oi.company_id = p_company_id
            AND oi.servico_id IS NOT NULL AND oi.excluido_em IS NULL
      )
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_itens_com_composicao'); END IF;

  -- 4) Numeração/versão: nova versão do MESMO documento quando a origem já tem quantitativo; senão novo número
  SELECT q.id, q.numero, q.versao INTO v_prev_id, v_numero, v_versao
  FROM projetos_quantitativo q
  WHERE q.company_id = p_company_id
    AND ( (p_orcamento_id IS NOT NULL AND q.orcamento_id = p_orcamento_id)
       OR (p_obra_id      IS NOT NULL AND q.obra_id      = p_obra_id) )
  ORDER BY q.versao DESC
  LIMIT 1;

  IF v_numero IS NULL THEN
    v_numero := public.next_quantitativo_numero(p_company_id);
    v_versao := 1;
  ELSE
    v_versao := v_versao + 1;
  END IF;

  -- 5) Cabeçalho da versão vigente (gerado_em = agora)
  INSERT INTO projetos_quantitativo
    (company_id, numero, versao, tipo, status, orcamento_id, obra_id, origem_quantitativo_id, gerado_em, created_by)
  VALUES
    (p_company_id, v_numero, v_versao, p_tipo, 'vigente', p_orcamento_id, p_obra_id,
     CASE WHEN p_tipo = 'executivo' THEN v_prev_id ELSE NULL END, now(), auth.uid())
  RETURNING id INTO v_quant_id;

  -- a versão anterior que estava vigente passa a substituída
  UPDATE projetos_quantitativo
     SET status = 'substituido', updated_at = now()
   WHERE company_id = p_company_id AND numero = v_numero AND id <> v_quant_id AND status = 'vigente';

  -- 6) Expansão da BOM + consolidação por insumo / função → linhas do quantitativo
  --    Compra (emb): (a) embalagem do cadastro do produto; (b) sem embalagem, mas unidade já inteira → a própria
  --    unidade, fator 1; (c) unidade divisível sem embalagem → NULL (o usuário define a embalagem na tela).
  --    nº de embalagens = teto(bruta / fator / fração) × fração; sobra (unidades base) = embalagens * fator - bruta (>= 0).
  INSERT INTO projetos_quantitativo_item
    (quantitativo_id, company_id, grupo, insumo_id, produto_id, mao_obra_id, descricao, unidade,
     unidade_compra, fator_conversao, quantidade_compra, quantidade_sobra,
     quantidade_bruta, custo_unitario, custo_total, memoria_calculo, ordem)
  SELECT
    v_quant_id, p_company_id,
    CASE WHEN c.tipo = 'insumo' THEN 'insumo' ELSE 'mao_obra' END,
    c.insumo_id, c.produto_id, c.mao_obra_id,
    c.descricao, c.unidade,
    emb.un_compra,
    emb.fator,
    -- CEO 11/12: entrega pela MENOR fração da embalagem (erp_produtos.fracao_entrega: 0,5 = meia; vazio = inteira),
    -- sempre para cima e só até a próxima fração (0,72 → 1; 0,45 → 0,5). A sobra volta ao estoque.
    CASE WHEN emb.un_compra IS NOT NULL THEN ceil(round(c.qtd_bruta / emb.fator / emb.fracao, 6)) * emb.fracao END,
    CASE WHEN emb.un_compra IS NOT NULL
         THEN GREATEST(round(ceil(round(c.qtd_bruta / emb.fator / emb.fracao, 6)) * emb.fracao * emb.fator - c.qtd_bruta, 4), 0) END,
    c.qtd_bruta, c.custo_unit, round(c.qtd_bruta * c.custo_unit, 2),
    c.descricao || ': ' || to_char(c.qtd_bruta, 'FM999999990.000') || ' ' || COALESCE(c.unidade, 'un')
      || ' × R$ ' || to_char(c.custo_unit, 'FM999999990.00')
      || ' = R$ ' || to_char(round(c.qtd_bruta * c.custo_unit, 2), 'FM999999990.00')
      || CASE WHEN c.tipo = 'insumo' AND c.perda_pct > 0
              THEN ' (perda de ' || to_char(c.perda_pct, 'FM990.0#') || '% já embutida na quantidade)'
              ELSE '' END,
    row_number() OVER (ORDER BY CASE c.tipo WHEN 'insumo' THEN 0 ELSE 1 END, c.descricao)
  FROM (
    SELECT
      e.tipo, e.chave,
      (array_agg(e.insumo_id)  FILTER (WHERE e.insumo_id  IS NOT NULL))[1] AS insumo_id,
      (array_agg(e.produto_id) FILTER (WHERE e.produto_id IS NOT NULL))[1] AS produto_id,
      (array_agg(e.mao_obra_id)FILTER (WHERE e.mao_obra_id IS NOT NULL))[1] AS mao_obra_id,
      max(e.descricao) AS descricao,
      max(e.unidade)   AS unidade,
      round(sum(e.qtd), 4) AS qtd_bruta,
      max(e.custo_unit) AS custo_unit,
      max(e.perda_pct)  AS perda_pct
    FROM (
      SELECT
        b.tipo,
        CASE WHEN b.tipo = 'insumo'
             THEN COALESCE(b.insumo_id::text, b.produto_id::text, 'man:' || b.id::text)
             ELSE COALESCE(b.mao_obra_id::text, 'man:' || b.id::text) END AS chave,
        b.insumo_id, b.produto_id, b.mao_obra_id,
        COALESCE(NULLIF(btrim(ins.name), ''), NULLIF(btrim(prod.nome), ''), NULLIF(btrim(prod.descricao), ''),
                 NULLIF(btrim(mo.funcao), ''), NULLIF(btrim(b.item_nome_manual), ''), 'Item') AS descricao,
        COALESCE(NULLIF(btrim(ins.unit), ''), NULLIF(btrim(b.unidade), ''), NULLIF(btrim(prod.unidade), '')) AS unidade,
        CASE WHEN b.tipo = 'insumo'
             THEN s.qtd_servico * b.quantidade * (1 + COALESCE(b.perda_pct, 0) / 100.0)
             ELSE s.qtd_servico * b.quantidade END AS qtd,
        CASE WHEN b.tipo = 'insumo'
             THEN COALESCE(ins.current_cost, b.custo_unitario_manual, b.custo_unitario, 0)
             ELSE COALESCE(mo.custo_hora,   b.custo_unitario_manual, b.custo_unitario, 0) END AS custo_unit,
        COALESCE(b.perda_pct, 0) AS perda_pct
      FROM (
        SELECT servico_id, SUM(qtd) AS qtd_servico FROM (
          SELECT i.servico_id, i.quantidade AS qtd
          FROM erp_orcamentos_itens i
          WHERE p_orcamento_id IS NOT NULL AND i.orcamento_id = p_orcamento_id AND i.company_id = p_company_id
            AND i.servico_id IS NOT NULL AND i.excluido_em IS NULL
          UNION ALL
          SELECT oi.servico_id, oi.quantidade_contratada AS qtd
          FROM projetos_obra_item oi
          WHERE p_obra_id IS NOT NULL AND oi.obra_id = p_obra_id AND oi.company_id = p_company_id
            AND oi.servico_id IS NOT NULL AND oi.excluido_em IS NULL
        ) u GROUP BY servico_id
      ) s
      JOIN projetos_servicos_bom b ON b.servico_id = s.servico_id AND b.tipo IN ('insumo', 'mao_obra')
      LEFT JOIN m16_insumos      ins  ON ins.id = b.insumo_id
      LEFT JOIN erp_produtos     prod ON prod.id = b.produto_id
      LEFT JOIN projetos_mao_obra mo  ON mo.id = b.mao_obra_id
    ) e
    GROUP BY e.tipo, e.chave
  ) c
  LEFT JOIN erp_produtos ep ON ep.id = c.produto_id
  LEFT JOIN LATERAL (
    SELECT
      CASE WHEN c.tipo <> 'insumo' THEN NULL
           WHEN NULLIF(btrim(ep.unidade_compra), '') IS NOT NULL AND ep.fator_conversao > 0 THEN ep.unidade_compra
           WHEN upper(btrim(c.unidade)) IN ('UN','UND','UNID','UNIDADE','CX','CAIXA','PC','PÇ','PCA','PECA','PEÇA',
                                            'BD','BALDE','SC','SACO','ROL','RL','ROLO','GL','GALAO','GALÃO','LATA',
                                            'BR','BARRA','KIT','PCT','PACOTE','FD','FARDO','CJ','CONJ','CONJUNTO',
                                            'TB','TUBO','PAR','JG','JOGO','CT','CARTELA','BOB','BOBINA','FR','FRASCO')
             THEN c.unidade
           ELSE NULL END AS un_compra,
      CASE WHEN c.tipo <> 'insumo' THEN NULL
           WHEN NULLIF(btrim(ep.unidade_compra), '') IS NOT NULL AND ep.fator_conversao > 0 THEN ep.fator_conversao
           WHEN upper(btrim(c.unidade)) IN ('UN','UND','UNID','UNIDADE','CX','CAIXA','PC','PÇ','PCA','PECA','PEÇA',
                                            'BD','BALDE','SC','SACO','ROL','RL','ROLO','GL','GALAO','GALÃO','LATA',
                                            'BR','BARRA','KIT','PCT','PACOTE','FD','FARDO','CJ','CONJ','CONJUNTO',
                                            'TB','TUBO','PAR','JG','JOGO','CT','CARTELA','BOB','BOBINA','FR','FRASCO')
             THEN 1::numeric
           ELSE NULL END AS fator,
      CASE WHEN ep.fracao_entrega > 0 AND ep.fracao_entrega <= 1 THEN ep.fracao_entrega ELSE 1::numeric END AS fracao
  ) emb ON true;

  -- 7) Resumo para a tela/chamador
  SELECT count(*) FILTER (WHERE grupo = 'insumo'),
         count(*) FILTER (WHERE grupo = 'mao_obra'),
         COALESCE(sum(custo_total) FILTER (WHERE grupo = 'insumo'), 0),
         COALESCE(sum(custo_total) FILTER (WHERE grupo = 'mao_obra'), 0)
    INTO v_n_insumo, v_n_mo, v_c_insumo, v_c_mo
  FROM projetos_quantitativo_item
  WHERE quantitativo_id = v_quant_id;

  RETURN jsonb_build_object(
    'ok', true,
    'quantitativo_id', v_quant_id,
    'numero', v_numero,
    'versao', v_versao,
    'tipo', p_tipo,
    'linhas_insumo', v_n_insumo,
    'linhas_mao_obra', v_n_mo,
    'custo_insumo', round(v_c_insumo, 2),
    'custo_mao_obra', round(v_c_mo, 2),
    'custo_total', round(v_c_insumo + v_c_mo, 2)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_quantitativo_gerar(uuid, uuid, uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_quantitativo_gerar(uuid, uuid, uuid, text) TO authenticated, service_role;

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'hub_projetos', 'publicado'
FROM (VALUES
 ('projetos.quantitativo.col_entregar', 'Quantitativo', 'Entregar',
  'Nada a preencher: é calculado pela quantidade da obra, pela embalagem e pela menor fração de entrega do produto.',
  'É o que sai do estoque para a obra, igual na via interna e na do cliente. Arredonda sempre para cima, mas só até a próxima fração da embalagem (meia, um quarto…), nunca uma embalagem inteira a mais. A sobra do pacote aberto volta para o estoque.',
  'Parafuso em pacote com fração meia: a conta dá 0,45 pacote → entrega 0,5; dá 0,72 → entrega 1.',
  'Achar que é a compra do fornecedor: a compra (coluna Comprar) é em embalagens inteiras e desconta o estoque.',
  41, '/dashboard/projetos/quantitativo'),
 ('projetos.quantitativo.embalagem_fracao', 'Quantitativo', 'Menor fração que sai para a obra',
  'Escolha a menor parte da embalagem que vocês entregam: inteira, meia, um quarto, um décimo ou outra (ex.: 0,01 = 1 m de um rolo de 100 m).',
  'Define o arredondamento da coluna Entregar de qualquer item fracionado: parafuso, bucha, fio, cimento, argamassa. Vale para todos os quantitativos desta empresa.',
  'Saco de cimento de 50 kg com fração meia: a obra precisa de 60 kg → entrega 1,5 saco (75 kg) e 15 kg voltam ao estoque.',
  'Deixar "inteira" num item que vocês abrem e dividem: a entrega sai com uma embalagem a mais do que o necessário.',
  42, '/dashboard/projetos/quantitativo')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
