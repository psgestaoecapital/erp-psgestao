-- 20261212172120_os_desconto_por_item.sql
-- OFICINA · Desconto por ITEM (peça/serviço) da OS — pedido da Jordana (PS Gestão).
-- NÚCLEO COMPARTILHADO (OS: total, faturamento, NF-e/NFS-e, todas as empresas de oficina) · revisao-eng-chefe.
--
-- Hoje só existe desconto no TOTAL da OS (fn_os_aplicar_desconto). Esta migration acrescenta desconto por LINHA
-- de item, mantendo o desconto da OS. ADITIVA e IDEMPOTENTE: coluna nova com DEFAULT 0 (sem backfill); nenhum total
-- de OS existente muda (todos os itens nascem com desconto 0). Faixa de segundos :20 (jordana).
--
-- Valor líquido do item = preco*quantidade - desconto_valor. O total da OS passa a somar os LÍQUIDOS dos itens
-- aprovados (+ hora + deslocamento) - desconto da OS. A alçada (teto desconto_os_teto_pct sobre o BRUTO da OS) passa
-- a considerar a SOMA (descontos de todos os itens + desconto da OS). OS faturada continua bloqueada.
--
-- RD-38: toda função abaixo foi lida VIVA (pg_get_functiondef) antes de ser reescrita; preserva-se a semântica
-- existente (bifurcação #108 sem itens aprovados; rateio do desconto da OS na NF-e com ajuste de centavos; guardas de
-- acesso; bloqueio pós-faturamento) e só se acrescenta o desconto por item.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Colunas de desconto no item (aditivas, idempotentes). Valor líquido = preco*qty - desconto_valor.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.erp_os_diagnostico_item
  ADD COLUMN IF NOT EXISTS desconto_valor         numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS desconto_percentual    numeric,
  ADD COLUMN IF NOT EXISTS desconto_concedido_por uuid,
  ADD COLUMN IF NOT EXISTS desconto_concedido_em  timestamptz,
  ADD COLUMN IF NOT EXISTS desconto_aprovado_por  uuid,
  ADD COLUMN IF NOT EXISTS desconto_motivo        text;

-- CHECK: desconto >= 0 e <= valor do item (preco*quantidade). Todas as linhas existentes têm desconto 0 → validam.
DO $chk$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_os_diag_item_desconto_chk') THEN
    ALTER TABLE public.erp_os_diagnostico_item
      ADD CONSTRAINT erp_os_diag_item_desconto_chk
      CHECK (desconto_valor >= 0 AND desconto_valor <= COALESCE(preco,0) * COALESCE(quantidade,1));
  END IF;
END $chk$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) fn_os_recalcular_total_interno: total = Σ LÍQUIDO dos itens aprovados + hora + deslocamento - desconto da OS.
--    valor_servico / valor_materiais passam a ser LÍQUIDOS de desconto de item. Bifurcação #108 preservada.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_os_recalcular_total_interno(p_os_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_serv numeric := 0; v_mat numeric := 0; v_tem_itens boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM erp_os_diagnostico_item WHERE os_id = p_os_id AND aprovado IS TRUE)
    INTO v_tem_itens;

  -- #108 · BIFURCAÇÃO INTENCIONAL: sem itens aprovados o serviço/hora foram lançados À MÃO e o total pode
  -- não bater com a soma dos componentes (legado). Re-derivar (itens=0) zeraria o serviço e destruiria o
  -- total. Então preservamos: o total gravado é o bruto; o desconto é aplicado por fn_os_aplicar_desconto.
  IF NOT v_tem_itens THEN
    RETURN;
  END IF;

  -- LÍQUIDO por item = preco*qty - desconto_valor do item (desconto por item · pedido Jordana).
  SELECT
    COALESCE(SUM((preco * COALESCE(quantidade,1)) - COALESCE(desconto_valor,0)) FILTER (WHERE tipo IN ('servico','mao_obra','mão de obra')),0),
    COALESCE(SUM((preco * COALESCE(quantidade,1)) - COALESCE(desconto_valor,0)) FILTER (WHERE tipo IS NULL OR tipo NOT IN ('servico','mao_obra','mão de obra')),0)
  INTO v_serv, v_mat
  FROM erp_os_diagnostico_item WHERE os_id = p_os_id AND aprovado IS TRUE;

  UPDATE erp_os SET
    valor_servico   = v_serv,
    valor_materiais = v_mat,
    total = GREATEST(v_serv + v_mat + COALESCE(valor_hora,0) + COALESCE(valor_deslocamento,0) - COALESCE(desconto_valor,0), 0),
    updated_at = now()
  WHERE id = p_os_id;
END $function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) fn_os_item_recalcular_total (trigger): recalcular TAMBÉM quando só o desconto do item muda.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_os_item_recalcular_total()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  -- #257: update que não mexe em preço/quantidade/tipo/aprovação/OS/DESCONTO (ex.: ligar produto_id, descrição, marca
  -- de estoque) não recalcula — o total de OS faturada nunca muda por um vínculo de cadastro. O desconto por item
  -- (pedido Jordana) entra no distinct: mudar só o desconto do item recalcula o total.
  IF TG_OP = 'UPDATE'
     AND NEW.preco IS NOT DISTINCT FROM OLD.preco
     AND NEW.quantidade IS NOT DISTINCT FROM OLD.quantidade
     AND NEW.tipo IS NOT DISTINCT FROM OLD.tipo
     AND NEW.aprovado IS NOT DISTINCT FROM OLD.aprovado
     AND NEW.os_id IS NOT DISTINCT FROM OLD.os_id
     AND NEW.desconto_valor IS NOT DISTINCT FROM OLD.desconto_valor THEN
    RETURN NULL;
  END IF;
  PERFORM public.fn_os_recalcular_total_interno(COALESCE(NEW.os_id, OLD.os_id));
  RETURN NULL;
END $function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) fn_os_aplicar_desconto (desconto da OS): o BRUTO continua sendo preco*qty dos itens aprovados (+hora+desloc);
--    valor_servico/valor_materiais gravados LÍQUIDOS de item; a alçada compara a SOMA (descontos de item + da OS).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_os_aplicar_desconto(p_os_id uuid, p_desconto_valor numeric, p_aprovado_por uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_os record; v_tem_itens boolean; v_serv numeric := 0; v_mat numeric := 0;
  v_desc_itens numeric := 0; v_gross numeric; v_liquido_itens numeric;
  v_desc numeric; v_teto_pct numeric; v_teto_valor numeric; v_total_novo numeric;
BEGIN
  SELECT * INTO v_os FROM erp_os WHERE id = p_os_id;
  IF v_os IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'OS não encontrada'); END IF;
  IF NOT (v_os.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa'); END IF;

  -- bloqueado após faturado (exige estorno; senão OS e título divergem)
  IF COALESCE(v_os.titulos_gerados, false) OR v_os.lancamento_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'ja_faturada', true,
      'erro', 'OS já faturada — alterar o desconto exige estornar o faturamento primeiro.'); END IF;

  v_desc := round(COALESCE(p_desconto_valor, 0), 2);
  IF v_desc < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Desconto não pode ser negativo.'); END IF;

  -- BRUTO (gross) antes de QUALQUER desconto — a bifurcação do #108. v_desc_itens = Σ desconto já aplicado por item.
  SELECT EXISTS (SELECT 1 FROM erp_os_diagnostico_item WHERE os_id = p_os_id AND aprovado IS TRUE) INTO v_tem_itens;
  IF v_tem_itens THEN
    SELECT
      COALESCE(SUM((preco * COALESCE(quantidade,1)) - COALESCE(desconto_valor,0)) FILTER (WHERE tipo IN ('servico','mao_obra','mão de obra')),0),
      COALESCE(SUM((preco * COALESCE(quantidade,1)) - COALESCE(desconto_valor,0)) FILTER (WHERE tipo IS NULL OR tipo NOT IN ('servico','mao_obra','mão de obra')),0),
      COALESCE(SUM(COALESCE(desconto_valor,0)),0)
    INTO v_serv, v_mat, v_desc_itens FROM erp_os_diagnostico_item WHERE os_id = p_os_id AND aprovado IS TRUE;
    -- líquido dos itens (já sem o desconto de item) + hora + deslocamento → teto p/ o desconto da OS
    v_liquido_itens := round(v_serv + v_mat + COALESCE(v_os.valor_hora,0) + COALESCE(v_os.valor_deslocamento,0), 2);
    -- bruto = líquido dos itens + Σ descontos de item (reconstrói o valor cheio) + hora + deslocamento
    v_gross := round(v_liquido_itens + v_desc_itens, 2);
  ELSE
    -- sem itens: o total GRAVADO (à mão) é o líquido; recupera o bruto somando o desconto anterior.
    v_liquido_itens := round(COALESCE(v_os.total,0) + COALESCE(v_os.desconto_valor,0), 2);
    v_gross := v_liquido_itens;  -- sem itens não há desconto de item
    v_desc_itens := 0;
  END IF;

  IF v_desc > v_liquido_itens THEN
    RETURN jsonb_build_object('ok', false, 'erro',
      'Desconto (R$ '||to_char(v_desc,'FM999999990.00')||') não pode ultrapassar o total da OS (R$ '||to_char(v_liquido_itens,'FM999999990.00')||').'); END IF;

  -- alçada: teto percentual por empresa (default 10%) sobre o BRUTO. Acima do teto (Σ descontos de item + da OS)
  -- exige aprovação.
  SELECT COALESCE(desconto_os_teto_pct, 10) INTO v_teto_pct FROM erp_oficina_parametros WHERE company_id = v_os.company_id;
  v_teto_pct := COALESCE(v_teto_pct, 10);
  v_teto_valor := round(v_gross * v_teto_pct / 100, 2);
  IF (v_desc_itens + v_desc) > v_teto_valor AND p_aprovado_por IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'precisa_aprovacao', true, 'teto_pct', v_teto_pct, 'teto_valor', v_teto_valor,
      'desconto_itens', v_desc_itens,
      'erro', 'Desconto acima do teto de '||to_char(v_teto_pct,'FM990.00')||'% (R$ '||to_char(v_teto_valor,'FM999999990.00')||') somando os descontos por item — precisa de aprovação de quem tem alçada.'); END IF;

  v_total_novo := GREATEST(round(v_liquido_itens - v_desc, 2), 0);
  UPDATE public.erp_os SET
    desconto_valor         = v_desc,
    desconto_percentual    = CASE WHEN v_gross > 0 THEN round(v_desc * 100 / v_gross, 4) ELSE 0 END,
    valor_servico          = CASE WHEN v_tem_itens THEN v_serv ELSE valor_servico END,
    valor_materiais        = CASE WHEN v_tem_itens THEN v_mat  ELSE valor_materiais END,
    total                  = v_total_novo,
    desconto_concedido_por = auth.uid(),
    desconto_concedido_em  = now(),
    desconto_aprovado_por  = p_aprovado_por,
    updated_at             = now()
  WHERE id = p_os_id;

  RETURN jsonb_build_object('ok', true, 'gross', v_gross, 'desconto', v_desc, 'desconto_itens', v_desc_itens,
    'total', v_total_novo,
    'percentual', CASE WHEN v_gross > 0 THEN round(v_desc * 100 / v_gross, 4) ELSE 0 END,
    'teto_pct', v_teto_pct, 'teto_valor', v_teto_valor, 'aprovado_por', p_aprovado_por);
END $function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5) fn_os_item_aplicar_desconto (NOVA): desconto numa LINHA de item. Valor 0 remove. Não passa do valor do item.
--    Alçada: SOMA (descontos de todos os itens aprovados + desconto da OS) vs teto% sobre o BRUTO. OS faturada bloqueia.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_os_item_aplicar_desconto(
  p_item_id uuid, p_desconto_valor numeric, p_aprovado_por uuid DEFAULT NULL::uuid, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_it record; v_os record; v_desc numeric; v_item_bruto numeric;
  v_gross numeric; v_desc_outros numeric; v_desc_itens numeric; v_teto_pct numeric; v_teto_valor numeric;
  v_os_total numeric;
BEGIN
  SELECT i.id, i.os_id, i.company_id, i.preco, i.quantidade, i.aprovado, i.descricao
    INTO v_it FROM erp_os_diagnostico_item i WHERE i.id = p_item_id;
  IF v_it.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Item não encontrado'); END IF;
  IF NOT (v_it.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa'); END IF;

  SELECT * INTO v_os FROM erp_os WHERE id = v_it.os_id;
  IF v_os IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'OS não encontrada'); END IF;

  -- OS faturada: mesma mensagem da fn_os_aplicar_desconto.
  IF COALESCE(v_os.titulos_gerados, false) OR v_os.lancamento_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'ja_faturada', true,
      'erro', 'OS já faturada — alterar o desconto exige estornar o faturamento primeiro.'); END IF;

  v_desc := round(COALESCE(p_desconto_valor, 0), 2);
  IF v_desc < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Desconto não pode ser negativo.'); END IF;

  v_item_bruto := round(COALESCE(v_it.preco,0) * COALESCE(v_it.quantidade,1), 2);
  IF v_desc > v_item_bruto THEN
    RETURN jsonb_build_object('ok', false, 'erro',
      'Desconto (R$ '||to_char(v_desc,'FM999999990.00')||') não pode ultrapassar o valor do item (R$ '||to_char(v_item_bruto,'FM999999990.00')||').'); END IF;

  -- BRUTO da OS (itens aprovados preco*qty + hora + deslocamento) e Σ descontos dos OUTROS itens aprovados.
  SELECT
    COALESCE(SUM((preco * COALESCE(quantidade,1))) FILTER (WHERE aprovado IS TRUE),0),
    COALESCE(SUM(COALESCE(desconto_valor,0)) FILTER (WHERE aprovado IS TRUE AND id <> p_item_id),0)
  INTO v_gross, v_desc_outros FROM erp_os_diagnostico_item WHERE os_id = v_it.os_id;
  v_gross := round(v_gross + COALESCE(v_os.valor_hora,0) + COALESCE(v_os.valor_deslocamento,0), 2);

  -- soma de descontos considerada na alçada: outros itens aprovados + ESTE (se aprovado) + desconto da OS.
  v_desc_itens := v_desc_outros + (CASE WHEN v_it.aprovado IS TRUE THEN v_desc ELSE 0 END);

  SELECT COALESCE(desconto_os_teto_pct, 10) INTO v_teto_pct FROM erp_oficina_parametros WHERE company_id = v_os.company_id;
  v_teto_pct := COALESCE(v_teto_pct, 10);
  v_teto_valor := round(v_gross * v_teto_pct / 100, 2);
  IF (v_desc_itens + COALESCE(v_os.desconto_valor,0)) > v_teto_valor AND p_aprovado_por IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'precisa_aprovacao', true, 'teto_pct', v_teto_pct, 'teto_valor', v_teto_valor,
      'erro', 'Desconto acima do teto de '||to_char(v_teto_pct,'FM990.00')||'% (R$ '||to_char(v_teto_valor,'FM999999990.00')||') somando os descontos por item e o da OS — precisa de aprovação de quem tem alçada.'); END IF;

  UPDATE public.erp_os_diagnostico_item SET
    desconto_valor         = v_desc,
    desconto_percentual    = CASE WHEN v_item_bruto > 0 THEN round(v_desc * 100 / v_item_bruto, 4) ELSE 0 END,
    desconto_concedido_por = auth.uid(),
    desconto_concedido_em  = now(),
    desconto_aprovado_por  = p_aprovado_por,
    desconto_motivo        = NULLIF(btrim(COALESCE(p_motivo,'')), '')
  WHERE id = p_item_id;
  -- o trigger trg_os_item_recalcular_total recalcula o total da OS (inclui desconto_valor no distinct).

  SELECT total INTO v_os_total FROM erp_os WHERE id = v_it.os_id;

  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'desconto', v_desc,
    'valor_item', v_item_bruto, 'valor_liquido', GREATEST(v_item_bruto - v_desc, 0),
    'percentual', CASE WHEN v_item_bruto > 0 THEN round(v_desc * 100 / v_item_bruto, 4) ELSE 0 END,
    'teto_pct', v_teto_pct, 'teto_valor', v_teto_valor, 'aprovado_por', p_aprovado_por,
    'os_total', v_os_total, 'removido', (v_desc = 0));
END $function$;

REVOKE ALL ON FUNCTION public.fn_os_item_aplicar_desconto(uuid, numeric, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_os_item_aplicar_desconto(uuid, numeric, uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_os_item_aplicar_desconto(uuid, numeric, uuid, text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6) fn_os_nfe_preparar: o desconto que a NF-e carrega por peça = desconto do PRÓPRIO item (incondicional) +
--    rateio proporcional do desconto da OS sobre o valor JÁ LÍQUIDO. Mantém o ajuste de centavos no último item
--    (só a parcela do rateio da OS) e a regra LEAST(desconto, subtotal). base_rateio passa a ser LÍQUIDA.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_os_nfe_preparar(p_os_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_os record; v_doc text; v_tipo text; v_modo text; v_troca boolean;
  v_c_razao text; v_c_doc text; v_c_email text; v_c_logr text; v_c_num text;
  v_c_bairro text; v_c_cidade text; v_c_uf text; v_c_cep text; v_c_ibge text;
  v_emitiveis jsonb; v_texto_livre jsonb; v_bloq_fiscal jsonb;
  v_val_esperado numeric; v_val_emitivel numeric; v_qtd_peca int;
  v_desconto numeric; v_base_rateio numeric; v_desc_emitivel numeric;
  v_dest_faltando text[] := ARRAY[]::text[];
  v_bloq_sped int;
BEGIN
  SELECT id, company_id, numero, cliente_id, cliente_nome, cliente_cnpj, defeito_relatado,
         COALESCE(desconto_valor, 0) AS desconto_valor
    INTO v_os FROM erp_os WHERE id = p_os_id;
  IF v_os IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'nao_encontrada', 'erro', 'OS não encontrada.'); END IF;
  IF NOT (v_os.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_acesso', 'erro', 'Sem acesso a esta empresa.'); END IF;

  SELECT COALESCE(modo_baixa_estoque, 'faturamento') INTO v_modo
    FROM erp_oficina_parametros WHERE company_id = v_os.company_id;
  v_troca := COALESCE(v_modo, 'faturamento') = 'baixar_estoque';  -- só este modo permite troca e bloqueia '99'

  SELECT COUNT(*) FILTER (WHERE tipo='peca' AND aprovado IS TRUE),
         COALESCE(SUM(ROUND(COALESCE(preco,0)*COALESCE(quantidade,1),2)) FILTER (WHERE tipo='peca' AND aprovado IS TRUE), 0)
    INTO v_qtd_peca, v_val_esperado
  FROM erp_os_diagnostico_item WHERE os_id = p_os_id AND company_id = v_os.company_id;

  IF v_qtd_peca = 0 THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_peca',
      'erro', 'Esta OS não tem peça aprovada — NF-e de produto é para mercadoria. (Serviços saem na NFS-e.)'); END IF;

  v_desconto := COALESCE(v_os.desconto_valor, 0);
  -- base do rateio do desconto da OS = soma dos valores LÍQUIDOS (preco*qty - desconto do item) dos aprovados.
  SELECT COALESCE(SUM(ROUND(COALESCE(preco,0)*COALESCE(quantidade,1) - COALESCE(desconto_valor,0), 2)), 0)
    INTO v_base_rateio
  FROM erp_os_diagnostico_item WHERE os_id = p_os_id AND company_id = v_os.company_id AND aprovado IS TRUE;

  -- peças emitíveis: aprovadas, com produto_id de catálogo. O produto de FATURAMENTO (origem OU troca,
  -- só no modo baixar_estoque) define NCM/CFOP/unidade/sped e precisa ter NCM de 8 dígitos.
  WITH emit_src AS (
    SELECT i.id, i.produto_id AS produto_origem_id,
           COALESCE(f.produto_faturamento_id, i.produto_id) AS produto_faturamento_id,
           COALESCE(NULLIF(po.descricao,''), po.nome, i.descricao) AS descricao,
           CASE WHEN f.produto_faturamento_id IS NOT NULL
                THEN COALESCE(NULLIF(pf.descricao,''), pf.nome) END AS faturado_como,
           COALESCE(i.quantidade,1) AS quantidade,
           COALESCE(i.preco,0) AS preco_unitario,
           ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1),2) AS subtotal,
           ROUND(COALESCE(i.desconto_valor,0),2) AS desconto_item,                                   -- desconto do PRÓPRIO item
           ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1) - COALESCE(i.desconto_valor,0),2) AS subtotal_liq,
           pf.ncm, COALESCE(pf.cfop_venda,'5102') AS cfop, COALESCE(pf.unidade,'UN') AS unidade,
           COALESCE(pf.tipo_item_sped,'') AS tipo_item_sped,
           (v_troca AND COALESCE(pf.tipo_item_sped,'') = '99') AS faturamento_bloqueado,
           i.ordem, i.created_at
    FROM erp_os_diagnostico_item i
    JOIN erp_produtos po ON po.id = i.produto_id AND po.company_id = v_os.company_id
    LEFT JOIN erp_os_nfe_item_faturamento f
           ON v_troca AND f.os_id = p_os_id AND f.item_os_id = i.id AND f.company_id = v_os.company_id
    JOIN erp_produtos pf ON pf.id = COALESCE(f.produto_faturamento_id, i.produto_id) AND pf.company_id = v_os.company_id
    WHERE i.os_id = p_os_id AND i.company_id = v_os.company_id
      AND i.tipo='peca' AND i.aprovado IS TRUE
      AND COALESCE(i.preco,0) > 0
      AND pf.ncm IS NOT NULL AND regexp_replace(pf.ncm,'[^0-9]','','g') ~ '^[0-9]{8}$'
  ),
  emit_calc AS (
    SELECT e.*,
           ROW_NUMBER() OVER (ORDER BY e.ordem, e.created_at) AS rn,
           COUNT(*)     OVER () AS total_rn,
           SUM(e.subtotal) OVER () AS soma_emit,
           SUM(e.subtotal_liq) OVER () AS soma_emit_liq,
           -- parcela do desconto da OS rateada neste item, proporcional ao valor LÍQUIDO (não ao bruto)
           CASE WHEN v_desconto > 0 AND v_base_rateio > 0
                THEN LEAST(ROUND(v_desconto * e.subtotal_liq / v_base_rateio, 2), e.subtotal_liq) ELSE 0 END AS d_os
    FROM emit_src e
  ),
  emit_fin AS (
    SELECT c.*,
           CASE WHEN v_desconto > 0 AND v_base_rateio > 0
                THEN LEAST(ROUND(v_desconto * c.soma_emit_liq / v_base_rateio, 2), c.soma_emit_liq) ELSE 0 END AS alvo_os,
           SUM(c.d_os) OVER () AS soma_d_os
    FROM emit_calc c
  )
  SELECT jsonb_agg(jsonb_build_object(
           'item_id', id, 'produto_id', produto_faturamento_id,
           'produto_origem_id', produto_origem_id, 'produto_faturamento_id', produto_faturamento_id,
           'descricao', descricao, 'faturado_como', faturado_como,
           'quantidade', quantidade, 'preco_unitario', preco_unitario, 'subtotal', subtotal,
           'desconto_item', desconto_item,                                                           -- incondicional do item
           -- rateio da OS neste item (com ajuste de centavos no último) + o desconto do próprio item,
           -- limitado ao subtotal bruto (LEAST). É o que a NF-e carrega por peça.
           'desconto_os_rateado', GREATEST(0, LEAST(
             d_os + CASE WHEN rn = total_rn THEN (alvo_os - soma_d_os) ELSE 0 END, subtotal_liq)),
           'desconto_rateado', GREATEST(0, LEAST(
             desconto_item + d_os + CASE WHEN rn = total_rn THEN (alvo_os - soma_d_os) ELSE 0 END, subtotal)),
           'ncm', ncm, 'cfop', cfop, 'unidade', unidade,
           'tipo_item_sped', tipo_item_sped, 'faturamento_bloqueado', faturamento_bloqueado
         ) ORDER BY rn)
    INTO v_emitiveis
  FROM emit_fin;

  SELECT jsonb_agg(jsonb_build_object('descricao', i.descricao, 'subtotal', ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1),2)) ORDER BY i.ordem)
    INTO v_texto_livre
  FROM erp_os_diagnostico_item i
  WHERE i.os_id = p_os_id AND i.company_id = v_os.company_id
    AND i.tipo='peca' AND i.aprovado IS TRUE AND i.produto_id IS NULL;

  SELECT jsonb_agg(jsonb_build_object('descricao', COALESCE(NULLIF(p.descricao,''), p.nome, i.descricao)) ORDER BY i.ordem)
    INTO v_bloq_fiscal
  FROM erp_os_diagnostico_item i
  JOIN erp_produtos p ON p.id = i.produto_id AND p.company_id = v_os.company_id
  WHERE i.os_id = p_os_id AND i.company_id = v_os.company_id
    AND i.tipo='peca' AND i.aprovado IS TRUE
    AND (COALESCE(i.preco,0) <= 0 OR p.ncm IS NULL OR regexp_replace(COALESCE(p.ncm,''),'[^0-9]','','g') !~ '^[0-9]{8}$');

  v_val_emitivel := COALESCE((SELECT SUM((e->>'subtotal')::numeric) FROM jsonb_array_elements(COALESCE(v_emitiveis,'[]'::jsonb)) e), 0);
  v_desc_emitivel := COALESCE((SELECT SUM((e->>'desconto_rateado')::numeric) FROM jsonb_array_elements(COALESCE(v_emitiveis,'[]'::jsonb)) e), 0);
  -- quantas peças emitíveis ainda estão com item de faturamento '99' (bloqueiam a emissão neste modo)
  v_bloq_sped := COALESCE((SELECT count(*) FROM jsonb_array_elements(COALESCE(v_emitiveis,'[]'::jsonb)) e WHERE (e->>'faturamento_bloqueado')::boolean), 0);

  IF v_os.cliente_id IS NOT NULL THEN
    SELECT razao_social, COALESCE(cnpj_cpf, cpf_cnpj), email, logradouro, numero, bairro, cidade, uf, cep, codigo_ibge_municipio
      INTO v_c_razao, v_c_doc, v_c_email, v_c_logr, v_c_num, v_c_bairro, v_c_cidade, v_c_uf, v_c_cep, v_c_ibge
      FROM erp_clientes WHERE id = v_os.cliente_id;
  END IF;
  v_doc := regexp_replace(COALESCE(v_c_doc, v_os.cliente_cnpj, ''), '[^0-9]', '', 'g');
  v_tipo := CASE WHEN length(v_doc) = 14 THEN 'cnpj' WHEN length(v_doc) = 11 THEN 'cpf' ELSE 'indefinido' END;
  IF length(v_doc) NOT IN (11,14) THEN v_dest_faltando := array_append(v_dest_faltando, 'CNPJ/CPF'); END IF;
  IF COALESCE(v_c_logr,'') = '' THEN v_dest_faltando := array_append(v_dest_faltando, 'endereço (logradouro)'); END IF;
  IF COALESCE(v_c_cep,'') = ''  THEN v_dest_faltando := array_append(v_dest_faltando, 'CEP'); END IF;
  IF COALESCE(v_c_uf,'') = ''   THEN v_dest_faltando := array_append(v_dest_faltando, 'UF'); END IF;
  IF COALESCE(v_c_cidade,'') = '' THEN v_dest_faltando := array_append(v_dest_faltando, 'cidade'); END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'os_numero', v_os.numero,
    'modo_baixa_estoque', COALESCE(v_modo,'faturamento'),
    'permite_troca', v_troca,                       -- #9726 · só modo baixar_estoque
    'bloqueios_sped', v_bloq_sped,                  -- #9726 · itens com faturamento '99' (bloqueiam a emissão)
    'valor_esperado', v_val_esperado,
    'valor_emitivel', v_val_emitivel,
    'desconto_os', v_desconto,
    'desconto_emitivel', v_desc_emitivel,
    'qtd_pecas', v_qtd_peca,
    'itens_emitiveis', COALESCE(v_emitiveis, '[]'::jsonb),
    'itens_texto_livre', COALESCE(v_texto_livre, '[]'::jsonb),
    'itens_sem_fiscal', COALESCE(v_bloq_fiscal, '[]'::jsonb),
    'destinatario', jsonb_build_object(
      'nome', COALESCE(v_c_razao, v_os.cliente_nome),
      'documento', v_doc, 'tipo', v_tipo, 'email', v_c_email,
      'logradouro', v_c_logr, 'numero', v_c_num, 'bairro', v_c_bairro,
      'cidade', v_c_cidade, 'uf', v_c_uf, 'cep', v_c_cep, 'codigo_municipio', v_c_ibge,
      'ok', (array_length(v_dest_faltando,1) IS NULL),
      'faltando', v_dest_faltando
    )
  );
END $function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7) fn_os_nfse_preparar: o valor dos serviços passa a ser LÍQUIDO do desconto de item (preco*qty - desconto).
--    O desconto da OS (misto peças+serviços) continua FORA da NFS-e, como hoje.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_os_nfse_preparar(p_os_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_os record; v_qtd_serv int; v_val_serv numeric; v_val_pecas numeric;
  v_c_doc text; v_c_email text; v_c_razao text; v_doc text; v_tipo text;
  v_servicos jsonb; v_default uuid; v_grupos jsonb; v_sem_vinculo jsonb;
BEGIN
  SELECT id, company_id, numero, cliente_id, cliente_nome, cliente_cnpj, defeito_relatado, descricao_servico
    INTO v_os FROM erp_os WHERE id = p_os_id;
  IF v_os IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'nao_encontrada', 'erro', 'OS não encontrada.'); END IF;
  IF NOT (v_os.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_acesso', 'erro', 'Sem acesso a esta empresa.'); END IF;
  -- valores LÍQUIDOS do desconto por item (preco*qty - desconto do item).
  SELECT
    COUNT(*) FILTER (WHERE tipo = 'servico' AND aprovado IS TRUE),
    COALESCE(SUM(ROUND(COALESCE(preco,0) * COALESCE(quantidade,1) - COALESCE(desconto_valor,0), 2)) FILTER (WHERE tipo = 'servico' AND aprovado IS TRUE), 0),
    COALESCE(SUM(ROUND(COALESCE(preco,0) * COALESCE(quantidade,1) - COALESCE(desconto_valor,0), 2)) FILTER (WHERE tipo = 'peca' AND aprovado IS TRUE), 0)
    INTO v_qtd_serv, v_val_serv, v_val_pecas
  FROM erp_os_diagnostico_item WHERE os_id = p_os_id AND company_id = v_os.company_id;
  IF v_qtd_serv = 0 THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_servico', 'valor_pecas', v_val_pecas,
      'erro', 'Esta OS não tem serviço aprovado no diagnóstico — NFS-e é nota de serviço. Peças saem na NF-e de produto (Fase 3), não aqui.'); END IF;
  IF COALESCE(v_val_serv, 0) <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'servico_sem_preco', 'valor_pecas', v_val_pecas,
      'erro', 'Os serviços aprovados desta OS estão sem preço. Defina o preço do serviço no diagnóstico antes de emitir a NFS-e.'); END IF;
  SELECT jsonb_agg(jsonb_build_object('id', s.id,
           'descricao', COALESCE(NULLIF(s.descricao_detalhada, ''), s.descricao_resumida),
           'codigo_servico_municipio', s.codigo_servico_municipio, 'codigo_lc116', s.codigo_lc116,
           'aliquota_iss', COALESCE(s.aliquota_iss, 0)) ORDER BY s.descricao_resumida)
    INTO v_servicos FROM erp_servicos s
   WHERE s.company_id = v_os.company_id AND s.ativo IS TRUE
     AND COALESCE(s.codigo_lc116, '') <> '' AND COALESCE(s.codigo_servico_municipio, '') <> '';
  IF v_servicos IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_servico_fiscal', 'valor_servicos', v_val_serv, 'valor_pecas', v_val_pecas,
      'erro', 'Nenhum serviço fiscal cadastrado com item LC116 + código municipal. Cadastre em Cadastros › Serviços antes de emitir a NFS-e.'); END IF;
  IF jsonb_array_length(v_servicos) = 1 THEN v_default := (v_servicos->0->>'id')::uuid; END IF;
  IF v_os.cliente_id IS NOT NULL THEN
    SELECT COALESCE(cnpj_cpf, cpf_cnpj), email, razao_social
      INTO v_c_doc, v_c_email, v_c_razao FROM erp_clientes WHERE id = v_os.cliente_id; END IF;
  v_doc := regexp_replace(COALESCE(v_c_doc, v_os.cliente_cnpj, ''), '[^0-9]', '', 'g');
  v_tipo := CASE WHEN length(v_doc) = 14 THEN 'cnpj' WHEN length(v_doc) = 11 THEN 'cpf' ELSE 'indefinido' END;

  -- agrupa por CHAVE FISCAL; `valor` por item e `valor_total` do grupo são LÍQUIDOS do desconto por item.
  WITH itens_v AS (
    SELECT di.descricao, COALESCE(di.quantidade,1) AS q,
      ROUND(COALESCE(di.preco,0) * COALESCE(di.quantidade,1) - COALESCE(di.desconto_valor,0), 2) AS valor, di.ordem,
      s.id AS sid, COALESCE(NULLIF(s.descricao_detalhada,''), s.descricao_resumida) AS sdesc,
      s.codigo_lc116, s.codigo_servico_municipio, COALESCE(s.aliquota_iss,0) AS aliq, COALESCE(s.iss_retido,false) AS retido,
      s.tipo_tributacao, s.codigo_nbs, s.cnae,
      COALESCE(s.aliquota_pis,0) AS pis, COALESCE(s.retem_pis,false) AS rpis,
      COALESCE(s.aliquota_cofins,0) AS cof, COALESCE(s.retem_cofins,false) AS rcof,
      COALESCE(s.aliquota_ir,0) AS ir, COALESCE(s.retem_ir,false) AS rir,
      COALESCE(s.aliquota_csll,0) AS csll, COALESCE(s.retem_csll,false) AS rcsll,
      COALESCE(s.aliquota_inss,0) AS inss, COALESCE(s.retem_inss,false) AS rinss
    FROM erp_os_diagnostico_item di JOIN erp_servicos s ON s.id = di.servico_fiscal_id
    WHERE di.os_id = p_os_id AND di.company_id = v_os.company_id AND di.tipo = 'servico' AND di.aprovado IS TRUE
      AND di.servico_fiscal_id IS NOT NULL
  )
  SELECT jsonb_agg(g.grp ORDER BY g.ord) INTO v_grupos FROM (
    SELECT jsonb_build_object(
      'servico_fiscal_id', (array_agg(sid ORDER BY valor DESC, ordem))[1],
      'descricao', (array_agg(sdesc ORDER BY valor DESC, ordem))[1],
      'codigo_lc116', codigo_lc116, 'codigo_servico_municipio', codigo_servico_municipio,
      'aliquota_iss', aliq, 'iss_retido', retido, 'tipo_tributacao', tipo_tributacao, 'codigo_nbs', codigo_nbs, 'cnae', cnae,
      'valor_total', SUM(valor), 'qtd_itens', COUNT(*),
      'itens', jsonb_agg(jsonb_build_object('descricao', descricao, 'quantidade', q, 'valor', valor) ORDER BY ordem),
      'cadastros', jsonb_agg(DISTINCT jsonb_build_object('servico_fiscal_id', sid, 'descricao', sdesc))
    ) AS grp, MIN(sdesc) AS ord
    FROM itens_v
    GROUP BY codigo_lc116, codigo_servico_municipio, aliq, retido, tipo_tributacao, codigo_nbs, cnae,
             pis, rpis, cof, rcof, ir, rir, csll, rcsll, inss, rinss
  ) g;

  SELECT jsonb_build_object(
    'qtd', COUNT(*),
    'valor_total', COALESCE(SUM(ROUND(COALESCE(preco,0) * COALESCE(quantidade,1) - COALESCE(desconto_valor,0), 2)), 0),
    'itens', COALESCE(jsonb_agg(jsonb_build_object('descricao', descricao, 'quantidade', COALESCE(quantidade,1),
               'valor', ROUND(COALESCE(preco,0) * COALESCE(quantidade,1) - COALESCE(desconto_valor,0), 2)) ORDER BY ordem), '[]'::jsonb))
    INTO v_sem_vinculo
  FROM erp_os_diagnostico_item
  WHERE os_id = p_os_id AND company_id = v_os.company_id AND tipo = 'servico' AND aprovado IS TRUE
    AND servico_fiscal_id IS NULL;

  RETURN jsonb_build_object('ok', true, 'os_numero', v_os.numero,
    'valor_servicos', v_val_serv, 'valor_pecas', v_val_pecas, 'qtd_servicos', v_qtd_serv,
    'descricao_sugerida', 'Serviços — OS ' || COALESCE(v_os.numero, '') ||
      CASE WHEN COALESCE(v_os.defeito_relatado, '') <> '' THEN ': ' || left(v_os.defeito_relatado, 120) ELSE '' END,
    'tomador', jsonb_build_object('documento', v_doc, 'tipo', v_tipo, 'nome', COALESCE(v_c_razao, v_os.cliente_nome), 'email', v_c_email),
    'servico_fiscal_id_default', v_default, 'servicos_fiscais', v_servicos,
    'tem_vinculo', (v_grupos IS NOT NULL),
    'qtd_grupos', COALESCE(jsonb_array_length(v_grupos), 0),
    'grupos_fiscais', COALESCE(v_grupos, '[]'::jsonb),
    'itens_sem_vinculo', v_sem_vinculo);
END $function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8) fn_os_imprimir_dados: por item → valor cheio, desconto e líquido; no resumo → desconto dos itens + da OS.
-- ─────────────────────────────────────────────────────────────────────────────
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
        -- desconto por item (pedido Jordana): valor cheio (subtotal) · desconto · líquido
        'desconto',   CASE WHEN i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL THEN NULL
                           ELSE ROUND(COALESCE(i.desconto_valor,0), 2) END,
        'valor_liquido', CASE WHEN i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL THEN NULL
                           ELSE ROUND(COALESCE(i.preco,0) * COALESCE(i.quantidade,1) - COALESCE(i.desconto_valor,0), 2) END,
        'aprovado', i.aprovado,
        'status_item', CASE WHEN i.aprovado IS TRUE THEN 'aprovado'
                            WHEN i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL THEN 'recusado' ELSE 'pendente' END,
        'severidade', i.severidade) ORDER BY i.ordem, i.created_at)
      FROM erp_os_diagnostico_item i WHERE i.os_id = p_os_id AND i.company_id = v_os.company_id), '[]'::jsonb),
    'resumo', (
      SELECT jsonb_build_object(
        'total_aprovado', COALESCE(SUM(ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1) - COALESCE(i.desconto_valor,0),2)) FILTER (WHERE i.aprovado IS TRUE), 0),
        'total_bruto_aprovado', COALESCE(SUM(ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1),2)) FILTER (WHERE i.aprovado IS TRUE), 0),
        'desconto_itens', COALESCE(SUM(ROUND(COALESCE(i.desconto_valor,0),2)) FILTER (WHERE i.aprovado IS TRUE), 0),
        'desconto_os', ROUND(COALESCE(v_os.desconto_valor,0),2),
        'total_liquido', ROUND(COALESCE(v_os.total,0),2),
        'total_orcamento', COALESCE(SUM(ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1) - COALESCE(i.desconto_valor,0),2)) FILTER (WHERE NOT (i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL)), 0),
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 9) fn_oficina_comparativo_os: a VENDA (receita) passa a ser LÍQUIDA de descontos (item + OS), sem dupla-contagem.
--    vp/vs (base de tributos) ficam BRUTOS, como hoje; só a venda e o que dela deriva (dif/sobra) usam o líquido.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_oficina_comparativo_os(p_company_id uuid, p_os_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_os record; v_par record; v_ch jsonb; v_custo_hora numeric;
  v_modo text; v_horas numeric; v_imp_prod numeric; v_imp_serv numeric;
  v_linhas jsonb; v_vp numeric; v_vs numeric; v_cp numeric; v_incompleto boolean := false;
  v_desc numeric; v_cav numeric; v_cmo numeric; v_desc_itens numeric := 0;
  v_venda numeric; v_compra numeric; v_dif numeric; v_trib numeric;
  v_taxa numeric; v_taxa_org text; v_ncard int; v_todos_real boolean; v_sobra numeric; v_margem numeric; v_fat numeric;
  v_avisos text[] := '{}';
BEGIN
  IF NOT public.fn_oficina_pode_ver_custo(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao_custo');
  END IF;
  SELECT * INTO v_os FROM erp_os WHERE id=p_os_id AND company_id=p_company_id AND NOT COALESCE(excluida,false);
  IF v_os.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'os_nao_encontrada'); END IF;
  SELECT * INTO v_par FROM erp_oficina_parametros WHERE company_id=p_company_id;
  v_imp_prod := v_par.imposto_produtos_pct; v_imp_serv := v_par.imposto_servicos_pct;

  SELECT modo, horas INTO v_modo, v_horas FROM erp_os_comparativo_mo
   WHERE company_id=p_company_id AND os_id=p_os_id AND item_id IS NULL;
  v_modo := COALESCE(v_modo, 'patio');

  v_ch := public.fn_oficina_custo_hora(p_company_id, 12);
  v_custo_hora := COALESCE(v_par.custo_hora_manual, NULLIF(v_ch->>'custo_hora','')::numeric);

  WITH it AS (
    SELECT i.id, i.tipo, i.descricao, i.quantidade, i.produto_id, i.estoque_saida_mov_id, i.custo_unitario, i.preco,
      round(COALESCE(i.preco,0) * COALESCE(i.quantidade,0), 2) AS venda_linha,
      round(COALESCE(i.desconto_valor,0), 2) AS desconto_item,
      CASE WHEN i.tipo='peca' THEN round(COALESCE(
          (SELECT em.custo_unitario FROM erp_estoque_movimentacoes em WHERE em.id=i.estoque_saida_mov_id) * i.quantidade,
          i.custo_unitario * i.quantidade,
          (SELECT p.preco_custo_medio FROM erp_produtos p WHERE p.id=i.produto_id) * i.quantidade
        ), 2) ELSE 0 END AS compra_linha,
      CASE WHEN i.tipo<>'peca' THEN 'servico'
           WHEN (SELECT em.custo_unitario FROM erp_estoque_movimentacoes em WHERE em.id=i.estoque_saida_mov_id) IS NOT NULL THEN 'estoque_real'
           WHEN i.custo_unitario IS NOT NULL THEN 'item'
           WHEN (SELECT p.preco_custo_medio FROM erp_produtos p WHERE p.id=i.produto_id) IS NOT NULL THEN 'medio'
           ELSE 'sem_custo' END AS origem_custo,
      (SELECT jsonb_build_object('fornecedor', nr.emitente_razao, 'nf', nr.numero, 'codigo', ni.codigo_produto)
         FROM erp_nfe_recebidas_itens ni JOIN erp_nfe_recebidas nr ON nr.id=ni.nfe_recebida_id
        WHERE ni.company_id=p_company_id AND ni.produto_id=i.produto_id
        ORDER BY nr.data_emissao DESC NULLS LAST LIMIT 1) AS nf
    FROM erp_os_diagnostico_item i
    WHERE i.os_id=p_os_id AND i.company_id=p_company_id AND i.aprovado IS TRUE
  )
  SELECT
    jsonb_agg(jsonb_build_object(
      'item_id', id, 'tipo', tipo, 'descricao', descricao, 'quantidade', quantidade,
      'fornecedor', COALESCE(nf->>'fornecedor', CASE WHEN tipo='servico' THEN 'serviço próprio' END),
      'codigo', nf->>'codigo', 'nf_entrada', nf->>'nf',
      'compra', compra_linha, 'venda', venda_linha,
      'desconto', desconto_item, 'venda_liquida', round(venda_linha - desconto_item, 2),
      'diferenca', round((venda_linha - desconto_item) - compra_linha, 2),
      'pct_planilha', CASE WHEN (compra_linha+(venda_linha-desconto_item))>0 THEN round(((venda_linha-desconto_item)-compra_linha)/((compra_linha+(venda_linha-desconto_item))/2.0)*100,1) END,
      'pct_previsto', CASE WHEN tipo='peca' THEN
          CASE WHEN v_par.usar_matriz_peca THEN
            (SELECT (e->>'markup')::numeric FROM jsonb_array_elements(v_par.matriz_margem_peca) e
              WHERE (e->>'ate') IS NULL OR compra_linha <= (e->>'ate')::numeric
              ORDER BY ((e->>'ate') IS NULL), NULLIF(e->>'ate','')::numeric NULLS LAST LIMIT 1)
          ELSE v_par.margem_alvo_peca_pct END END,
      'margem_venda_pct', CASE WHEN (venda_linha-desconto_item)>0 THEN round(((venda_linha-desconto_item)-compra_linha)/(venda_linha-desconto_item)*100,1) END,
      'markup_compra_pct', CASE WHEN compra_linha>0 THEN round(((venda_linha-desconto_item)-compra_linha)/compra_linha*100,1) END,
      'origem_custo', origem_custo
    ) ORDER BY tipo, descricao),
    COALESCE(sum(venda_linha) FILTER (WHERE tipo='peca'),0),
    COALESCE(sum(venda_linha) FILTER (WHERE tipo='servico'),0),
    COALESCE(sum(compra_linha),0),
    COALESCE(bool_or(origem_custo='sem_custo'),false),
    COALESCE(sum(desconto_item),0)
  INTO v_linhas, v_vp, v_vs, v_cp, v_incompleto, v_desc_itens FROM it;

  v_desc := COALESCE(v_os.desconto_valor,0);
  v_cav := COALESCE((SELECT sum(valor) FROM erp_os_custo_avulso WHERE os_id=p_os_id AND company_id=p_company_id),0);

  IF v_modo='em_branco' THEN v_cmo := 0; v_horas := 0;
  ELSIF v_modo='manual' THEN
    v_cmo := round(COALESCE(v_horas,0) * COALESCE(v_custo_hora,0),2);
    IF COALESCE(v_horas,0)>0 AND v_custo_hora IS NULL THEN v_avisos := array_append(v_avisos,'custo_hora_nao_configurado'); END IF;
  ELSE
    SELECT COALESCE(sum(COALESCE(NULLIF(tempo_real_h,0), tempo_cronometro_h, 0)),0) INTO v_horas
      FROM erp_os_apontamento WHERE os_id=p_os_id AND company_id=p_company_id;
    v_cmo := round(v_horas * COALESCE(v_custo_hora,0),2);
    IF v_horas>0 AND v_custo_hora IS NULL THEN v_avisos := array_append(v_avisos,'custo_hora_nao_configurado'); END IF;
  END IF;

  -- VENDA LÍQUIDA: bruto de peças + serviços − desconto por item − desconto da OS (sem dupla-contagem).
  v_venda := round(v_vp + v_vs - v_desc_itens - v_desc, 2);
  v_compra := round(v_cp + v_cav + v_cmo, 2);
  v_dif := round(v_venda - v_compra, 2);

  IF v_imp_prod IS NULL OR v_imp_serv IS NULL THEN v_avisos := array_append(v_avisos,'configure_aliquota_tributos'); v_incompleto := true; END IF;
  v_trib := round(v_vp * COALESCE(v_imp_prod,0)/100 + v_vs * COALESCE(v_imp_serv,0)/100, 2);

  WITH cr AS (
    SELECT rc.id, rc.valor, rc.bandeira, rc.cartao_parcelas,
      (SELECT COALESCE(sum(rp.valor_taxa),0) FROM erp_receber rp
        WHERE rp.company_id=p_company_id AND COALESCE(rp.eh_repasse_cartao,false)=true AND rp.origem_recebivel_id=rc.id) AS repasse
    FROM erp_receber rc
    WHERE rc.company_id=p_company_id AND rc.ref_externa_sistema IN ('os','oficina_os') AND rc.ref_externa_id=p_os_id::text
      AND COALESCE(rc.eh_repasse_cartao,false)=false AND rc.deleted_at IS NULL
      AND lower(COALESCE(rc.forma_pagamento,'')) LIKE '%cart%'
  ), est AS (
    SELECT (cr.repasse>0) AS eh_real,
      CASE WHEN cr.repasse>0 THEN cr.repasse
           ELSE round(cr.valor * COALESCE(
                  (SELECT ct.taxa_percentual FROM erp_cartao_taxa ct
                    WHERE ct.company_id=p_company_id AND COALESCE(ct.ativo,true)=true AND ct.deleted_at IS NULL
                      AND (ct.bandeira IS NULL OR cr.bandeira IS NULL OR lower(ct.bandeira)=lower(cr.bandeira))
                      AND (COALESCE(cr.cartao_parcelas,1) BETWEEN COALESCE(ct.parcelas_de,1) AND COALESCE(ct.parcelas_ate,99))
                    ORDER BY ct.parcelas_de DESC NULLS LAST LIMIT 1),
                  v_par.reserva_taxa_cartao_pct, 0)/100, 2) END AS taxa_val
    FROM cr
  )
  SELECT COALESCE(sum(taxa_val),0), count(*), COALESCE(bool_and(eh_real),false)
    INTO v_taxa, v_ncard, v_todos_real FROM est;
  v_taxa_org := CASE WHEN v_ncard=0 THEN 'sem_cartao' WHEN v_todos_real THEN 'real' ELSE 'estimada' END;
  IF v_taxa_org='estimada' AND v_par.reserva_taxa_cartao_pct IS NULL
     AND NOT EXISTS (SELECT 1 FROM erp_cartao_taxa ct WHERE ct.company_id=p_company_id AND COALESCE(ct.ativo,true) AND ct.deleted_at IS NULL)
  THEN v_avisos := array_append(v_avisos,'taxa_cartao_sem_parametro'); END IF;

  v_sobra := round(v_dif - v_trib - v_taxa, 2);
  v_margem := CASE WHEN v_venda>0 THEN round(v_sobra/v_venda*100,1) END;

  v_fat := COALESCE((SELECT sum(valor) FROM erp_receber WHERE company_id=p_company_id AND ref_externa_sistema IN ('os','oficina_os') AND ref_externa_id=p_os_id::text AND COALESCE(eh_repasse_cartao,false)=false AND deleted_at IS NULL),0);
  IF v_fat>0 AND abs(v_fat - v_venda) > 0.01 THEN v_avisos := array_append(v_avisos,'divergencia_faturado'); END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'cabecalho', jsonb_build_object('os_id',v_os.id,'numero',v_os.numero,'cliente',v_os.cliente_nome,
      'veiculo', NULLIF(btrim(concat_ws(' ', v_os.marca, v_os.modelo)),''), 'placa', v_os.placa,
      'data', COALESCE(v_os.entregue_em::date, v_os.data_execucao, v_os.data_conclusao, v_os.data_abertura),
      'status', v_os.status, 'total', v_os.total),
    'mao_obra', jsonb_build_object('modo', v_modo, 'horas', v_horas, 'custo_hora', v_custo_hora, 'custo', v_cmo, 'custo_hora_alerta', v_ch->>'alerta'),
    'linhas', COALESCE(v_linhas, '[]'::jsonb),
    'rodape', jsonb_build_object('venda_pecas',v_vp,'venda_servicos',v_vs,'desconto_itens',v_desc_itens,'desconto',v_desc,'venda',v_venda,
      'compra_pecas',v_cp,'compra_avulsos',v_cav,'compra_mao_obra',v_cmo,'compra',v_compra,'diferenca',v_dif,
      'imposto_produtos_pct',v_imp_prod,'imposto_servicos_pct',v_imp_serv,'tributos',v_trib,
      'taxa_cartao',v_taxa,'taxa_origem',v_taxa_org,'sobra_liquida',v_sobra,'margem_liquida_pct',v_margem),
    'avisos', to_jsonb(v_avisos), 'incompleto', COALESCE(v_incompleto,false)
  );
END $function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10) fn_oficina_comparativo_geral: idem — venda líquida de descontos (item + OS), tributos sobre o bruto.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_oficina_comparativo_geral(p_company_id uuid, p_data_ini date DEFAULT NULL::date, p_data_fim date DEFAULT NULL::date, p_cliente text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_forma text DEFAULT NULL::text, p_mecanico uuid DEFAULT NULL::uuid, p_limite int DEFAULT 50, p_offset int DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_par record; v_custo_hora numeric; v_imp_prod numeric; v_imp_serv numeric; v_reserva numeric;
  v_lim int := LEAST(GREATEST(COALESCE(p_limite,50),1),200); v_off int := GREATEST(COALESCE(p_offset,0),0);
  v_cards jsonb; v_rows jsonb; v_total int;
BEGIN
  IF NOT public.fn_oficina_pode_ver_custo(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao_custo');
  END IF;
  SELECT * INTO v_par FROM erp_oficina_parametros WHERE company_id=p_company_id;
  v_imp_prod := COALESCE(v_par.imposto_produtos_pct,0); v_imp_serv := COALESCE(v_par.imposto_servicos_pct,0);
  v_reserva := COALESCE(v_par.reserva_taxa_cartao_pct,0);
  v_custo_hora := COALESCE(v_par.custo_hora_manual, NULLIF(public.fn_oficina_custo_hora(p_company_id,12)->>'custo_hora','')::numeric, 0);

  CREATE TEMP TABLE _g ON COMMIT DROP AS
  SELECT o.id, o.numero, o.cliente_nome, o.status, o.placa, o.modelo,
    COALESCE(o.entregue_em::date,o.data_execucao,o.data_conclusao,o.data_abertura) AS data_os,
    COALESCE(o.desconto_valor,0) AS desconto,
    (SELECT COALESCE(sum(i.preco*i.quantidade) FILTER (WHERE i.tipo='peca'),0) FROM erp_os_diagnostico_item i WHERE i.os_id=o.id AND i.company_id=p_company_id AND i.aprovado) AS vp,
    (SELECT COALESCE(sum(i.preco*i.quantidade) FILTER (WHERE i.tipo='servico'),0) FROM erp_os_diagnostico_item i WHERE i.os_id=o.id AND i.company_id=p_company_id AND i.aprovado) AS vs,
    (SELECT COALESCE(sum(COALESCE(i.desconto_valor,0)),0) FROM erp_os_diagnostico_item i WHERE i.os_id=o.id AND i.company_id=p_company_id AND i.aprovado) AS di,
    (SELECT COALESCE(sum(COALESCE((SELECT em.custo_unitario FROM erp_estoque_movimentacoes em WHERE em.id=i.estoque_saida_mov_id)*i.quantidade, i.custo_unitario*i.quantidade, (SELECT p.preco_custo_medio FROM erp_produtos p WHERE p.id=i.produto_id)*i.quantidade, 0)),0)
       FROM erp_os_diagnostico_item i WHERE i.os_id=o.id AND i.company_id=p_company_id AND i.aprovado AND i.tipo='peca') AS cp,
    (SELECT COALESCE(bool_or((SELECT em.custo_unitario FROM erp_estoque_movimentacoes em WHERE em.id=i.estoque_saida_mov_id) IS NULL AND i.custo_unitario IS NULL AND (SELECT p.preco_custo_medio FROM erp_produtos p WHERE p.id=i.produto_id) IS NULL),false)
       FROM erp_os_diagnostico_item i WHERE i.os_id=o.id AND i.company_id=p_company_id AND i.aprovado AND i.tipo='peca') AS sem_custo,
    (SELECT COALESCE(sum(valor),0) FROM erp_os_custo_avulso WHERE os_id=o.id AND company_id=p_company_id) AS cav,
    (SELECT modo FROM erp_os_comparativo_mo WHERE company_id=p_company_id AND os_id=o.id AND item_id IS NULL) AS modo,
    (SELECT horas FROM erp_os_comparativo_mo WHERE company_id=p_company_id AND os_id=o.id AND item_id IS NULL) AS horas_man,
    (SELECT COALESCE(sum(COALESCE(NULLIF(a.tempo_real_h,0),a.tempo_cronometro_h,0)),0) FROM erp_os_apontamento a WHERE a.os_id=o.id AND a.company_id=p_company_id) AS horas_patio,
    (SELECT COALESCE(sum(rc.valor),0) FROM erp_receber rc WHERE rc.company_id=p_company_id AND rc.ref_externa_sistema IN ('os','oficina_os') AND rc.ref_externa_id=o.id::text AND COALESCE(rc.eh_repasse_cartao,false)=false AND rc.deleted_at IS NULL AND lower(COALESCE(rc.forma_pagamento,'')) LIKE '%cart%') AS card_pago,
    (SELECT COALESCE(sum(rp.valor_taxa),0) FROM erp_receber rp JOIN erp_receber rc2 ON rc2.id=rp.origem_recebivel_id WHERE rp.company_id=p_company_id AND COALESCE(rp.eh_repasse_cartao,false)=true AND rc2.ref_externa_sistema IN ('os','oficina_os') AND rc2.ref_externa_id=o.id::text) AS taxa_real
  FROM erp_os o
  WHERE o.company_id=p_company_id AND NOT COALESCE(o.excluida,false)
    AND (p_status IS NULL OR o.status=p_status)
    AND (p_cliente IS NULL OR o.cliente_nome ILIKE '%'||p_cliente||'%')
    AND (p_data_ini IS NULL OR COALESCE(o.entregue_em::date,o.data_execucao,o.data_conclusao,o.data_abertura) >= p_data_ini)
    AND (p_data_fim IS NULL OR COALESCE(o.entregue_em::date,o.data_execucao,o.data_conclusao,o.data_abertura) <= p_data_fim)
    AND (p_mecanico IS NULL OR EXISTS (SELECT 1 FROM erp_os_mecanico m WHERE m.os_id=o.id AND m.company_id=p_company_id AND m.mecanico_id=p_mecanico))
    AND (p_forma IS NULL OR EXISTS (SELECT 1 FROM erp_receber rc WHERE rc.company_id=p_company_id AND rc.ref_externa_sistema IN ('os','oficina_os') AND rc.ref_externa_id=o.id::text AND COALESCE(rc.eh_repasse_cartao,false)=false AND rc.deleted_at IS NULL AND lower(COALESCE(rc.forma_pagamento,'')) LIKE '%'||lower(p_forma)||'%'));

  SELECT count(*) INTO v_total FROM _g;

  SELECT jsonb_build_object(
    'venda', round(COALESCE(sum(vp+vs-di-desconto),0),2),
    'compra', round(COALESCE(sum(cp+cav+(CASE modo WHEN 'em_branco' THEN 0 WHEN 'manual' THEN COALESCE(horas_man,0)*v_custo_hora ELSE horas_patio*v_custo_hora END)),0),2),
    'tributos', round(COALESCE(sum(vp*v_imp_prod/100+vs*v_imp_serv/100),0),2),
    'taxa_cartao', round(COALESCE(sum(CASE WHEN taxa_real>0 THEN taxa_real WHEN card_pago>0 THEN card_pago*v_reserva/100 ELSE 0 END),0),2),
    'qtd_os', count(*), 'qtd_incompletas', count(*) FILTER (WHERE sem_custo)
  ) INTO v_cards FROM _g;
  v_cards := v_cards
    || jsonb_build_object('diferenca', round((v_cards->>'venda')::numeric-(v_cards->>'compra')::numeric,2))
    || jsonb_build_object('sobra_liquida', round((v_cards->>'venda')::numeric-(v_cards->>'compra')::numeric-(v_cards->>'tributos')::numeric-(v_cards->>'taxa_cartao')::numeric,2));
  v_cards := v_cards || jsonb_build_object('margem_liquida_pct',
    CASE WHEN (v_cards->>'venda')::numeric>0 THEN round((v_cards->>'sobra_liquida')::numeric/(v_cards->>'venda')::numeric*100,1) END);

  SELECT jsonb_agg(to_jsonb(x)) INTO v_rows FROM (
    SELECT id AS os_id, numero, cliente_nome AS cliente, status, placa, modelo, data_os AS data,
      round(vp+vs-di-desconto,2) AS venda,
      round(cp+cav+(CASE modo WHEN 'em_branco' THEN 0 WHEN 'manual' THEN COALESCE(horas_man,0)*v_custo_hora ELSE horas_patio*v_custo_hora END),2) AS compra,
      round((vp+vs-di-desconto)-(cp+cav+(CASE modo WHEN 'em_branco' THEN 0 WHEN 'manual' THEN COALESCE(horas_man,0)*v_custo_hora ELSE horas_patio*v_custo_hora END)),2) AS diferenca,
      round(vp*v_imp_prod/100+vs*v_imp_serv/100,2) AS tributos,
      round(CASE WHEN taxa_real>0 THEN taxa_real WHEN card_pago>0 THEN card_pago*v_reserva/100 ELSE 0 END,2) AS taxa_cartao,
      CASE WHEN taxa_real>0 THEN 'real' WHEN card_pago>0 THEN 'estimada' ELSE 'sem_cartao' END AS taxa_origem,
      round((vp+vs-di-desconto)-(cp+cav+(CASE modo WHEN 'em_branco' THEN 0 WHEN 'manual' THEN COALESCE(horas_man,0)*v_custo_hora ELSE horas_patio*v_custo_hora END))
            -(vp*v_imp_prod/100+vs*v_imp_serv/100)-(CASE WHEN taxa_real>0 THEN taxa_real WHEN card_pago>0 THEN card_pago*v_reserva/100 ELSE 0 END),2) AS sobra_liquida,
      COALESCE(sem_custo,false) AS incompleto
    FROM _g ORDER BY data_os DESC NULLS LAST, numero DESC LIMIT v_lim OFFSET v_off
  ) x;

  RETURN jsonb_build_object('ok',true,'cards',v_cards,'rows',COALESCE(v_rows,'[]'::jsonb),
    'total',v_total,'limite',v_lim,'offset',v_off,'custo_hora',v_custo_hora,
    'tributos_configurados',(v_par.imposto_produtos_pct IS NOT NULL AND v_par.imposto_servicos_pct IS NOT NULL));
END $function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 11) fn_oficina_diagnostico_obter: expõe desconto_valor/valor_liquido por item (nulo p/ o mecânico, como o preço);
--     o resumo (total_aprovado/total_geral) passa a ser LÍQUIDO do desconto por item.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_oficina_diagnostico_obter(p_company_id uuid, p_os_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH f AS (SELECT (public.fn_oficina_papel(p_company_id) = 'OFICINA_MECANICO') AS mec),
  itens AS (
    SELECT i.*,
      ROUND(COALESCE(i.preco,0) * COALESCE(i.quantidade,1), 2) AS subtotal,
      ROUND(COALESCE(i.preco,0) * COALESCE(i.quantidade,1) - COALESCE(i.desconto_valor,0), 2) AS valor_liquido,
      CASE WHEN i.aprovado IS TRUE THEN 'aprovado'
           WHEN i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL THEN 'recusado'
           ELSE 'pendente' END AS status_item
    FROM erp_os_diagnostico_item i
    WHERE i.os_id = p_os_id AND i.company_id = p_company_id
  )
  SELECT jsonb_build_object(
    'os', (SELECT jsonb_build_object(
             'id', o.id, 'numero', o.numero, 'status', o.status,
             'cliente_nome', o.cliente_nome, 'placa', o.placa, 'marca', o.marca,
             'modelo', o.modelo, 'ano', o.ano, 'km', o.km,
             'defeito_relatado', o.defeito_relatado, 'diagnostico', o.diagnostico)
           FROM erp_os o
           WHERE o.id = p_os_id AND o.company_id = p_company_id
             AND (p_company_id IN (SELECT get_user_company_ids()) OR is_admin())),
    'itens', coalesce((SELECT jsonb_agg(jsonb_build_object(
             'id', i.id, 'tipo', i.tipo, 'servico_id', i.servico_id, 'produto_id', i.produto_id,
             'servico_fiscal_id', i.servico_fiscal_id,
             'descricao', i.descricao, 'quantidade', i.quantidade,
             'preco',    CASE WHEN (SELECT mec FROM f) THEN NULL ELSE i.preco END,
             'subtotal', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE i.subtotal END,
             -- desconto por item (pedido Jordana): valor e líquido por linha — nulos p/ o mecânico, como o preço
             'desconto_valor', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE ROUND(COALESCE(i.desconto_valor,0),2) END,
             'desconto_percentual', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE i.desconto_percentual END,
             'desconto_motivo', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE i.desconto_motivo END,
             'valor_liquido', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE i.valor_liquido END,
             -- #ajuste2 · custo unitário (interno) — nulo p/ o mecânico, como o preço
             'custo_unitario', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE i.custo_unitario END,
             'aprovado', i.aprovado, 'aprovado_em', i.aprovado_em, 'status_item', i.status_item,
             'tempo_estimado_h', i.tempo_estimado_h, 'severidade', i.severidade,
             'observacao', i.observacao) ORDER BY i.ordem, i.created_at)
           FROM itens i), '[]'::jsonb),
    'resumo', (SELECT jsonb_build_object(
             'total_aprovado', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE COALESCE(SUM(valor_liquido) FILTER (WHERE status_item='aprovado'), 0) END,
             'total_geral',    CASE WHEN (SELECT mec FROM f) THEN NULL ELSE COALESCE(SUM(valor_liquido), 0) END,
             'total_bruto_aprovado', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE COALESCE(SUM(subtotal) FILTER (WHERE status_item='aprovado'), 0) END,
             'desconto_itens_aprovado', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE COALESCE(SUM(subtotal - valor_liquido) FILTER (WHERE status_item='aprovado'), 0) END,
             'qtd_aprovados',  COUNT(*) FILTER (WHERE status_item='aprovado'),
             'qtd_pendentes',  COUNT(*) FILTER (WHERE status_item='pendente'),
             'qtd_recusados',  COUNT(*) FILTER (WHERE status_item='recusado'))
           FROM itens)
  );
$function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 12) Ajuda RD-95 dos campos novos da tela da OS (abre o "?" sem sair da tela).
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
VALUES
  ('os.item_desconto', '/dashboard/os', 'Itens da OS', 'Desconto do item',
   'O valor do desconto só desta linha (peça ou serviço). Informe em reais (R$) ou em porcentagem — os dois campos andam juntos.',
   'Abate o desconto desta linha: o item passa a valer o preço cheio menos o desconto e o total da OS cai na mesma hora.',
   'Peça de R$ 100,00 com desconto de R$ 10,00 → o item sai por R$ 90,00 e a OS cai R$ 10,00.',
   'Desconto maior que o valor do item não é aceito. Acima do teto da empresa, precisa de aprovação de quem tem alçada. Se a OS já foi faturada, estorne o faturamento antes de mexer no desconto.'),
  ('os.item_desconto_motivo', '/dashboard/os', 'Itens da OS', 'Motivo do desconto',
   'Um texto curto e opcional explicando por que o desconto foi dado nesta linha.',
   'Fica guardado junto com quem concedeu e quando, para o histórico da OS.',
   'Ex.: "cliente fidelidade" ou "peça de mostruário".',
   'Não precisa preencher para aplicar o desconto; serve só para o histórico.')
ON CONFLICT (chave) DO UPDATE
  SET rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
      o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
      exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum;

-- ─────────────────────────────────────────────────────────────────────────────
-- Guardas das funções recriadas nesta migration (RD · check_fn_guards):
-- toda função SECURITY DEFINER recriada com CREATE OR REPLACE precisa do REVOKE anon próprio.
-- fn_os_item_aplicar_desconto já tem o seu bloco acima.
-- ─────────────────────────────────────────────────────────────────────────────
-- ci-sem-guarda: fn_os_recalcular_total_interno — recompute interno por id de OS, chamado só pelo trigger
--   trg_os_item_recalcular_total e por funções irmãs já guardadas (fn_os_aplicar_desconto / fn_os_item_aplicar_desconto);
--   grava só totais derivados das próprias linhas da OS, sem dado vindo do cliente.
REVOKE ALL ON FUNCTION public.fn_os_recalcular_total_interno(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_recalcular_total_interno(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_os_item_recalcular_total() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_item_recalcular_total() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_os_aplicar_desconto(uuid,numeric,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_aplicar_desconto(uuid,numeric,uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_os_nfe_preparar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_nfe_preparar(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_os_nfse_preparar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_nfse_preparar(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_os_imprimir_dados(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_imprimir_dados(uuid, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_os(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_comparativo_os(uuid,uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_oficina_comparativo_geral(uuid,date,date,text,text,text,uuid,int,int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_comparativo_geral(uuid,date,date,text,text,text,uuid,int,int) TO authenticated, service_role;

COMMIT;
