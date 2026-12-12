-- Indústria · "Lançar produção do dia" GENÉRICO (tarefa 8b73ea60 — desenho APROVADO pelo CEO 10/12 10:59).
-- Fatia (b) — backend: MODO CONECTADO. Quando a empresa tem um sistema de produção integrado, o modelo
-- canônico prod_producao_mov (fatia a, migration 20261212172145) é ALIMENTADO pela integração — a tela mostra
-- "vem do sistema de produção" (RD-100: termo genérico no texto visível), só leitura, com conferência.
--
-- Este adaptador lê os fatos de produção já importados em public.ind_atak_fato (domínio producao_frigorifico)
-- e grava no modelo canônico com fonte='conectado'. A regra da "última foto" (o fato é reimportado a cada
-- carga) é por NUM_DOCTO + COD_PRODUTO + COD_TIPO_MV, pegando a importação mais recente. Movimentos:
--   * COD_TIPO_MV = 'F621' -> produção do produto (tipo_mov='producao');
--   * COD_TIPO_MV = 'F630' -> consumo da origem   (tipo_mov='consumo').
-- Observações:
--   * O nome da tabela de origem (ind_atak_fato) é identificador técnico da integração, não texto visível.
--     Em dado visível/gravado o sistema de origem aparece sempre como 'sistema de produção' (RD-100).
--   * Idempotente: ON CONFLICT na chave da "última foto" (índice uq_prod_producao_mov_conectado). Reexecutar
--     o período atualiza os mesmos movimentos, não duplica.
--   * SÓ LEITURA no modo próprio: nunca toca linhas fonte='proprio' (a chave de conflito é parcial a conectado).
-- ADITIVA: 1 função nova. Nenhuma estrutura existente é alterada.

CREATE OR REPLACE FUNCTION public.fn_prod_producao_dia_sync_conectado(
  p_company_id uuid,
  p_plant_id   uuid,
  p_data_ini   date,
  p_data_fim   date
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_gravados int := 0;
  v_lidos    int := 0;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF p_data_ini IS NULL OR p_data_fim IS NULL OR p_data_fim < p_data_ini THEN
    RAISE EXCEPTION 'periodo_invalido';
  END IF;
  -- janela máxima defensiva (evita varrer tudo por engano)
  IF p_data_fim - p_data_ini > 400 THEN
    RAISE EXCEPTION 'periodo_muito_grande';
  END IF;

  WITH foto AS (
    -- "última foto" por documento + produto + tipo de movimento
    SELECT DISTINCT ON (f.raw->>'NUM_DOCTO', f.raw->>'COD_PRODUTO', upper(f.raw->>'COD_TIPO_MV'))
      nullif(btrim(f.raw->>'NUM_DOCTO'),'')                           AS documento,
      btrim(f.raw->>'COD_PRODUTO')                                    AS produto_codigo,
      coalesce(nullif(btrim(f.raw->>'DESC_PRODUTO_EST'),''),
               btrim(f.raw->>'COD_PRODUTO'))                          AS produto_nome,
      upper(f.raw->>'COD_TIPO_MV')                                    AS tmv,
      (f.raw->>'DATA_ESTOQUE')::timestamptz::date                     AS data,
      nullif(f.raw->>'TURNO','')                                      AS turno,
      nullif(f.raw->>'QTDE_KG','')::numeric                           AS qtde_kg,
      nullif(f.raw->>'QTDE_UN','')::numeric                           AS qtde_un
    FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id
      AND f.dominio = 'producao_frigorifico'
      AND upper(f.raw->>'COD_TIPO_MV') IN ('F621','F630')
      AND (f.raw->>'DATA_ESTOQUE')::timestamptz::date BETWEEN p_data_ini AND p_data_fim
      AND nullif(btrim(f.raw->>'NUM_DOCTO'),'') IS NOT NULL
      AND nullif(btrim(f.raw->>'COD_PRODUTO'),'') IS NOT NULL
      AND nullif(f.raw->>'QTDE_KG','') IS NOT NULL
    ORDER BY f.raw->>'NUM_DOCTO', f.raw->>'COD_PRODUTO', upper(f.raw->>'COD_TIPO_MV'), f.imported_at DESC, f.id DESC
  ),
  ins AS (
    INSERT INTO public.prod_producao_mov (
      company_id, plant_id, documento, data, turno,
      produto_codigo, produto_nome, tipo_mov,
      quantidade, unidade, pecas,
      fonte, sistema_origem, ref_externa
    )
    SELECT
      p_company_id, p_plant_id, foto.documento, foto.data, foto.turno,
      foto.produto_codigo, foto.produto_nome,
      CASE foto.tmv WHEN 'F621' THEN 'producao' ELSE 'consumo' END,
      coalesce(foto.qtde_kg, 0), 'kg', foto.qtde_un,
      'conectado', 'sistema de produção',
      foto.documento || '|' || foto.produto_codigo || '|' || foto.tmv
    FROM foto
    ON CONFLICT (company_id, plant_id, documento, produto_codigo, tipo_mov)
      WHERE fonte = 'conectado' AND excluido_em IS NULL
    DO UPDATE SET
      data         = EXCLUDED.data,
      turno        = EXCLUDED.turno,
      produto_nome = EXCLUDED.produto_nome,
      quantidade   = EXCLUDED.quantidade,
      pecas        = EXCLUDED.pecas,
      ref_externa  = EXCLUDED.ref_externa,
      updated_at   = now()
    RETURNING 1
  )
  SELECT count(*) INTO v_gravados FROM ins;

  SELECT count(*) INTO v_lidos FROM (
    SELECT 1 FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id AND f.dominio = 'producao_frigorifico'
      AND upper(f.raw->>'COD_TIPO_MV') IN ('F621','F630')
      AND (f.raw->>'DATA_ESTOQUE')::timestamptz::date BETWEEN p_data_ini AND p_data_fim
  ) s;

  RETURN jsonb_build_object(
    'origens_lidas', v_lidos,
    'movimentos_gravados', v_gravados,
    'sistema_origem', 'sistema de produção'
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_prod_producao_dia_sync_conectado(uuid,uuid,date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_producao_dia_sync_conectado(uuid,uuid,date,date) TO authenticated;

COMMENT ON FUNCTION public.fn_prod_producao_dia_sync_conectado(uuid,uuid,date,date) IS
  'Modo conectado: alimenta o modelo canônico prod_producao_mov a partir dos fatos de produção já importados (F621 produção, F630 consumo), regra da última foto por documento+produto+tipo. Idempotente; nunca toca linhas do modo próprio. SECURITY DEFINER, guarda empresa+planta+usuário, REVOKE anon.';
