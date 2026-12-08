-- Hub de Projetos · "Gerar quantitativo + 3 vias" (CEO 03/12, crítico · chamado #13250 / Tryo Gesso) — PR 1, fatia B:
-- CÁLCULO / GERAÇÃO do quantitativo sobre a fundação da fatia A (#7673: projetos_quantitativo + _item + numeração).
--
-- O QUE FAZ: fn_quantitativo_gerar(empresa, orçamento XOR obra, tipo) lê os itens de SERVIÇO da origem
-- (erp_orcamentos_itens.servico_id / projetos_obra_item.servico_id, com a quantidade do serviço), expande a
-- composição (projetos_servicos_bom) de cada serviço — a MESMA conta do simulador fn_simular_montagem (RD-65,
-- fonte única): insumo → qtd_serviço × coeficiente × (1 + perda%); mão de obra → qtd_serviço × horas —,
-- CONSOLIDA por insumo e por função, grava uma linha por item consolidado em projetos_quantitativo_item com a
-- "conta aberta" (memoria_calculo, RD-38/RD-98) e cria a VERSÃO vigente do documento (a anterior vira substituída).
--
-- O arredondamento para a UNIDADE DE COMPRA (unidade_compra/fator_conversao/quantidade_compra) fica para a fatia
-- das 3 vias, quando houver a conversão de embalagem provada no dado — aqui a quantidade é a BRUTA na unidade base,
-- honesta (RD-38: nada de conversão inventada). custo_unitario/custo_total são custo de COMPOSIÇÃO do serviço
-- (material + horas da função), não salário individual de pessoa — nenhuma tabela de pessoa/salário é lida
-- (compliance_funcionarios/agency_timesheet/agency_equipe), fora do escopo do RD-79.
--
-- Segurança: SECURITY DEFINER com guarda de empresa (get_user_company_ids) e de usuário (auth.uid); toda leitura e
-- escrita presa a p_company_id; a origem precisa ser da empresa. Aditiva e idempotente (CREATE OR REPLACE). Não há
-- tela nova nesta fatia (RD-95 entra na fatia das vias, como na fatia A). Não toca dado de cliente.

CREATE OR REPLACE FUNCTION public.fn_quantitativo_gerar(
  p_company_id   uuid,
  p_orcamento_id uuid DEFAULT NULL,
  p_obra_id      uuid DEFAULT NULL,
  p_tipo         text DEFAULT 'orcamento'
) RETURNS jsonb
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
  INSERT INTO projetos_quantitativo_item
    (quantitativo_id, company_id, grupo, insumo_id, produto_id, mao_obra_id, descricao, unidade,
     quantidade_bruta, custo_unitario, custo_total, memoria_calculo, ordem)
  SELECT
    v_quant_id, p_company_id,
    CASE WHEN c.tipo = 'insumo' THEN 'insumo' ELSE 'mao_obra' END,
    c.insumo_id, c.produto_id, c.mao_obra_id,
    c.descricao, c.unidade,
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
        COALESCE(ins.name, prod.descricao, mo.funcao, b.item_nome_manual, 'Item') AS descricao,
        COALESCE(ins.unit, b.unidade) AS unidade,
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
  ) c;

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
GRANT EXECUTE ON FUNCTION public.fn_quantitativo_gerar(uuid, uuid, uuid, text) TO authenticated;

COMMENT ON FUNCTION public.fn_quantitativo_gerar(uuid, uuid, uuid, text) IS
  'Gera a versão vigente do quantitativo (Hub · #13250) a partir de um orçamento OU obra: expande projetos_servicos_bom por serviço (mesma conta do simulador), consolida por insumo/função e grava projetos_quantitativo_item com a conta aberta. SECURITY DEFINER com guarda por empresa.';
