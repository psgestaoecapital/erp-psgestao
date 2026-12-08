-- Compras: a entrada de estoque passa a ser SÓ pela nota fiscal de compra (Documentos Recebidos), e a NF é
-- vinculada à compra (pedido Jordana). NÃO altera fn_nfe_recebida_dar_entrada_estoque nem fn_nfe_recebida_gerar_pagar.
-- Aditiva/idempotente, faixa 20.

-- ╔═══ (2) TRAVA: a entrada por COMPRA some. fn_compra_receber e receber_compra passam a recusar. ═══╗
-- Mantém assinatura e histórico (as 2 compras já recebidas pelo botão não são tocadas). Corpo só recusa:
-- nenhuma tela/API/chamada direta dá entrada por compra (evita estoque/financeiro em dobro com a NF).
CREATE OR REPLACE FUNCTION public.fn_compra_receber(p_compra_id uuid, p_local_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'A entrada de estoque é feita pela nota fiscal de compra (Documentos Recebidos).';
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_compra_receber(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_compra_receber(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.receber_compra(p_compra_id uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(total_itens integer, total_valor numeric)
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'A entrada de estoque é feita pela nota fiscal de compra (Documentos Recebidos).';
END;
$function$;

-- ╔═══ (3) VINCULAR a NF à compra ═══╗
-- candidatas: NF-e recebidas da MESMA empresa ainda sem compra, sugerindo as do mesmo fornecedor (CNPJ) e com valor
-- próximo (±2%). Mostra número, data, valor e situação do estoque. (read-only; guarda de empresa + REVOKE anon.)
CREATE OR REPLACE FUNCTION public.fn_compra_nfe_candidatas(p_compra_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_c record; v_cnpj text; v_total numeric; v_lista jsonb;
BEGIN
  SELECT * INTO v_c FROM erp_compras WHERE id = p_compra_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'compra_inexistente'); END IF;
  PERFORM public.fn__guarda_empresa(v_c.company_id);
  v_cnpj := regexp_replace(COALESCE(v_c.fornecedor_cnpj,''), '\D', '', 'g');
  v_total := COALESCE(v_c.total, 0);
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'sugerida')::boolean DESC, (x->>'data_emissao') DESC), '[]'::jsonb) INTO v_lista
  FROM (
    SELECT jsonb_build_object(
      'id', n.id, 'numero', n.numero, 'serie', n.serie, 'data_emissao', n.data_emissao,
      'emitente_razao', n.emitente_razao, 'emitente_cnpj', n.emitente_cnpj,
      'valor_total', n.valor_total, 'estoque_status', n.estoque_status, 'lancado_pagar', n.lancado_pagar,
      'sugerida', (v_cnpj <> '' AND regexp_replace(COALESCE(n.emitente_cnpj,''),'\D','','g') = v_cnpj)
                  AND (v_total = 0 OR abs(COALESCE(n.valor_total,0) - v_total) <= v_total * 0.02)
    ) AS x
    FROM erp_nfe_recebidas n
    WHERE n.company_id = v_c.company_id
      AND n.pedido_compra_id IS NULL
      AND COALESCE(n.status,'') <> 'cancelada'
    ORDER BY n.data_emissao DESC NULLS LAST
    LIMIT 100
  ) s;
  RETURN jsonb_build_object('ok', true, 'candidatas', v_lista);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_compra_nfe_candidatas(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_compra_nfe_candidatas(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_compra_vincular_nfe(p_compra_id uuid, p_nfe_recebida_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_c record; v_n record; v_aviso text;
BEGIN
  SELECT * INTO v_c FROM erp_compras WHERE id = p_compra_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'compra_inexistente'); END IF;
  PERFORM public.fn__guarda_empresa(v_c.company_id);
  IF v_c.status = 'cancelada' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'compra_cancelada', 'aviso', 'Compra cancelada não recebe NF.'); END IF;
  -- entrada pelo botão antigo → bloqueia (evita estoque/financeiro em dobro)
  IF COALESCE(v_c.estoque_baixado, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'compra_com_entrada_antiga',
      'aviso', 'Esta compra já teve entrada de estoque pelo processo antigo. Não dá para vincular NF (evita entrada em dobro).'); END IF;

  SELECT * INTO v_n FROM erp_nfe_recebidas WHERE id = p_nfe_recebida_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'nfe_inexistente'); END IF;
  IF v_n.company_id <> v_c.company_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nfe_de_outra_empresa'); END IF;
  -- já ligada a OUTRA compra?
  IF v_n.pedido_compra_id IS NOT NULL AND v_n.pedido_compra_id <> p_compra_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nfe_ja_vinculada',
      'aviso', 'Esta NF já está vinculada a outra compra.'); END IF;

  -- aviso (sem bloquear) quando o valor da NF difere do total da compra
  IF COALESCE(v_c.total,0) > 0 AND abs(COALESCE(v_n.valor_total,0) - v_c.total) > 0.01 THEN
    v_aviso := 'O valor da NF (' || to_char(COALESCE(v_n.valor_total,0),'FM999G999G990D00')
             || ') difere do total da compra (' || to_char(v_c.total,'FM999G999G990D00') || ').';
  END IF;

  -- grava o vínculo nos dois lados; a mudança de pedido_compra_id dispara o trigger que sincroniza a compra.
  UPDATE erp_nfe_recebidas SET pedido_compra_id = p_compra_id, updated_at = now() WHERE id = p_nfe_recebida_id;
  UPDATE erp_compras SET nf_numero = v_n.numero, nf_chave = v_n.chave_acesso,
    nf_data_emissao = v_n.data_emissao, nf_valor = v_n.valor_total, updated_at = now() WHERE id = p_compra_id;

  RETURN jsonb_build_object('ok', true, 'nfe_id', p_nfe_recebida_id, 'numero', v_n.numero,
    'chave', v_n.chave_acesso, 'valor_total', v_n.valor_total, 'estoque_status', v_n.estoque_status, 'aviso', v_aviso);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_compra_vincular_nfe(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_compra_vincular_nfe(uuid, uuid) TO authenticated, service_role;

-- desvincular SÓ enquanto a NF não teve entrada de estoque (pendente / não-aplicável)
CREATE OR REPLACE FUNCTION public.fn_compra_desvincular_nfe(p_compra_id uuid, p_nfe_recebida_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_c record; v_n record;
BEGIN
  SELECT * INTO v_c FROM erp_compras WHERE id = p_compra_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'compra_inexistente'); END IF;
  PERFORM public.fn__guarda_empresa(v_c.company_id);
  SELECT * INTO v_n FROM erp_nfe_recebidas WHERE id = p_nfe_recebida_id;
  IF NOT FOUND OR v_n.pedido_compra_id <> p_compra_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nfe_nao_vinculada'); END IF;
  IF COALESCE(v_n.estoque_status,'pendente') IN ('parcial','completo') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nfe_com_estoque',
      'aviso', 'A NF já deu entrada de estoque — não dá para desvincular.'); END IF;

  UPDATE erp_nfe_recebidas SET pedido_compra_id = NULL, updated_at = now() WHERE id = p_nfe_recebida_id;
  UPDATE erp_compras SET nf_numero = NULL, nf_chave = NULL, nf_data_emissao = NULL, nf_valor = NULL, updated_at = now()
   WHERE id = p_compra_id;
  RETURN jsonb_build_object('ok', true);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_compra_desvincular_nfe(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_compra_desvincular_nfe(uuid, uuid) TO authenticated, service_role;

-- ╔═══ (5)+(6) a compra ACOMPANHA a NF vinculada (estoque e financeiro), por gatilho aditivo e idempotente ═══╗
-- Reage à NF vinculada (pedido_compra_id preenchido): estoque completo → compra 'recebida_total' (+ estoque_baixado,
-- data_recebimento, quantidade_recebida dos itens); parcial → 'recebida_parcial'; lancado_pagar → titulos_gerados.
-- Nunca rebaixa (recebida_total não volta). Não altera as funções da NF-e. RETURNS trigger (fora da régra 4).
CREATE OR REPLACE FUNCTION public.fn_compra_segue_nfe()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_c record;
BEGIN
  IF NEW.pedido_compra_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO v_c FROM erp_compras WHERE id = NEW.pedido_compra_id;
  IF NOT FOUND OR v_c.status = 'cancelada' THEN RETURN NEW; END IF;

  IF NEW.estoque_status = 'completo' THEN
    UPDATE erp_compras SET
      status = CASE WHEN status IN ('aberta','aguardando_entrega','recebida_parcial') THEN 'recebida_total' ELSE status END,
      estoque_baixado = true,
      data_recebimento = COALESCE(data_recebimento, NEW.estoque_dado_em::date, CURRENT_DATE),
      updated_at = now()
    WHERE id = v_c.id
      AND (status IN ('aberta','aguardando_entrega','recebida_parcial') OR estoque_baixado IS DISTINCT FROM true OR data_recebimento IS NULL);
    UPDATE erp_compras_itens SET quantidade_recebida = quantidade, updated_at = now()
      WHERE compra_id = v_c.id AND quantidade_recebida IS DISTINCT FROM quantidade;
  ELSIF NEW.estoque_status = 'parcial' THEN
    UPDATE erp_compras SET status = 'recebida_parcial', data_recebimento = COALESCE(data_recebimento, NEW.estoque_dado_em::date, CURRENT_DATE), updated_at = now()
      WHERE id = v_c.id AND status IN ('aberta','aguardando_entrega');
  END IF;

  IF COALESCE(NEW.lancado_pagar, false) THEN
    UPDATE erp_compras SET titulos_gerados = true, updated_at = now()
      WHERE id = v_c.id AND titulos_gerados IS DISTINCT FROM true;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_compra_segue_nfe() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_compra_segue_nfe ON public.erp_nfe_recebidas;
CREATE TRIGGER trg_compra_segue_nfe
  AFTER INSERT OR UPDATE OF pedido_compra_id, estoque_status, lancado_pagar ON public.erp_nfe_recebidas
  FOR EACH ROW WHEN (NEW.pedido_compra_id IS NOT NULL)
  EXECUTE FUNCTION public.fn_compra_segue_nfe();

-- ╔═══ (6) contas a pagar sem duplicidade: compra com NF vinculada NÃO gera título pela compra ═══╗
CREATE OR REPLACE FUNCTION public.fn_compra_gerar_titulos(p_compra_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_compra record; v_n int; v_valor_parcela numeric; v_data_venc date;
  i int; v_valor_atual numeric; v_ids uuid[] := ARRAY[]::uuid[]; v_id uuid;
BEGIN
  SELECT * INTO v_compra FROM erp_compras WHERE id = p_compra_id;
  IF v_compra IS NULL THEN RAISE EXCEPTION 'Compra nao encontrada'; END IF;
  PERFORM public.fn__guarda_empresa(v_compra.company_id);
  -- NF vinculada → o financeiro nasce da nota (duplicatas/vencimentos reais), não da compra.
  IF EXISTS (SELECT 1 FROM erp_nfe_recebidas n WHERE n.pedido_compra_id = p_compra_id AND COALESCE(n.status,'') <> 'cancelada') THEN
    RAISE EXCEPTION 'Esta compra tem NF vinculada — as contas a pagar nascem da nota fiscal (Documentos Recebidos).';
  END IF;
  IF COALESCE(v_compra.titulos_gerados, false) THEN RAISE EXCEPTION 'Titulos ja gerados pra esta compra'; END IF;
  IF COALESCE(v_compra.total, 0) <= 0 THEN RAISE EXCEPTION 'Compra sem valor total'; END IF;

  v_n := COALESCE(NULLIF(v_compra.parcelas, 0), 1);
  v_data_venc := COALESCE(v_compra.primeiro_vencimento, CURRENT_DATE);
  v_valor_parcela := ROUND(v_compra.total / v_n, 2);

  FOR i IN 1..v_n LOOP
    v_valor_atual := CASE WHEN i = v_n THEN v_compra.total - (v_valor_parcela * (v_n - 1))
                          ELSE v_valor_parcela END;
    INSERT INTO erp_pagar (
      company_id, fornecedor_id, fornecedor_nome, descricao, categoria,
      valor, data_emissao, data_vencimento, status, forma_pagamento,
      numero_documento, numero_nf, parcela, created_at
    ) VALUES (
      v_compra.company_id, v_compra.fornecedor_id, v_compra.fornecedor_nome,
      'Compra ' || COALESCE(v_compra.numero,''), 'Compras de mercadorias',
      v_valor_atual, COALESCE(v_compra.data_pedido, CURRENT_DATE),
      (v_data_venc + ((i-1) * INTERVAL '1 month'))::date, 'aberto',
      v_compra.forma_pagamento, v_compra.numero, v_compra.nf_numero,
      CASE WHEN v_n > 1 THEN i || '/' || v_n ELSE NULL END, now()
    ) RETURNING id INTO v_id;
    v_ids := array_append(v_ids, v_id);
  END LOOP;

  UPDATE erp_compras SET titulos_gerados = true, updated_at = now() WHERE id = p_compra_id;

  RETURN jsonb_build_object('ok', true, 'compra_id', p_compra_id,
    'qtd_parcelas', v_n, 'valor_total', v_compra.total, 'ids', to_jsonb(v_ids));
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_compra_gerar_titulos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_compra_gerar_titulos(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gerar_titulos_compra(p_compra_id uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_compra        RECORD;
  v_parcelas      INT;
  v_valor_parcela DECIMAL;
  v_primeiro_venc DATE;
  v_valor_final   DECIMAL;
  v_total_gerado  INT := 0;
  i               INT;
BEGIN
  SELECT * INTO v_compra FROM erp_compras WHERE id = p_compra_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compra nao encontrada';
  END IF;
  PERFORM public.fn__guarda_empresa(v_compra.company_id);
  -- NF vinculada → o financeiro nasce da nota, não da compra (sem duplicidade).
  IF EXISTS (SELECT 1 FROM erp_nfe_recebidas n WHERE n.pedido_compra_id = p_compra_id AND COALESCE(n.status,'') <> 'cancelada') THEN
    RAISE EXCEPTION 'Esta compra tem NF vinculada — as contas a pagar nascem da nota fiscal (Documentos Recebidos).';
  END IF;
  IF v_compra.titulos_gerados THEN
    RAISE EXCEPTION 'Titulos ja foram gerados';
  END IF;

  v_parcelas      := GREATEST(COALESCE(v_compra.parcelas, 1), 1);
  v_valor_parcela := ROUND(v_compra.total / v_parcelas, 2);
  v_primeiro_venc := COALESCE(v_compra.primeiro_vencimento, CURRENT_DATE + 30);

  FOR i IN 0..(v_parcelas - 1) LOOP
    v_valor_final := CASE
      WHEN i = v_parcelas - 1
        THEN v_compra.total - (v_valor_parcela * (v_parcelas - 1))
      ELSE v_valor_parcela
    END;

    INSERT INTO erp_pagar (
      company_id, fornecedor_id, fornecedor_nome, descricao, categoria,
      valor, data_emissao, data_vencimento, status, parcela,
      numero_documento, observacoes, ref_externa_sistema, ref_externa_id
    ) VALUES (
      v_compra.company_id, v_compra.fornecedor_id, v_compra.fornecedor_nome,
      'Compra ' || v_compra.numero || ' - ' || v_compra.fornecedor_nome ||
        CASE WHEN v_parcelas > 1 THEN ' (' || (i + 1) || '/' || v_parcelas || ')' ELSE '' END,
      'Compras',
      v_valor_final,
      CURRENT_DATE,
      (v_primeiro_venc + (i * INTERVAL '1 month'))::date,
      'aberto',
      (i + 1)::text,
      v_compra.numero,
      'Gerado automaticamente do pedido de compra ' || v_compra.numero,
      'compra',
      'compra:' || v_compra.id::text || ':' || (i + 1)::text
    )
    ON CONFLICT (company_id, ref_externa_sistema, ref_externa_id) DO NOTHING;

    IF FOUND THEN
      v_total_gerado := v_total_gerado + 1;
    END IF;
  END LOOP;

  IF v_total_gerado > 0 THEN
    UPDATE erp_compras
       SET titulos_gerados = true,
           data_faturamento = CURRENT_DATE
     WHERE id = p_compra_id;
  END IF;

  RETURN v_total_gerado;
END;
$function$;
REVOKE ALL ON FUNCTION public.gerar_titulos_compra(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gerar_titulos_compra(uuid, uuid) TO authenticated, service_role;

-- ╔═══ AJUDA "?" RD-95 ═══╗
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Compras · Recebimento & NF', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/commerce/compras', 'commerce', 'publicado'
FROM (VALUES
 ('commerce.compras.vincular_nfe','Vincular NF de compra',
  'Escolha a NF-e recebida (Documentos Recebidos) que corresponde a esta compra.',
  'A entrada de estoque e o financeiro passam a vir da nota — a compra deixa de dar entrada sozinha.',
  'NF 12345 da Polipiso.', 'Vincular a NF errada — confira fornecedor, número e valor.', 10),
 ('commerce.compras.nfe_candidata','Nota candidata',
  'Lista as NF-e da empresa ainda sem compra; em destaque as do mesmo fornecedor e valor próximo.',
  'Achar rápido a nota certa.', 'Polipiso · NF 12345 · R$ 45,00 · estoque pendente.',
  'Pegar uma nota de outro fornecedor.', 11),
 ('commerce.compras.nfe_estoque','Situação do estoque da NF',
  'Mostra se a entrada da NF está Pendente, Parcial ou Completa.',
  'Saber se o estoque já entrou pela nota.', 'Completo = estoque já atualizado.',
  'Achar que a compra dá entrada — quem dá é a NF.', 12),
 ('commerce.compras.nfe_desvincular','Desvincular NF',
  'Desfaz o vínculo enquanto a NF ainda não deu entrada de estoque.',
  'Corrigir uma nota vinculada por engano.', 'Desvincular e escolher a certa.',
  'Tentar desvincular depois da entrada — aí não dá.', 13),
 ('commerce.compras.nfe_entrada_link','Dar entrada na NF',
  'Abre a tela Documentos Recebidos para dar entrada no estoque pela nota.',
  'A entrada de estoque é feita lá, não aqui.', 'Clique e confira item a item.',
  'Procurar o botão de receber na compra — ele não existe mais.', 14)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
