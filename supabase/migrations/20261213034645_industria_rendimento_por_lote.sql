-- Rendimento por LOTE de desossa (req 9e85b2c0 · Indústria · tela 60)
-- Hoje só existe o rendimento AGREGADO por período (fn_prod_rendimento_comparativo).
-- Esta função entrega o rendimento por LOTE (NUM_DOCTO do sistema vinculado): para cada
-- lote de origem que entrou na desossa, compara o real de cada corte com o padrão da
-- origem, mostrando o desvio em kg, % e R$, com rastro do lote de origem aos cortes.
-- Genérico por ramo (RD-100): nenhuma referência a ramo/cliente; a fonte é o "sistema
-- vinculado". Aditivo: cria função NOVA, não altera objeto existente; lê só tabelas
-- canônicas (ind_atak_fato, prod_estrutura, prod_produto). A guarda de empresa/planta é
-- de fn_prod_assert_planta. Mesma matemática de repartição da fn_prod_rendimento_comparativo.
CREATE OR REPLACE FUNCTION public.fn_prod_rendimento_por_lote(
  p_company_id uuid, p_plant_id uuid, p_data_ini date, p_data_fim date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_ini text; v_fim_excl text; v_lotes jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF p_data_ini IS NULL OR p_data_fim IS NULL OR p_data_fim < p_data_ini THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido');
  END IF;
  v_ini := to_char(p_data_ini, 'YYYY-MM-DD');
  v_fim_excl := to_char((p_data_fim + 1), 'YYYY-MM-DD');

  WITH codes AS (SELECT produto_id, codigo FROM public.fn_prod_codigos_externos(p_company_id, p_plant_id)),
  -- entrada da origem (consumo) por lote
  atak_ent AS (
    SELECT raw->>'NUM_DOCTO' lote, (raw->>'COD_PRODUTO') cod, (raw->>'DATA_ESTOQUE') dt,
           sum((raw->>'QTDE_KG')::numeric) kg
      FROM public.ind_atak_fato
     WHERE company_id = p_company_id AND dominio = 'producao_frigorifico'
       AND raw->>'PERFIL_TMV' = 'PCP0301' AND raw->>'COD_TIPO_MV' = 'F630'
       AND (raw->>'DATA_ESTOQUE') >= v_ini AND (raw->>'DATA_ESTOQUE') < v_fim_excl
       AND raw->>'NUM_DOCTO' IS NOT NULL
     GROUP BY 1,2,3),
  -- saída dos cortes (produção) por lote
  atak_sai AS (
    SELECT raw->>'NUM_DOCTO' lote, (raw->>'COD_PRODUTO') cod,
           sum((raw->>'QTDE_KG')::numeric) kg
      FROM public.ind_atak_fato
     WHERE company_id = p_company_id AND dominio = 'producao_frigorifico'
       AND raw->>'PERFIL_TMV' = 'PCP0302' AND raw->>'COD_TIPO_MV' = 'F621'
       AND (raw->>'DATA_ESTOQUE') >= v_ini AND (raw->>'DATA_ESTOQUE') < v_fim_excl
       AND raw->>'NUM_DOCTO' IS NOT NULL
     GROUP BY 1,2),
  ent_tot AS (SELECT e.lote, c.produto_id, max(e.dt) dt, sum(e.kg) kg
                FROM atak_ent e JOIN codes c ON c.codigo = e.cod GROUP BY 1,2),
  sai_tot AS (SELECT s.lote, c.produto_id, sum(s.kg) kg
                FROM atak_sai s JOIN codes c ON c.codigo = s.cod GROUP BY 1,2),
  pares AS (
    SELECT e.origem_produto_id oid, e.produto_id cid, e.tipo_saida, e.rendimento_padrao_pct pct,
           po.codigo ocod, po.nome onome, ps.codigo scod, ps.nome snome, ps.preco_venda_ref preco
      FROM public.prod_estrutura e
      JOIN public.prod_produto po ON po.id = e.origem_produto_id
      JOIN public.prod_produto ps ON ps.id = e.produto_id
     WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.ativo),
  -- só os lotes que tiveram entrada de alguma origem conhecida
  lote_origem AS (SELECT DISTINCT lote, produto_id oid FROM ent_tot),
  pc AS (
    SELECT lo.lote, p.oid, p.cid, p.tipo_saida, p.pct, p.ocod, p.onome, p.scod, p.snome, p.preco,
           et.kg origem_kg, et.dt origem_dt, st.kg corte_real,
           CASE WHEN p.pct IS NOT NULL AND et.kg IS NOT NULL THEN et.kg * p.pct / 100.0 END esp_origem
      FROM lote_origem lo
      JOIN pares p ON p.oid = lo.oid
      LEFT JOIN ent_tot et ON et.lote = lo.lote AND et.produto_id = p.oid
      LEFT JOIN sai_tot st ON st.lote = lo.lote AND st.produto_id = p.cid),
  -- quando um corte vem de mais de uma origem no mesmo lote, reparte o real pelo peso esperado
  pc2 AS (SELECT pc.*, sum(esp_origem) OVER (PARTITION BY lote, cid) esp_total_corte FROM pc),
  por_saida AS (
    SELECT lote, oid, ocod, onome, origem_kg, origem_dt, (origem_kg IS NOT NULL) tem_real, pct,
      jsonb_build_object(
        'produto_id', cid, 'codigo', scod, 'nome', snome, 'tipo_saida', tipo_saida, 'padrao_pct', pct,
        'esperado_kg', CASE WHEN origem_kg IS NOT NULL THEN round(origem_kg * COALESCE(pct,0)/100.0, 2) END,
        'real_kg', CASE WHEN corte_real IS NOT NULL AND esp_total_corte IS NOT NULL AND esp_total_corte <> 0 AND esp_origem IS NOT NULL
                        THEN round(corte_real * esp_origem / esp_total_corte, 2) END,
        'real_pct', CASE WHEN origem_kg IS NOT NULL AND origem_kg <> 0 AND corte_real IS NOT NULL AND esp_total_corte IS NOT NULL AND esp_total_corte <> 0 AND esp_origem IS NOT NULL
                        THEN round(corte_real * esp_origem / esp_total_corte / origem_kg * 100.0, 2) END,
        'diff_kg', CASE WHEN origem_kg IS NOT NULL AND corte_real IS NOT NULL AND esp_total_corte IS NOT NULL AND esp_total_corte <> 0 AND esp_origem IS NOT NULL
                        THEN round(corte_real * esp_origem / esp_total_corte - origem_kg * COALESCE(pct,0)/100.0, 2) END,
        'diff_pct', CASE WHEN origem_kg IS NOT NULL AND origem_kg <> 0 AND corte_real IS NOT NULL AND esp_total_corte IS NOT NULL AND esp_total_corte <> 0 AND esp_origem IS NOT NULL
                        THEN round(corte_real * esp_origem / esp_total_corte / origem_kg * 100.0 - COALESCE(pct,0), 2) END,
        'preco_ref', preco,
        'diff_rs', CASE WHEN origem_kg IS NOT NULL AND corte_real IS NOT NULL AND preco IS NOT NULL AND esp_total_corte IS NOT NULL AND esp_total_corte <> 0 AND esp_origem IS NOT NULL
                        THEN round((corte_real * esp_origem / esp_total_corte - origem_kg * COALESCE(pct,0)/100.0) * preco, 2) END
      ) saida
    FROM pc2),
  agrup AS (
    SELECT lote, oid, max(ocod) ocod, max(onome) onome, max(origem_kg) origem_kg, max(origem_dt) origem_dt,
           bool_or(tem_real) tem_real, sum(pct) soma_padrao,
           jsonb_agg(saida ORDER BY (saida->>'tipo_saida'), (saida->>'codigo')) saidas
      FROM por_saida GROUP BY lote, oid),
  por_lote AS (
    SELECT lote, max(origem_dt) dt,
      jsonb_agg(jsonb_build_object(
        'origem_produto_id', oid, 'origem_codigo', ocod, 'origem_nome', onome,
        'origem_kg', CASE WHEN tem_real THEN round(origem_kg, 2) END, 'tem_real', tem_real,
        'soma_padrao_pct', round(soma_padrao, 2),
        'soma_fora_100', (soma_padrao IS NOT NULL AND (soma_padrao < 97 OR soma_padrao > 103)),
        'saidas', saidas) ORDER BY ocod) origens
    FROM agrup GROUP BY lote)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('lote', lote, 'data', dt, 'origens', origens) ORDER BY dt, lote), '[]'::jsonb)
    INTO v_lotes FROM por_lote;

  RETURN jsonb_build_object('ok', true,
    'periodo', jsonb_build_object('ini', p_data_ini, 'fim', p_data_fim),
    'lotes', v_lotes);
END $function$;

REVOKE ALL ON FUNCTION public.fn_prod_rendimento_por_lote(uuid,uuid,date,date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_prod_rendimento_por_lote(uuid,uuid,date,date) TO authenticated;

COMMENT ON FUNCTION public.fn_prod_rendimento_por_lote(uuid,uuid,date,date) IS
  'Rendimento por LOTE de desossa (NUM_DOCTO do sistema vinculado): por lote, compara o real de cada corte com o padrao da origem (desvio em kg, % e R$), com rastro do lote de origem aos cortes. req 9e85b2c0 tela 60. Generico por ramo (RD-100).';
