-- #centralizado · OS: ao incluir PEÇA na criação/edição, buscar no estoque e já trazer o preço de venda.
-- fn_oficina_pecas_buscar_v2: busca ADITIVA (não mexe na fn_oficina_pecas_buscar v1, usada pela substituição de peça
-- e pelo tablet/Gean) que acrescenta DOIS ganhos sobre a v1:
--   1) acento NÃO importa (fn_texto_busca_norm = lower(unaccent(...))) — "oleo" acha "ÓLEO";
--   2) busca também pela DESCRIÇÃO do produto, além de nome/código/código de barras;
-- e ordena por RELEVÂNCIA (código exato primeiro). Mesma forma de retorno da v1 (id, codigo, nome, marca, unidade,
-- preco_venda, estoque_atual, status_estoque, preco_custo_medio, preco_custo), LIMIT 20. LANGUAGE sql STABLE com a
-- MESMA guarda inline da v1 (não é SECURITY DEFINER): roda com a RLS do usuário. preco_venda vem como está no
-- cadastro — se for NULL/0, o front deixa o preço VAZIO e avisa (nunca assume 0).

CREATE OR REPLACE FUNCTION public.fn_oficina_pecas_buscar_v2(p_company_id uuid, p_termo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH termo AS (
    SELECT public.fn_texto_busca_norm(btrim(coalesce(p_termo, ''))) AS norm
  )
  SELECT coalesce(jsonb_agg(q.x ORDER BY q.ord, q.nome_ord), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', v.id, 'codigo', v.codigo, 'nome', v.nome, 'marca', v.marca, 'unidade', v.unidade,
      'preco_venda', v.preco_venda, 'estoque_atual', v.estoque_atual, 'status_estoque', v.status_estoque,
      -- #Onda4: custo real da peça, para a margem não nascer 100% falsa (igual à v1)
      'preco_custo_medio', v.preco_custo_medio, 'preco_custo', v.preco_custo) AS x,
      -- relevância: código exato > início de código/código de barras > início do nome > o resto
      CASE
        WHEN t.norm <> '' AND public.fn_texto_busca_norm(v.codigo) = t.norm THEN 0
        WHEN t.norm <> '' AND (public.fn_texto_busca_norm(v.codigo) LIKE t.norm || '%'
                               OR public.fn_texto_busca_norm(v.codigo_barras) LIKE t.norm || '%') THEN 1
        WHEN t.norm <> '' AND public.fn_texto_busca_norm(v.nome) LIKE t.norm || '%' THEN 2
        ELSE 3
      END AS ord,
      v.nome AS nome_ord
    FROM v_erp_produtos_estoque v CROSS JOIN termo t
    WHERE v.company_id = p_company_id
      AND coalesce(v.ativo, true) = true
      AND coalesce(v.tipo, '') <> 'servico'
      AND (p_company_id IN (SELECT get_user_company_ids()) OR is_admin())
      AND (t.norm = ''
           OR public.fn_texto_busca_norm(v.nome) LIKE '%' || t.norm || '%'
           OR public.fn_texto_busca_norm(v.codigo) LIKE '%' || t.norm || '%'
           OR public.fn_texto_busca_norm(v.codigo_barras) LIKE '%' || t.norm || '%'
           OR public.fn_texto_busca_norm(v.descricao) LIKE '%' || t.norm || '%')
    ORDER BY ord, v.nome
    LIMIT 20
  ) q;
$function$;

-- Fecha ao anon e garante o EXECUTE a quem usa (padrão do repo; v1 não é SECURITY DEFINER e esta também não).
REVOKE ALL ON FUNCTION public.fn_oficina_pecas_buscar_v2(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_pecas_buscar_v2(uuid, text) TO authenticated, service_role;

-- ============================ AJUDA "?" RD-95 (campo novo) ============================
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Ordem de Serviço', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/os', 'oficina', 'publicado'
FROM (VALUES
 ('oficina.os.peca_estoque','Peça do estoque',
  'Busque a peça no estoque por nome, código, código de barras ou um trecho da descrição — o acento não importa.',
  'Ao escolher, a peça entra ligada ao estoque e o PREÇO DE VENDA já vem preenchido (você ainda pode ajustar). Sem preço de venda cadastrado, o campo fica vazio e avisa — informe o valor; não assuma zero.',
  'Digitar "oleo" e escolher "FILTRO DE ÓLEO" — o preço de venda aparece sozinho.',
  'Deixar a peça só como texto livre quando ela existe no estoque — aí o preço não vem e o estoque não reconhece o item.', 72)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
