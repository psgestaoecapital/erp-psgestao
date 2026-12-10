-- Indústria · "Lançar produção do dia" GENÉRICO (tarefa 8b73ea60 — desenho APROVADO pelo CEO 10/12 10:59).
-- Fatia (c) — backend: MODO PRÓPRIO. A empresa SEM sistema de produção (ou que tem outro, para o que o dela
-- não traz) lança a produção do dia na própria tela. Aqui entram as 3 ações de escrita (RD-98: incluir/editar/
-- excluir) sobre o modelo canônico prod_producao_mov (criado na fatia a, migration 20261212172145).
--
-- GENÉRICO por ramo: nada de bovino/frigorífico cravado. O produto vem sempre com CÓDIGO + nome (pedido do
-- CEO). A quantidade é na unidade do produto (kg, pç, cx, m, l, un, … — texto livre).
--
-- SEGURANÇA:
--   * Toda escrita é SÓ do modo próprio (fonte='proprio'). Linhas conectadas (fonte='conectado') vêm da
--     integração do sistema de produção e são SÓ LEITURA — corrigir/excluir recusam-nas (erro movimento_conectado).
--   * SECURITY DEFINER com guarda de empresa+planta (fn_prod_assert_planta → fn_compliance_assert: valida o
--     usuário logado na empresa) e de cada id recebido (setor/produto pertencem à mesma empresa+planta).
--   * REVOKE anon/PUBLIC; GRANT EXECUTE só para authenticated. Exclusão é LÓGICA (excluido_em), mantém trilha.
-- ADITIVA: só 3 funções novas. Nenhuma estrutura existente é alterada; nenhum dado de cliente é tocado.

-- ============================================================================================================
-- 1) INCLUIR — lançar um movimento da produção do dia (modo próprio)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION public.fn_prod_producao_dia_lancar(
  p_company_id     uuid,
  p_plant_id       uuid,
  p_data           date,
  p_produto_codigo text,
  p_produto_nome   text,
  p_tipo_mov       text,
  p_quantidade     numeric,
  p_unidade        text DEFAULT 'kg',
  p_setor_id       uuid DEFAULT NULL,
  p_produto_id     uuid DEFAULT NULL,
  p_turno          text DEFAULT NULL,
  p_documento      text DEFAULT NULL,
  p_pecas          numeric DEFAULT NULL,
  p_volumes        numeric DEFAULT NULL,
  p_lote           text DEFAULT NULL,
  p_responsavel    text DEFAULT NULL,
  p_observacao     text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);

  IF p_data IS NULL THEN
    RAISE EXCEPTION 'data_obrigatoria';
  END IF;
  IF btrim(coalesce(p_produto_codigo,'')) = '' THEN
    RAISE EXCEPTION 'produto_codigo_obrigatorio';
  END IF;
  IF btrim(coalesce(p_produto_nome,'')) = '' THEN
    RAISE EXCEPTION 'produto_nome_obrigatorio';
  END IF;
  IF p_tipo_mov IS NULL OR p_tipo_mov NOT IN ('consumo','producao','perda') THEN
    RAISE EXCEPTION 'tipo_mov_invalido';
  END IF;
  IF p_quantidade IS NULL OR p_quantidade < 0 THEN
    RAISE EXCEPTION 'quantidade_invalida';
  END IF;
  IF btrim(coalesce(p_unidade,'')) = '' THEN
    RAISE EXCEPTION 'unidade_obrigatoria';
  END IF;
  IF p_pecas IS NOT NULL AND p_pecas < 0 THEN
    RAISE EXCEPTION 'pecas_invalida';
  END IF;
  IF p_volumes IS NOT NULL AND p_volumes < 0 THEN
    RAISE EXCEPTION 'volumes_invalido';
  END IF;

  -- cada id recebido pertence à mesma empresa+planta
  IF p_setor_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.prod_setor
    WHERE id = p_setor_id AND company_id = p_company_id AND plant_id = p_plant_id
  ) THEN
    RAISE EXCEPTION 'setor_invalido';
  END IF;
  IF p_produto_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.prod_produto
    WHERE id = p_produto_id AND company_id = p_company_id AND plant_id = p_plant_id
  ) THEN
    RAISE EXCEPTION 'produto_invalido';
  END IF;

  INSERT INTO public.prod_producao_mov (
    company_id, plant_id, documento, data, turno, setor_id,
    produto_id, produto_codigo, produto_nome, tipo_mov,
    quantidade, unidade, pecas, volumes, lote, responsavel,
    fonte, observacao, criado_por
  ) VALUES (
    p_company_id, p_plant_id, nullif(btrim(coalesce(p_documento,'')),''), p_data,
    nullif(btrim(coalesce(p_turno,'')),''), p_setor_id,
    p_produto_id, btrim(p_produto_codigo), btrim(p_produto_nome), p_tipo_mov,
    p_quantidade, btrim(p_unidade), p_pecas, p_volumes,
    nullif(btrim(coalesce(p_lote,'')),''), nullif(btrim(coalesce(p_responsavel,'')),''),
    'proprio', nullif(btrim(coalesce(p_observacao,'')),''), auth.uid()
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END $function$;

-- ============================================================================================================
-- 2) EDITAR — corrigir um movimento do modo próprio (nunca um conectado)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION public.fn_prod_producao_dia_corrigir(
  p_id             uuid,
  p_company_id     uuid,
  p_plant_id       uuid,
  p_data           date,
  p_produto_codigo text,
  p_produto_nome   text,
  p_tipo_mov       text,
  p_quantidade     numeric,
  p_unidade        text DEFAULT 'kg',
  p_setor_id       uuid DEFAULT NULL,
  p_produto_id     uuid DEFAULT NULL,
  p_turno          text DEFAULT NULL,
  p_documento      text DEFAULT NULL,
  p_pecas          numeric DEFAULT NULL,
  p_volumes        numeric DEFAULT NULL,
  p_lote           text DEFAULT NULL,
  p_responsavel    text DEFAULT NULL,
  p_observacao     text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
VOLATILE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_fonte text;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);

  SELECT fonte INTO v_fonte
  FROM public.prod_producao_mov
  WHERE id = p_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'movimento_nao_encontrado';
  END IF;
  IF v_fonte <> 'proprio' THEN
    RAISE EXCEPTION 'movimento_conectado';  -- vem do sistema de produção: só leitura
  END IF;

  IF p_data IS NULL THEN RAISE EXCEPTION 'data_obrigatoria'; END IF;
  IF btrim(coalesce(p_produto_codigo,'')) = '' THEN RAISE EXCEPTION 'produto_codigo_obrigatorio'; END IF;
  IF btrim(coalesce(p_produto_nome,'')) = '' THEN RAISE EXCEPTION 'produto_nome_obrigatorio'; END IF;
  IF p_tipo_mov IS NULL OR p_tipo_mov NOT IN ('consumo','producao','perda') THEN RAISE EXCEPTION 'tipo_mov_invalido'; END IF;
  IF p_quantidade IS NULL OR p_quantidade < 0 THEN RAISE EXCEPTION 'quantidade_invalida'; END IF;
  IF btrim(coalesce(p_unidade,'')) = '' THEN RAISE EXCEPTION 'unidade_obrigatoria'; END IF;
  IF p_pecas IS NOT NULL AND p_pecas < 0 THEN RAISE EXCEPTION 'pecas_invalida'; END IF;
  IF p_volumes IS NOT NULL AND p_volumes < 0 THEN RAISE EXCEPTION 'volumes_invalido'; END IF;

  IF p_setor_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.prod_setor
    WHERE id = p_setor_id AND company_id = p_company_id AND plant_id = p_plant_id
  ) THEN
    RAISE EXCEPTION 'setor_invalido';
  END IF;
  IF p_produto_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.prod_produto
    WHERE id = p_produto_id AND company_id = p_company_id AND plant_id = p_plant_id
  ) THEN
    RAISE EXCEPTION 'produto_invalido';
  END IF;

  UPDATE public.prod_producao_mov SET
    documento      = nullif(btrim(coalesce(p_documento,'')),''),
    data           = p_data,
    turno          = nullif(btrim(coalesce(p_turno,'')),''),
    setor_id       = p_setor_id,
    produto_id     = p_produto_id,
    produto_codigo = btrim(p_produto_codigo),
    produto_nome   = btrim(p_produto_nome),
    tipo_mov       = p_tipo_mov,
    quantidade     = p_quantidade,
    unidade        = btrim(p_unidade),
    pecas          = p_pecas,
    volumes        = p_volumes,
    lote           = nullif(btrim(coalesce(p_lote,'')),''),
    responsavel    = nullif(btrim(coalesce(p_responsavel,'')),''),
    observacao     = nullif(btrim(coalesce(p_observacao,'')),''),
    updated_at     = now()
  WHERE id = p_id AND company_id = p_company_id AND plant_id = p_plant_id AND fonte = 'proprio';
END $function$;

-- ============================================================================================================
-- 3) EXCLUIR — exclusão lógica de um movimento do modo próprio (mantém trilha; nunca um conectado)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION public.fn_prod_producao_dia_excluir(
  p_id         uuid,
  p_company_id uuid,
  p_plant_id   uuid
)
RETURNS void
LANGUAGE plpgsql
VOLATILE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_fonte text;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);

  SELECT fonte INTO v_fonte
  FROM public.prod_producao_mov
  WHERE id = p_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'movimento_nao_encontrado';
  END IF;
  IF v_fonte <> 'proprio' THEN
    RAISE EXCEPTION 'movimento_conectado';
  END IF;

  UPDATE public.prod_producao_mov
  SET excluido_em = now(), excluido_por = auth.uid(), updated_at = now()
  WHERE id = p_id AND company_id = p_company_id AND plant_id = p_plant_id AND fonte = 'proprio';
END $function$;

-- Permissões: só usuário autenticado; nunca anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_prod_producao_dia_lancar(uuid,uuid,date,text,text,text,numeric,text,uuid,uuid,text,text,numeric,numeric,text,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_prod_producao_dia_corrigir(uuid,uuid,uuid,date,text,text,text,numeric,text,uuid,uuid,text,text,numeric,numeric,text,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_prod_producao_dia_excluir(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_producao_dia_lancar(uuid,uuid,date,text,text,text,numeric,text,uuid,uuid,text,text,numeric,numeric,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_prod_producao_dia_corrigir(uuid,uuid,uuid,date,text,text,text,numeric,text,uuid,uuid,text,text,numeric,numeric,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_prod_producao_dia_excluir(uuid,uuid,uuid) TO authenticated;

COMMENT ON FUNCTION public.fn_prod_producao_dia_lancar(uuid,uuid,date,text,text,text,numeric,text,uuid,uuid,text,text,numeric,numeric,text,text,text) IS
  'Modo próprio: inclui um movimento (consumo/produção/perda) da produção do dia no modelo canônico. SECURITY DEFINER, guarda empresa+planta+usuário, só fonte=proprio.';
