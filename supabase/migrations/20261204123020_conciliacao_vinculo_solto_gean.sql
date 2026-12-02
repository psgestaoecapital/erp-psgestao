-- ============================================================================
-- Conciliação da Gean travada por vínculo solto de R$ 1.940,00
-- (correção do DADO + da CAUSA) — núcleo compartilhado (conciliação bancária).
--
-- CONTEXTO (RD-38 — provado no dado):
--   O pagamento de 04/11 (R$ 2.230,35, Alisson Capelesso) não conciliava: a tela
--   mostrava "Algum valor está fora do permitido". A causa é um vínculo ÓRFÃO:
--   o movimento 06ab663d (1:1, lancamento_id = título 033b28e8, R$ 2.230,35) carrega
--   DOIS vínculos — o seu próprio (033b28e8 / 2.230,35) e um solto para OUTRO título
--   (095cae89 / R$ 1.940,00). Esse vínculo solto faz a soma de vínculos do título
--   095cae89 (1.940,00 + 2.230,35) passar do líquido → fn_pagar_conciliacao_sync
--   dispara a exceção "excede o valor do título" e trava a conciliação.
--
--   Por que o vínculo ficou solto: a tela de "Desfazer conciliação" de um movimento
--   1:1 chama fn_conciliacao_desvincular(<lancamento_id principal>, <tipo>), que só
--   apagava o vínculo do PRÓPRIO lancamento_id. Vínculos irmãos do MESMO movimento
--   (apontando para outro título) ficavam órfãos.
--
-- O QUE ESTA MIGRATION FAZ:
--   (1) DADO (idempotente): remove SOMENTE a linha de conciliacao_vinculo do movimento
--       06ab663d com lancamento_id 095cae89 e valor_vinculado 1940.00 (filtro pelos
--       3 campos + empresa; nunca por faixa). Não toca no vínculo 033b28e8 nem no
--       título pago de 15/09.
--   (2) CAUSA: fn_conciliacao_desvincular passa a limpar TODOS os vínculos de cada
--       movimento que ele reseta (reabrindo os títulos irmãos que ficarem sem vínculo),
--       nunca só o do lancamento_id principal.
--
-- Aditiva e idempotente. Não altera dado de outras empresas (os órfãos da Ps Gestão
-- ficam listados no corpo da PR para decisão da sócia). Faixa de segundos 20 (Jordana).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- (1) CORREÇÃO DO DADO — remove o vínculo solto de R$ 1.940,00 da Gean
--     Filtro EXATO pelos 3 campos (+ empresa, para blindar). Idempotente: se já
--     não existir, apaga 0 linhas. NUNCA por faixa de valor/data.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_apagados int;
BEGIN
  DELETE FROM public.conciliacao_vinculo cv
   WHERE cv.movimento_id    = '06ab663d-e47b-486a-a90c-b0ca154026fb'::uuid
     AND cv.lancamento_id    = '095cae89-7fed-499f-84c1-93ccbb6eac98'::uuid
     AND cv.valor_vinculado  = 1940.00
     AND cv.company_id       = 'a462e13f-0f51-4c54-abe8-4474b591633b'::uuid;
  GET DIAGNOSTICS v_apagados = ROW_COUNT;
  RAISE NOTICE 'conciliacao_vinculo solto da Gean: % linha(s) removida(s)', v_apagados;
END$$;

-- ----------------------------------------------------------------------------
-- (2) CORREÇÃO DA CAUSA — fn_conciliacao_desvincular limpa TODOS os vínculos de
--     cada movimento que reseta (não só o do lancamento_id principal).
--     Os títulos irmãos só são reabertos se ficarem SEM nenhum vínculo (nunca
--     desfaz conciliação legítima do título por outro movimento).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_conciliacao_desvincular(p_lancamento_id uuid, p_tipo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tipo   text := lower(regexp_replace(coalesce(p_tipo, ''), '^erp_', ''));
  v_tabela text;
  v_mov_count int := 0;
  v_vin_count int := 0;          -- vínculos apagados no caminho agrupado (por lancamento_id)
  v_vin_1x1   int := 0;          -- vínculos apagados dos movimentos 1:1 (principal + irmãos)
  v_movs_agrup uuid[] := '{}';
  v_movs_1x1   uuid[] := '{}';
  v_tit_pagar   uuid[] := '{}';
  v_tit_receber uuid[] := '{}';
  v_agrup_liberados int := 0;
  v_transf_del int := 0;
BEGIN
  IF v_tipo NOT IN ('pagar','receber','transferencia') THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'tipo_invalido', 'tipo_recebido', p_tipo);
  END IF;

  IF v_tipo = 'transferencia' THEN
    -- libera TODOS os movimentos ligados à transferência e remove a transferência (guard multi-tenant)
    UPDATE public.conciliacao_movimento
       SET status = 'pendente', lancamento_tabela = NULL, lancamento_id = NULL, match_score = NULL,
           match_origem = NULL, match_aplicado_em = NULL, match_aplicado_por = NULL, updated_at = now()
     WHERE lancamento_id = p_lancamento_id
       AND lancamento_tabela = 'erp_transferencia'
       AND company_id IN (SELECT get_user_company_ids());
    GET DIAGNOSTICS v_mov_count = ROW_COUNT;
    DELETE FROM public.erp_transferencia
     WHERE id = p_lancamento_id AND company_id IN (SELECT get_user_company_ids());
    GET DIAGNOSTICS v_transf_del = ROW_COUNT;
    IF v_mov_count = 0 AND v_transf_del = 0 THEN
      RETURN jsonb_build_object('sucesso', false, 'erro', 'nenhum_movimento_encontrado',
                                'lancamento_id', p_lancamento_id, 'tipo', v_tipo);
    END IF;
    RETURN jsonb_build_object('sucesso', true, 'movimentos_resetados', v_mov_count,
                              'transferencias_removidas', v_transf_del,
                              'lancamento_id', p_lancamento_id, 'tipo', v_tipo);
  END IF;

  v_tabela := 'erp_' || v_tipo;

  -- reseta os movimentos 1:1 deste título e CAPTURA seus ids (para limpar vínculos irmãos)
  WITH m_reset AS (
    UPDATE public.conciliacao_movimento
       SET status = 'pendente',
           lancamento_tabela = NULL,
           lancamento_id = NULL,
           match_score = NULL,
           match_origem = NULL,
           match_aplicado_em = NULL,
           match_aplicado_por = NULL,
           updated_at = now()
     WHERE lancamento_id = p_lancamento_id
       AND lancamento_tabela = v_tabela
       AND company_id IN (SELECT get_user_company_ids())
    RETURNING id
  )
  SELECT count(*), COALESCE(array_agg(id), '{}') INTO v_mov_count, v_movs_1x1 FROM m_reset;

  -- reabre o título principal
  IF v_tipo = 'pagar' THEN
    UPDATE public.erp_pagar
       SET conciliado = false, movimento_banco_id = NULL, updated_at = now()
     WHERE id = p_lancamento_id
       AND company_id IN (SELECT get_user_company_ids());
  ELSE
    UPDATE public.erp_receber
       SET conciliado = false, movimento_banco_id = NULL, updated_at = now()
     WHERE id = p_lancamento_id
       AND company_id IN (SELECT get_user_company_ids());
  END IF;

  -- CONSERTO (vínculo solto): apaga TODOS os vínculos dos movimentos 1:1 resetados
  -- (o próprio lancamento_id E eventuais irmãos apontando para outro título) e
  -- guarda os títulos afetados por tabela.
  IF array_length(v_movs_1x1, 1) IS NOT NULL THEN
    WITH apagados_1x1 AS (
      DELETE FROM public.conciliacao_vinculo
       WHERE movimento_id = ANY (v_movs_1x1)
         AND company_id IN (SELECT get_user_company_ids())
      RETURNING lancamento_tabela, lancamento_id
    )
    SELECT count(*),
           COALESCE(array_agg(DISTINCT lancamento_id) FILTER (WHERE lancamento_tabela = 'erp_pagar'),   '{}'),
           COALESCE(array_agg(DISTINCT lancamento_id) FILTER (WHERE lancamento_tabela = 'erp_receber'), '{}')
      INTO v_vin_1x1, v_tit_pagar, v_tit_receber
      FROM apagados_1x1;

    -- reabre SOMENTE os títulos afetados que ficaram SEM nenhum vínculo
    -- (nunca desfaz conciliação legítima do título por outro movimento)
    IF array_length(v_tit_pagar, 1) IS NOT NULL THEN
      UPDATE public.erp_pagar p
         SET conciliado = false, movimento_banco_id = NULL, updated_at = now()
       WHERE p.id = ANY (v_tit_pagar)
         AND p.company_id IN (SELECT get_user_company_ids())
         AND NOT EXISTS (SELECT 1 FROM public.conciliacao_vinculo v
                          WHERE v.lancamento_id = p.id AND v.lancamento_tabela = 'erp_pagar'
                            AND v.company_id IN (SELECT get_user_company_ids()));
    END IF;
    IF array_length(v_tit_receber, 1) IS NOT NULL THEN
      UPDATE public.erp_receber r
         SET conciliado = false, movimento_banco_id = NULL, updated_at = now()
       WHERE r.id = ANY (v_tit_receber)
         AND r.company_id IN (SELECT get_user_company_ids())
         AND NOT EXISTS (SELECT 1 FROM public.conciliacao_vinculo v
                          WHERE v.lancamento_id = r.id AND v.lancamento_tabela = 'erp_receber'
                            AND v.company_id IN (SELECT get_user_company_ids()));
    END IF;
  END IF;

  -- caminho AGRUPADO: apaga o vínculo deste título em movimentos agrupados (lancamento_id NULL)
  WITH apagados AS (
    DELETE FROM public.conciliacao_vinculo
     WHERE lancamento_id = p_lancamento_id
       AND lancamento_tabela = v_tabela
       AND company_id IN (SELECT get_user_company_ids())
    RETURNING movimento_id
  )
  SELECT count(*), COALESCE(array_agg(DISTINCT movimento_id), '{}') INTO v_vin_count, v_movs_agrup FROM apagados;

  UPDATE public.conciliacao_movimento m
     SET status = 'pendente', lancamento_tabela = NULL, lancamento_id = NULL,
         match_score = NULL, match_origem = NULL, match_aplicado_em = NULL, match_aplicado_por = NULL,
         updated_at = now()
   WHERE m.id = ANY (v_movs_agrup)
     AND m.status = 'conciliado'
     AND m.lancamento_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.conciliacao_vinculo v WHERE v.movimento_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.erp_pagar_baixa   b WHERE b.movimento_banco_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.erp_receber_baixa b WHERE b.movimento_banco_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.erp_pagar   p WHERE p.movimento_banco_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.erp_receber r WHERE r.movimento_banco_id = m.id);
  GET DIAGNOSTICS v_agrup_liberados = ROW_COUNT;

  IF v_mov_count = 0 AND v_vin_count = 0 AND v_vin_1x1 = 0 THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'nenhum_movimento_encontrado',
                              'lancamento_id', p_lancamento_id, 'tipo', v_tipo);
  END IF;

  RETURN jsonb_build_object('sucesso', true,
                            'movimentos_resetados', v_mov_count,
                            'vinculos_removidos', v_vin_count + v_vin_1x1,
                            'agrupados_liberados', v_agrup_liberados,
                            'lancamento_id', p_lancamento_id, 'tipo', v_tipo);
END
$function$;

-- guarda multi-tenant já é via get_user_company_ids() no corpo; sem acesso anon.
REVOKE ALL ON FUNCTION public.fn_conciliacao_desvincular(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_desvincular(uuid, text) TO authenticated, service_role;
