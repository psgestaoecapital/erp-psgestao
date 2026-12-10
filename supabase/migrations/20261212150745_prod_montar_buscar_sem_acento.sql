-- P1 Frioeste (CEO + gerente de produção, 10/12 11:05), tela /dashboard/produtividade/montar:
-- digitar "coxao duro" (sem acento) NÃO achava o produto "COXÃO DURO RESF CXG" — só buscava por código.
-- Causa: fn_prod_montar_buscar compara o NOME com ILIKE, que é insensível a maiúsculas mas NÃO a acentos.
--
-- Prova (RD-38):
--   'COXÃO DURO RESF CXG' ILIKE '%coxao duro%'                                            => false (bug)
--   public.unaccent('COXÃO DURO RESF CXG') ILIKE '%'||public.unaccent('coxao duro')||'%'  => true  (corrigido)
--   e com acento ('COXÃO DURO') continua achando                                          => true
--
-- Correção: envolver as DUAS comparações por NOME (cadastro prod_produto.nome e produção
-- ind_atak_fato.DESC_PRODUTO_EST) em public.unaccent() dos dois lados. Busca por CÓDIGO fica igual
-- (código não tem acento). Extensão unaccent já instalada no schema public; a função roda com
-- search_path 'public', então unaccent() resolve. CREATE OR REPLACE preserva grants/owner.
-- Migration aditiva (só reescreve o corpo da função; sem DDL de estrutura, sem RLS, sem dado de cliente).

CREATE OR REPLACE FUNCTION public.fn_prod_montar_buscar(p_company_id uuid, p_plant_id uuid, p_termo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_t text := NULLIF(btrim(COALESCE(p_termo, '')), ''); v_cad jsonb; v_ext jsonb; v_desde text := to_char(current_date - 180, 'YYYY-MM-DD');
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'montado' DESC, x->>'codigo'), '[]'::jsonb) INTO v_cad FROM (
    SELECT jsonb_build_object('id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'papel', p.papel,
      'montado', EXISTS (SELECT 1 FROM prod_passo pa WHERE pa.produto_id = p.id AND pa.excluido_em IS NULL),
      'origens', (SELECT count(*) FROM prod_estrutura e WHERE e.produto_id = p.id AND e.ativo)) x
      FROM prod_produto p
     WHERE p.company_id = p_company_id AND p.plant_id = p_plant_id AND p.ativo AND p.papel IN ('acabado', 'intermediario', 'subproduto')
       AND (v_t IS NULL OR public.unaccent(p.nome) ILIKE '%' || public.unaccent(v_t) || '%' OR p.codigo ILIKE v_t || '%' OR p.chave_externa = v_t)
       AND (v_t IS NOT NULL OR EXISTS (SELECT 1 FROM prod_passo pa WHERE pa.produto_id = p.id AND pa.excluido_em IS NULL))
     ORDER BY p.codigo LIMIT 30) q;
  IF v_t IS NOT NULL AND length(v_t) >= 2 THEN
    WITH achados AS (
      SELECT f.raw->>'COD_PRODUTO' codigo, max(f.raw->>'DESC_PRODUTO_EST') descricao, count(DISTINCT f.raw->>'CHAVE_FATO') n
        FROM ind_atak_fato f
       WHERE f.company_id = p_company_id AND f.dominio = 'desossa_rendimento' AND f.raw->>'DATA_ESTOQUE' >= v_desde
         AND f.raw->>'COD_TIPO_MV' = 'F621'
         AND (public.unaccent(f.raw->>'DESC_PRODUTO_EST') ILIKE '%' || public.unaccent(v_t) || '%' OR f.raw->>'COD_PRODUTO' = v_t)
       GROUP BY 1 ORDER BY 3 DESC LIMIT 15)
    SELECT COALESCE(jsonb_agg(jsonb_build_object('codigo', a.codigo, 'descricao', a.descricao, 'registros', a.n) ORDER BY a.n DESC), '[]'::jsonb)
      INTO v_ext FROM achados a
     WHERE NOT EXISTS (SELECT 1 FROM public.fn_prod_codigos_externos(p_company_id, p_plant_id) c WHERE c.codigo = a.codigo);
  END IF;
  RETURN jsonb_build_object('ok', true, 'cadastro', v_cad, 'producao', COALESCE(v_ext, '[]'::jsonb));
END $function$;

-- Guarda explícita exigida pelo check_fn_guards (regra 1 — IDOR por RPC direta):
-- CREATE OR REPLACE preserva os grants, mas a cláusula tem de estar no arquivo da migration.
REVOKE ALL ON FUNCTION public.fn_prod_montar_buscar(uuid, uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_prod_montar_buscar(uuid, uuid, text) TO authenticated;
