-- Hub de Projetos · Quantitativo (tela 336 · #13250) — VIA DE ESTOQUE / COMPRA (fatia banco).
-- O quantitativo já guarda, por item, as colunas unidade_compra / fator_conversao / quantidade_compra
-- (conversão de embalagem), mas o gerador fn_quantitativo_gerar nunca as preenchia: ficavam sempre NULL.
-- Esta migration faz o gerador preencher essas colunas, de forma ADITIVA, a partir do cadastro do próprio
-- produto (erp_produtos.unidade_compra / fator_conversao), sem mudar NENHUMA linha de custo/quantidade já
-- existente. A "via de estoque" da tela (próxima fatia) passa a ter dado para mostrar "quanto comprar" na
-- unidade de compra do produto. fator_conversao = unidades base por unidade de compra (1 CX = N UN).
-- quantidade_compra = ceil(quantidade_bruta / fator_conversao) (embalagem inteira; ver nota abaixo). Mão de obra e insumo sem produto ficam NULL.
--
-- Mudança pontual vs. a definição viva (pg_get_functiondef em 2026-12-05): apenas (a) 4 colunas novas na lista
-- do INSERT (incl. quantidade_sobra), (b) 4 expressões novas no SELECT e (c) um LEFT JOIN erp_produtos por produto_id. Todo o resto é
-- idêntico. Função SECURITY DEFINER com search_path public (lê erp_produtos pela guarda da própria empresa).

-- COMPRA EM EMBALAGEM INTEIRA (ajuste do Eng. Chefe, revisao 2026-12-05): no estoque compra-se a embalagem
-- fechada, entao quantidade_compra = ceil(quantidade_bruta / fator_conversao) (nº de embalagens, inteiro) e a
-- SOBRA (unidades base) = quantidade_compra * fator_conversao - quantidade_bruta (>= 0). Coluna aditiva.
ALTER TABLE public.projetos_quantitativo_item
  ADD COLUMN IF NOT EXISTS quantidade_sobra numeric;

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
  --    (ADITIVO) unidade_compra / fator_conversao / quantidade_compra vêm do cadastro do produto (erp_produtos):
  --    fator_conversao = unidades base por unidade de compra; quantidade_compra = quantidade_bruta / fator.
  INSERT INTO projetos_quantitativo_item
    (quantitativo_id, company_id, grupo, insumo_id, produto_id, mao_obra_id, descricao, unidade,
     unidade_compra, fator_conversao, quantidade_compra, quantidade_sobra,
     quantidade_bruta, custo_unitario, custo_total, memoria_calculo, ordem)
  SELECT
    v_quant_id, p_company_id,
    CASE WHEN c.tipo = 'insumo' THEN 'insumo' ELSE 'mao_obra' END,
    c.insumo_id, c.produto_id, c.mao_obra_id,
    c.descricao, c.unidade,
    ep.unidade_compra,
    ep.fator_conversao,
    -- embalagem inteira: só quando o produto TEM unidade de compra cadastrada (senão não há embalagem a
    -- comprar e a via de estoque fica NULL — evita "sobra" falsa em item sem embalagem).
    -- nº de embalagens = teto(bruta / fator); sobra (unidades base) = embalagens * fator - bruta (>= 0).
    CASE WHEN c.tipo = 'insumo' AND ep.unidade_compra IS NOT NULL
           AND ep.fator_conversao IS NOT NULL AND ep.fator_conversao > 0
         THEN ceil(c.qtd_bruta / ep.fator_conversao) END,
    CASE WHEN c.tipo = 'insumo' AND ep.unidade_compra IS NOT NULL
           AND ep.fator_conversao IS NOT NULL AND ep.fator_conversao > 0
         THEN round(ceil(c.qtd_bruta / ep.fator_conversao) * ep.fator_conversao - c.qtd_bruta, 4) END,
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
  ) c
  LEFT JOIN erp_produtos ep ON ep.id = c.produto_id;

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

-- Guarda de função (REVOKE anon + grants explícitos) — mantém a autoria por auth.uid e a guarda de empresa
-- já existentes no corpo (p_company_id validado contra get_user_company_ids). Não abre a função a anônimo.
REVOKE ALL ON FUNCTION public.fn_quantitativo_gerar(uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_quantitativo_gerar(uuid, uuid, uuid, text) TO authenticated, service_role;

-- SÓ-DEMO (seed de prova da via de estoque, ajuste do Eng. Chefe 2026-12-05): a DEMO Construtora não tinha
-- NENHUM produto com embalagem de compra (unidade_compra + fator_conversao > 1), então a via de estoque ficava
-- sempre NULL e não havia como provar "bruta × embalagens × sobra" na DEMO. Este UPDATE cadastra a embalagem de
-- UM único produto de BOM da DEMO Construtora ("Banda acústica", base rolo → caixa de 12 rolos), para o gerador
-- preencher quantidade_compra = ceil(bruta/12) e quantidade_sobra = ceil(bruta/12)*12 − bruta. Guardado
-- TRIPLAMENTE: pelo id do produto, pelo company_id da DEMO Construtora e por companies.is_demo = true (nunca toca
-- produto de cliente real). Idempotente (só grava se ainda estiver sem embalagem). Não altera a unidade base nem
-- nenhuma linha de custo/quantidade existente.
UPDATE public.erp_produtos p
   SET unidade_compra  = 'caixa',
       fator_conversao = 12
 WHERE p.id = 'ee93e898-d41b-4a50-831e-6ed04cbea649'
   AND p.company_id = 'b0700000-0000-4000-a000-000000000006'
   AND EXISTS (SELECT 1 FROM public.companies c
                WHERE c.id = p.company_id AND c.is_demo = true)
   AND (p.unidade_compra IS NULL OR p.fator_conversao IS NULL OR p.fator_conversao = 1);
