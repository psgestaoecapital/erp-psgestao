-- =============================================================================
-- DRE Indústria · "Qualidade do dado" (RPC)
-- Spec: docs/handoff/CODE_MANUAL_dre_industria_granular.md §5 ("Qualidade do
--       dado", sempre visível) + Aceite ("Não classificado abaixo de 2% do custo").
--
-- RPC de LEITURA sobre public.ind_dre_fato (já classificado em DRE-1): devolve os
-- indicadores que o DRE gerencial mostra sempre, para a direção confiar no número:
--   - Não classificado: valor, itens e % do CUSTO (meta 2% do CEO; marca acima_da_meta);
--   - Notas de entrada sem centro de custo (classificação parcial);
--   - Folha presente no mês;
--   - Conferência receita DRE × BI Comercial (deve ser 0 — mesma fonte).
--
-- Aditiva: só CREATE OR REPLACE de função NOVA. Não toca tabela, policy nem dado.
-- Guarda: fn__guarda_empresa + fn__dre_pode_ver (só direção/admin/serviço).
-- REVOKE anon/PUBLIC; GRANT authenticated, service_role.
--
-- Prova (Frioeste, out/26), no corpo da PR:
--   custo 12.922.690,80 · não-classificado 1.181.570,82 = 9,14% (231 itens, acima da meta)
--   nf sem centro de custo 0 · folha presente · receita DRE 11.585.223,62 = BI (diff 0,00)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_ind_dre_qualidade(
  p_company_id uuid, p_ano integer, p_mes integer, p_regime text DEFAULT 'competencia')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_ini    date := make_date(p_ano, p_mes, 1);
  v_fim    date := (make_date(p_ano, p_mes, 1) + interval '1 month - 1 day')::date;
  v_regime text := CASE WHEN lower(coalesce(p_regime, 'competencia')) = 'caixa'
                        THEN 'caixa' ELSE 'competencia' END;
  v_custo           numeric;
  v_naoclass        numeric;
  v_naoclass_itens  int;
  v_nf_sem_cc       numeric;
  v_nf_sem_cc_itens int;
  v_tem_folha       boolean;
  v_dre_rec         numeric;
  v_bi_rec          numeric;
  v_pct             numeric;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__dre_pode_ver(p_company_id) THEN
    RAISE EXCEPTION 'dre_acesso_negado: a qualidade do dado do DRE gerencial é so da direcao';
  END IF;

  SELECT
    round(coalesce(sum(valor_abs) FILTER (WHERE origem IN ('nf_entrada','folha')), 0), 2),
    round(coalesce(sum(valor_abs) FILTER (WHERE nao_classificado), 0), 2),
    coalesce(count(*) FILTER (WHERE nao_classificado), 0)::int,
    round(coalesce(sum(valor_abs) FILTER (WHERE origem = 'nf_entrada' AND coalesce(centro_custo,'') = ''), 0), 2),
    coalesce(count(*) FILTER (WHERE origem = 'nf_entrada' AND coalesce(centro_custo,'') = ''), 0)::int,
    (coalesce(count(*) FILTER (WHERE origem = 'folha'), 0) > 0),
    round(coalesce(sum(valor_abs) FILTER (WHERE origem = 'venda_item'), 0), 2)
  INTO v_custo, v_naoclass, v_naoclass_itens, v_nf_sem_cc, v_nf_sem_cc_itens, v_tem_folha, v_dre_rec
  FROM public.ind_dre_fato
  WHERE company_id = p_company_id AND mes = v_ini AND regime = v_regime;

  -- receita do BI Comercial no mesmo mês (conferência DRE × BI; mesma fonte, deve bater).
  SELECT round(coalesce(sum(valor)::numeric, 0), 2) INTO v_bi_rec
  FROM public.bi_comercial_venda_item_mv
  WHERE company_id = p_company_id AND dia >= v_ini AND dia <= v_fim;

  v_pct := CASE WHEN v_custo > 0 THEN round(100.0 * v_naoclass / v_custo, 2) ELSE 0 END;

  RETURN jsonb_build_object(
    'status', 'ok', 'ano', p_ano, 'mes', p_mes, 'regime', v_regime,
    'custo_total', v_custo,
    'nao_classificado', jsonb_build_object(
      'valor', v_naoclass, 'itens', v_naoclass_itens,
      'pct_custo', v_pct, 'meta_pct', 2, 'acima_da_meta', (v_pct > 2)),
    'notas_sem_centro_custo', jsonb_build_object(
      'valor', v_nf_sem_cc, 'itens', v_nf_sem_cc_itens),
    'folha', jsonb_build_object('presente', v_tem_folha),
    'conferencia_receita', jsonb_build_object(
      'dre', v_dre_rec, 'bi_comercial', v_bi_rec,
      'diferenca', round(v_dre_rec - v_bi_rec, 2),
      'ok', (round(v_dre_rec - v_bi_rec, 2) = 0))
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_ind_dre_qualidade(uuid, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ind_dre_qualidade(uuid, integer, integer, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_ind_dre_qualidade(uuid, integer, integer, text) IS
  'DRE gerencial · "Qualidade do dado": não-classificado %% (meta 2%%), notas sem centro de custo, '
  'folha presente e conferência receita DRE × BI Comercial. Só leitura, direção.';
