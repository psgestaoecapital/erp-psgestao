-- Oficina: escolher o tipo de busca "Contendo" ou "Exato" na busca de peças da OS e na Consulta de estoque
-- (pedido Jordana). Só leitura; não toca fiscal/financeiro/estoque nem a regra de custo (fn_oficina_pode_ver_custo).
-- Perf provada na empresa de 12.125 itens: 64 ms (usa idx_produtos_company) — sem índice novo. Aditiva/idempotente, faixa 20.

-- ╔═══ regra de busca única p/ os dois pontos (OS e Consulta de estoque), nos dois modos ═══╗
-- "contendo" (padrão / qualquer modo desconhecido): termo em qualquer parte de nome/código/código de barras/descrição.
-- "exato": código = termo ignorando zeros à esquerda (1661 acha 01661, não 11661); código de barras = termo; ou o termo
-- como PALAVRA ISOLADA no nome/descrição (delimitada por não-alfanumérico). O termo é ESCAPADO antes do regex.
CREATE OR REPLACE FUNCTION public.fn_oficina_busca_casa(
  p_modo text, p_termo_norm text, p_codigo text, p_codigo_barras text, p_nome text, p_descricao text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN coalesce(p_termo_norm,'') = '' THEN true
    WHEN lower(coalesce(p_modo,'contendo')) = 'exato' THEN (
         ltrim(public.fn_texto_busca_norm(p_codigo), '0') = ltrim(p_termo_norm, '0')
      OR public.fn_texto_busca_norm(p_codigo_barras) = p_termo_norm
      OR public.fn_texto_busca_norm(coalesce(p_nome,''))
           ~ ('(^|[^[:alnum:]])' || regexp_replace(p_termo_norm, '([^[:alnum:]])', '\\\1', 'g') || '([^[:alnum:]]|$)')
      OR public.fn_texto_busca_norm(coalesce(p_descricao,''))
           ~ ('(^|[^[:alnum:]])' || regexp_replace(p_termo_norm, '([^[:alnum:]])', '\\\1', 'g') || '([^[:alnum:]]|$)')
    )
    ELSE (
         public.fn_texto_busca_norm(coalesce(p_nome,''))         LIKE '%' || p_termo_norm || '%'
      OR public.fn_texto_busca_norm(coalesce(p_codigo,''))        LIKE '%' || p_termo_norm || '%'
      OR public.fn_texto_busca_norm(coalesce(p_codigo_barras,'')) LIKE '%' || p_termo_norm || '%'
      OR public.fn_texto_busca_norm(coalesce(p_descricao,''))     LIKE '%' || p_termo_norm || '%'
    )
  END;
$function$;
REVOKE ALL ON FUNCTION public.fn_oficina_busca_casa(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_busca_casa(text, text, text, text, text, text) TO authenticated, service_role;

-- relevância: código igual ignorando zeros à esquerda primeiro (01661 no topo), depois início de código/barras, início de nome.
CREATE OR REPLACE FUNCTION public.fn_oficina_busca_ord(
  p_termo_norm text, p_codigo text, p_codigo_barras text, p_nome text)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN coalesce(p_termo_norm,'') = '' THEN 3
    WHEN ltrim(public.fn_texto_busca_norm(p_codigo), '0') = ltrim(p_termo_norm, '0') THEN 0
    WHEN public.fn_texto_busca_norm(p_codigo)        LIKE p_termo_norm || '%'
      OR public.fn_texto_busca_norm(p_codigo_barras) LIKE p_termo_norm || '%' THEN 1
    WHEN public.fn_texto_busca_norm(p_nome)          LIKE p_termo_norm || '%' THEN 2
    ELSE 3
  END;
$function$;
REVOKE ALL ON FUNCTION public.fn_oficina_busca_ord(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_busca_ord(text, text, text, text) TO authenticated, service_role;

-- ╔═══ busca de peças da OS (v2) — substitui a assinatura antiga pela nova com p_modo (sem sobrecarga ambígua) ═══╗
DROP FUNCTION IF EXISTS public.fn_oficina_pecas_buscar_v2(uuid, text);
CREATE OR REPLACE FUNCTION public.fn_oficina_pecas_buscar_v2(
  p_company_id uuid, p_termo text DEFAULT NULL::text, p_modo text DEFAULT 'contendo'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH termo AS (SELECT public.fn_texto_busca_norm(btrim(coalesce(p_termo, ''))) AS norm)
  SELECT coalesce(jsonb_agg(q.x ORDER BY q.ord, q.nome_ord), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', v.id, 'codigo', v.codigo, 'nome', v.nome, 'marca', v.marca, 'unidade', v.unidade,
      'preco_venda', v.preco_venda, 'estoque_atual', v.estoque_atual, 'status_estoque', v.status_estoque,
      'preco_custo_medio', v.preco_custo_medio, 'preco_custo', v.preco_custo) AS x,
      public.fn_oficina_busca_ord(t.norm, v.codigo, v.codigo_barras, v.nome) AS ord,
      v.nome AS nome_ord
    FROM v_erp_produtos_estoque v CROSS JOIN termo t
    WHERE v.company_id = p_company_id
      AND coalesce(v.ativo, true) = true
      AND coalesce(v.tipo, '') <> 'servico'
      AND (p_company_id IN (SELECT get_user_company_ids()) OR is_admin())
      AND public.fn_oficina_busca_casa(p_modo, t.norm, v.codigo, v.codigo_barras, v.nome, v.descricao)
    ORDER BY ord, v.nome
    LIMIT 20
  ) q;
$function$;
REVOKE ALL ON FUNCTION public.fn_oficina_pecas_buscar_v2(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_pecas_buscar_v2(uuid, text, text) TO authenticated, service_role;

-- ╔═══ Consulta de estoque — mesma regra, com p_modo (SECURITY DEFINER, guarda de empresa, custo protegido) ═══╗
DROP FUNCTION IF EXISTS public.fn_oficina_estoque_consultar(uuid, text, text, text, integer, integer);
CREATE OR REPLACE FUNCTION public.fn_oficina_estoque_consultar(
  p_company_id uuid, p_termo text DEFAULT NULL::text, p_situacao text DEFAULT NULL::text,
  p_categoria text DEFAULT NULL::text, p_limite integer DEFAULT 50, p_deslocamento integer DEFAULT 0,
  p_modo text DEFAULT 'contendo'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_custo boolean; v_norm text; v_sit text; v_cat text;
  v_lim int := LEAST(GREATEST(COALESCE(p_limite, 50), 1), 200);
  v_off int := GREATEST(COALESCE(p_deslocamento, 0), 0);
  v_total int; v_itens jsonb; v_cats jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_custo := public.fn_oficina_pode_ver_custo(p_company_id);
  v_norm  := public.fn_texto_busca_norm(btrim(coalesce(p_termo, '')));
  v_sit   := NULLIF(btrim(coalesce(p_situacao, '')), '');
  v_cat   := NULLIF(btrim(coalesce(p_categoria, '')), '');

  SELECT count(*) INTO v_total
  FROM v_erp_produtos_estoque v
   WHERE v.company_id = p_company_id
     AND coalesce(v.ativo, true) = true AND coalesce(v.tipo, '') <> 'servico'
     AND public.fn_oficina_busca_casa(p_modo, v_norm, v.codigo, v.codigo_barras, v.nome, v.descricao)
     AND (v_cat IS NULL OR v.categoria = v_cat)
     AND (v_sit IS NULL OR v_sit = 'todos'
          OR (v_sit = 'zerado'        AND coalesce(v.estoque_atual,0) <= 0)
          OR (v_sit = 'com_saldo'     AND coalesce(v.estoque_atual,0) > 0)
          OR (v_sit = 'abaixo_minimo' AND v.estoque_minimo IS NOT NULL AND coalesce(v.estoque_atual,0) < v.estoque_minimo));

  SELECT coalesce(jsonb_agg(x ORDER BY ord, nome_ord), '[]'::jsonb) INTO v_itens FROM (
    SELECT jsonb_build_object(
      'codigo', e.codigo, 'nome', e.nome, 'marca', e.marca, 'unidade', e.unidade,
      'categoria', e.categoria, 'localizacao', e.localizacao,
      'estoque_atual', e.estoque_atual, 'estoque_minimo', e.estoque_minimo, 'status_estoque', e.status_estoque,
      'preco_venda', e.preco_venda,
      'preco_custo', CASE WHEN v_custo THEN e.preco_custo ELSE NULL END,
      'preco_custo_medio', CASE WHEN v_custo THEN e.preco_custo_medio ELSE NULL END,
      'margem_pct', CASE
        WHEN v_custo AND e.preco_venda IS NOT NULL AND e.preco_venda > 0
             AND coalesce(e.preco_custo_medio, e.preco_custo) IS NOT NULL
        THEN round((e.preco_venda - coalesce(e.preco_custo_medio, e.preco_custo)) / e.preco_venda * 100, 1)
        ELSE NULL END
    ) AS x,
    public.fn_oficina_busca_ord(v_norm, e.codigo, e.codigo_barras, e.nome) AS ord,
    e.nome AS nome_ord
    FROM v_erp_produtos_estoque e
     WHERE e.company_id = p_company_id
       AND coalesce(e.ativo, true) = true AND coalesce(e.tipo, '') <> 'servico'
       AND public.fn_oficina_busca_casa(p_modo, v_norm, e.codigo, e.codigo_barras, e.nome, e.descricao)
       AND (v_cat IS NULL OR e.categoria = v_cat)
       AND (v_sit IS NULL OR v_sit = 'todos'
            OR (v_sit = 'zerado'        AND coalesce(e.estoque_atual,0) <= 0)
            OR (v_sit = 'com_saldo'     AND coalesce(e.estoque_atual,0) > 0)
            OR (v_sit = 'abaixo_minimo' AND e.estoque_minimo IS NOT NULL AND coalesce(e.estoque_atual,0) < e.estoque_minimo))
    ORDER BY ord, e.nome LIMIT v_lim OFFSET v_off
  ) q;

  SELECT coalesce(jsonb_agg(DISTINCT c ORDER BY c), '[]'::jsonb) INTO v_cats
  FROM v_erp_produtos_estoque v, LATERAL (SELECT NULLIF(btrim(v.categoria),'') AS c) z
   WHERE v.company_id = p_company_id AND coalesce(v.ativo,true)=true AND coalesce(v.tipo,'')<>'servico' AND z.c IS NOT NULL;

  RETURN jsonb_build_object(
    'ok', true, 'pode_ver_custo', v_custo,
    'total', v_total, 'limite', v_lim, 'deslocamento', v_off,
    'itens', v_itens, 'categorias', v_cats);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_estoque_consultar(uuid, text, text, text, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_estoque_consultar(uuid, text, text, text, integer, integer, text) TO authenticated, service_role;

-- ╔═══ AJUDA "?" RD-95 (o seletor de modo) ═══╗
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT 'oficina.busca.modo', 'Oficina · busca', 'Tipo de busca',
  'Escolha Contendo ou Exato.',
  'Contendo: acha tudo que tenha esse número em qualquer parte. Exato: acha só o número isolado, não dentro de outro número.',
  '1661 · Contendo acha 01661, 11661 e 1661 no meio de um nome; Exato acha só o 1661 isolado.',
  'Esperar que "Exato" ache um número colado a outro.', 5, '/dashboard/oficina/consulta-estoque', 'oficina', 'publicado'
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
