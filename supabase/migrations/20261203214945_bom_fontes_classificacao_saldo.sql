-- BOM · seletor de itens (P0 · FC Pisos · CEO 01/12) — classificação do produto + saldo em estoque.
-- As abas Equipamento/Ferramentas/EPI do "Adicionar item ao BOM" mostravam a MESMA lista de todos os produtos,
-- e a lista só exibia o preço (sem o saldo). Esta migration é a parte de BANCO (aditiva):
--   1) coluna aditiva erp_produtos.classificacao_bom (material/equipamento/ferramenta/epi, default 'material');
--   2) fn_bom_estoque_fontes passa a devolver, por produto, a 'classificacao' e o 'saldo' (estoque_atual),
--      mais 'saldo_por_local' (saldo por local, para o filtro de local da tela).
-- A tela (filtro das abas + saldo) e a edição no cadastro do produto entram em PRs próprias. Tudo ADITIVO:
-- os campos antigos do JSON continuam idênticos, então a tela atual segue funcionando.

-- 1) Classificação do produto para o BOM (não mexe em dado de cliente: default 'material' para todos).
ALTER TABLE public.erp_produtos
  ADD COLUMN IF NOT EXISTS classificacao_bom text NOT NULL DEFAULT 'material';
ALTER TABLE public.erp_produtos
  DROP CONSTRAINT IF EXISTS erp_produtos_classificacao_bom_chk;
ALTER TABLE public.erp_produtos
  ADD CONSTRAINT erp_produtos_classificacao_bom_chk
  CHECK (classificacao_bom IN ('material', 'equipamento', 'ferramenta', 'epi'));

-- 2) Fontes do BOM: acrescenta classificacao + saldo + saldo_por_local (ADITIVO; resto idêntico ao atual).
CREATE OR REPLACE FUNCTION public.fn_bom_estoque_fontes(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true), '') = '';
  v_produtos jsonb;
  v_locais jsonb;
  v_mapa jsonb;
  v_saldo_local jsonb;
BEGIN
  IF NOT (v_interno OR is_admin() OR p_company_id IN (SELECT get_user_company_ids())) THEN
    RAISE EXCEPTION 'sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', id, 'codigo', codigo, 'nome', nome, 'unidade', unidade,
           'custo', COALESCE(NULLIF(preco_custo_medio, 0), preco_custo),
           'classificacao', COALESCE(classificacao_bom, 'material'),
           'saldo', COALESCE(estoque_atual, 0)) ORDER BY nome), '[]'::jsonb)
    INTO v_produtos
    FROM public.erp_produtos
   WHERE company_id = p_company_id AND ativo AND deleted_at IS NULL;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'ativo', ativo)
           ORDER BY ativo DESC, nome), '[]'::jsonb)
    INTO v_locais
    FROM public.erp_estoque_locais
   WHERE company_id = p_company_id;

  SELECT COALESCE(jsonb_object_agg(produto_id, locais), '{}'::jsonb) INTO v_mapa FROM (
    SELECT produto_id, jsonb_agg(DISTINCT local_id) AS locais
    FROM public.erp_estoque_movimentacoes
    WHERE company_id = p_company_id AND produto_id IS NOT NULL AND local_id IS NOT NULL
    GROUP BY produto_id
  ) t;

  -- Saldo por (produto, local): regra CANÔNICA de fn_estoque_saldo_por_local (soma por tipo de
  -- movimento: entrada/ajuste_positivo somam, saida/venda/ajuste_negativo subtraem). NÃO usa
  -- quantidade_depois do último movimento (que ignora movimentos posteriores de outros locais).
  SELECT COALESCE(jsonb_object_agg(produto_id, locais_saldo), '{}'::jsonb) INTO v_saldo_local FROM (
    SELECT produto_id, jsonb_object_agg(local_id, saldo) AS locais_saldo
    FROM (
      SELECT produto_id, local_id,
             SUM(CASE
                   WHEN tipo IN ('entrada', 'ajuste_positivo') THEN quantidade
                   WHEN tipo IN ('saida', 'venda', 'ajuste_negativo') THEN -quantidade
                   ELSE 0
                 END)::numeric AS saldo
      FROM public.erp_estoque_movimentacoes
      WHERE company_id = p_company_id AND produto_id IS NOT NULL AND local_id IS NOT NULL
      GROUP BY produto_id, local_id
    ) x
    GROUP BY produto_id
  ) y;

  RETURN jsonb_build_object('ok', true, 'produtos', v_produtos, 'locais', v_locais,
                            'produto_locais', v_mapa, 'saldo_por_local', v_saldo_local);
END;
$function$;

-- Guarda (check:fn-guards Regra 1): SECURITY DEFINER nova sem acesso anônimo/público.
REVOKE ALL ON FUNCTION public.fn_bom_estoque_fontes(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_bom_estoque_fontes(uuid) TO authenticated, service_role;
