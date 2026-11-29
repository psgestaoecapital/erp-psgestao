-- GE › Financeiro › Permutas V2 — FATIA 8: SALDO DAS CHAVES VIRA TÍTULO NA GE (CEO 28/11, spec tag permutas).
-- Na entrega das chaves o saldo em aberto do contrato de permuta vira UM título no financeiro da GE:
--   • a RECEBER (empresa recebe o saldo na entrega) ou a PAGAR (empresa deve o saldo na entrega), conforme o LADO
--     do contrato — ESCOLHA EXPLÍCITA (coluna hub_permuta.lado_chaves). O sistema NUNCA adivinha o lado:
--     a coluna nasce NULL e gerar o título exige a escolha.
--   • VALOR DO SALDO (revisão Eng. Chefe):
--       – contrato INDEXADO (indice_reajuste preenchido) → o saldo é o SALDO INDEXADO do extrato na data de geração
--         (unidades restantes × número-índice vigente + aditivos fixos em aberto) — a mesma conta do fn_permuta_extrato
--         (fatia 4). Ex.: unidade 1601 = 342,6016 un × 1.301,724 (INCC-M vigente) = R$ 445.972,74.
--       – contrato SEM índice → soma NOMINAL das parcelas do tipo 'chaves' em aberto (como no cronograma).
--   • vencimento = a parcela das chaves em aberto mais próxima (fallback: hub_permuta.data_prevista_chaves);
--   • o título ACOMPANHA O ÍNDICE até a baixa: enquanto estiver em aberto, a ação "Atualizar valor pelo índice"
--     recalcula e atualiza o MESMO título (mesma ref_externa), guardando o valor anterior no histórico (observacoes).
--     Título baixado/pago NUNCA é alterado.
--   • o alerta "30/15/7 dias antes" é derivado do vencimento (fn_permuta_chaves_status) e também fica visível
--     naturalmente na própria tela de contas a pagar/receber da GE, onde o título passa a existir.
-- RD-26: evolui o modelo hub_permuta* (coluna + funções novas; não recria). RD-98: idempotente, nunca duplica título.
-- RD-38: auditado read-only na DEMO Construtora (empresa b0700000-…-006, is_demo=true): 1601 → saldo indexado
--   R$ 445.972,74 (342,601614 un × 1.301,724), venc. 30/11/2026; prova por BEGIN/ROLLBACK no PR.
-- ADITIVA: 1 coluna NULL (sem default — nunca adivinha), 1 helper interno + 4 funções novas, guarda por empresa
--   (fail-closed), REVOKE anon. Não altera dado de cliente nem título baixado/pago.
--
-- ## Base legal (RD-104)
-- A entrega das chaves é marco contratual da incorporação imobiliária (Lei 4.591/1964) e o saldo a liquidar nessa
-- data pode ser corrigido por índice setorial do contrato (Lei 10.931/2004, art. 46). Esta fatia apenas MATERIALIZA,
-- no financeiro, a obrigação/direito já pactuado no contrato de permuta (um título a pagar ou a receber com o
-- vencimento das chaves); não cria obrigação tributária nem lançamento fiscal próprio. Confirmar com o
-- contador/jurídico antes do merge.

-- ── 1) Lado do saldo das chaves (a_receber | a_pagar) — ESCOLHA EXPLÍCITA, nunca adivinhada (nasce NULL) ─────────────
ALTER TABLE public.hub_permuta
  ADD COLUMN IF NOT EXISTS lado_chaves text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hub_permuta_lado_chaves_chk') THEN
    ALTER TABLE public.hub_permuta ADD CONSTRAINT hub_permuta_lado_chaves_chk
      CHECK (lado_chaves IS NULL OR lado_chaves IN ('a_receber','a_pagar'));
  END IF;
END $$;
-- defensivo/idempotente: se uma execução anterior deste arquivo criou a coluna com default/NOT NULL, desfaz.
ALTER TABLE public.hub_permuta ALTER COLUMN lado_chaves DROP DEFAULT;
ALTER TABLE public.hub_permuta ALTER COLUMN lado_chaves DROP NOT NULL;
COMMENT ON COLUMN public.hub_permuta.lado_chaves IS
  'Lado do saldo das chaves no financeiro da GE: a_receber (a empresa recebe o saldo na entrega) ou a_pagar (a '
  'empresa deve o saldo na entrega). Define em qual contas (receber/pagar) o título das chaves é gerado. '
  'Escolha EXPLÍCITA do usuário — nasce NULL e o sistema nunca adivinha o lado; gerar o título exige a escolha.';

-- ── 2) fn__permuta_saldo_chaves: saldo indexado do contrato (mesma conta do fn_permuta_extrato, SEM guarda) ───────────
-- Interno (prefixo fn__): o CHAMADOR guarda a empresa. Replica a matemática de unidades da fatia 4 do fn_permuta_extrato
-- (um único lugar de verdade conceitual). Para contrato sem índice devolve indexado=false (o chamador soma o nominal).
CREATE OR REPLACE FUNCTION public.fn__permuta_saldo_chaves(p_permuta_id uuid)
 RETURNS TABLE(indexado boolean, saldo_reais numeric, saldo_unidades numeric,
               numero_indice_vigente numeric, indice_nome text, reais_fixos_saldo numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  h public.hub_permuta%ROWTYPE;
  v_num_base numeric; v_num_vig numeric;
  v_un_principal numeric; v_un_aditivos numeric; v_un_contrato numeric;
  v_reais_fixos numeric; v_un_pagas numeric; v_reais_pagos_fixo numeric;
  v_reais_fixo_saldo numeric; v_saldo_un numeric; v_saldo_rs numeric;
BEGIN
  SELECT * INTO h FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF h.id IS NULL THEN RETURN; END IF;
  IF h.indice_reajuste IS NULL OR btrim(h.indice_reajuste) = '' THEN
    indexado := false; RETURN NEXT; RETURN;
  END IF;

  IF h.data_base IS NOT NULL THEN
    v_num_base := public.fn__permuta_indice_num(h.company_id, h.indice_reajuste, h.data_base);
  END IF;
  v_num_vig := public.fn__permuta_indice_num(h.company_id, h.indice_reajuste, current_date);
  v_un_principal := CASE WHEN COALESCE(v_num_base,0) > 0 THEN round(COALESCE(h.valor_permuta,0)/v_num_base, 6) END;

  SELECT
    COALESCE(sum(CASE WHEN a.tipo='indexado'
      THEN a.valor / NULLIF(public.fn__permuta_indice_num(h.company_id, COALESCE(a.indice, h.indice_reajuste), a.data_base),0)
      END), 0),
    COALESCE(sum(CASE WHEN a.tipo='fixo' THEN a.valor END), 0)
  INTO v_un_aditivos, v_reais_fixos
  FROM public.hub_permuta_aditivo a WHERE a.permuta_id = p_permuta_id AND a.deleted_at IS NULL;

  v_un_contrato := COALESCE(v_un_principal,0) + COALESCE(v_un_aditivos,0);

  SELECT
    COALESCE(sum(CASE WHEN ad.tipo = 'fixo' THEN NULL ELSE
           m.valor / NULLIF(public.fn__permuta_indice_num(h.company_id, h.indice_reajuste,
             CASE WHEN h.regra_cotacao='mes_anterior'
                  THEN (date_trunc('month', m.data) - interval '1 month')::date
                  ELSE m.data END), 0) END), 0),
    COALESCE(sum(CASE WHEN ad.tipo = 'fixo' THEN m.valor END), 0)
    INTO v_un_pagas, v_reais_pagos_fixo
  FROM public.hub_permuta_movimento m
  LEFT JOIN public.hub_permuta_aditivo ad ON ad.id = m.aditivo_id AND ad.deleted_at IS NULL
  WHERE m.permuta_id = p_permuta_id AND m.deleted_at IS NULL;

  v_reais_fixo_saldo := COALESCE(v_reais_fixos,0) - COALESCE(v_reais_pagos_fixo,0);
  v_saldo_un := round(v_un_contrato - COALESCE(v_un_pagas,0), 6);
  v_saldo_rs := CASE WHEN COALESCE(v_num_vig,0) > 0
                     THEN round(v_saldo_un * v_num_vig + v_reais_fixo_saldo, 2) END;

  indexado := true; saldo_reais := v_saldo_rs; saldo_unidades := v_saldo_un;
  numero_indice_vigente := v_num_vig; indice_nome := h.indice_reajuste; reais_fixos_saldo := v_reais_fixo_saldo;
  RETURN NEXT;
END $function$;
REVOKE ALL ON FUNCTION public.fn__permuta_saldo_chaves(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_saldo_chaves(uuid) TO authenticated, service_role;

-- ── 3) fn_permuta_chaves_lado_salvar: grava o lado (write, guarda por empresa) ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_chaves_lado_salvar(p_permuta_id uuid, p_lado text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  IF p_lado IS NULL OR p_lado NOT IN ('a_receber','a_pagar') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'lado_invalido');
  END IF;
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  UPDATE public.hub_permuta SET lado_chaves = p_lado, atualizado_em = now() WHERE id = p_permuta_id;
  RETURN jsonb_build_object('ok', true, 'lado', p_lado);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_chaves_lado_salvar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_chaves_lado_salvar(uuid, text) TO authenticated, service_role;

-- ── 4) fn_permuta_chaves_status: saldo das chaves + lado + título gerado + alerta 30/15/7 + ORIGEM do número (read) ────
CREATE OR REPLACE FUNCTION public.fn_permuta_chaves_status(p_permuta_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_lado text; v_prev_chaves date;
  v_saldo numeric; v_qtd integer; v_venc date; v_ref text;
  v_ix boolean; v_saldo_ix numeric; v_un_saldo numeric; v_num_vig numeric; v_indice text; v_fixo numeric;
  v_titulo_id uuid; v_titulo_status text; v_titulo_valor numeric; v_titulo_venc date;
  v_dias integer; v_alerta text; v_aberto boolean;
BEGIN
  SELECT company_id, lado_chaves, data_prevista_chaves
    INTO v_company, v_lado, v_prev_chaves
    FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  -- guarda por empresa (serviço/cron com auth.uid() nulo é liberado, como em fn__guarda_empresa)
  IF NOT (auth.uid() IS NULL OR public.is_admin() OR v_company IN (SELECT public.get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_empresa'); END IF;

  -- parcelas 'chaves' em aberto (nominal + vencimento mais próximo)
  SELECT COALESCE(sum(valor),0), COALESCE(count(*),0), min(vencimento)
    INTO v_saldo, v_qtd, v_venc
    FROM public.hub_permuta_parcela
   WHERE permuta_id = p_permuta_id AND deleted_at IS NULL AND tipo = 'chaves' AND NOT baixada;
  v_venc := COALESCE(v_venc, v_prev_chaves);

  -- contrato indexado → o saldo é o SALDO INDEXADO do extrato (unidades × índice vigente + fixos em aberto)
  SELECT indexado, saldo_reais, saldo_unidades, numero_indice_vigente, indice_nome, reais_fixos_saldo
    INTO v_ix, v_saldo_ix, v_un_saldo, v_num_vig, v_indice, v_fixo
    FROM public.fn__permuta_saldo_chaves(p_permuta_id);
  IF COALESCE(v_ix, false) THEN
    v_saldo := COALESCE(v_saldo_ix, 0);
  END IF;

  -- título já existente (só procura quando o lado foi escolhido)
  IF v_lado IS NOT NULL THEN
    v_ref := format('permuta:%s:chaves', p_permuta_id);
    IF v_lado = 'a_pagar' THEN
      SELECT id, status, valor, data_vencimento INTO v_titulo_id, v_titulo_status, v_titulo_valor, v_titulo_venc
        FROM public.erp_pagar
       WHERE company_id = v_company AND ref_externa_sistema = 'permuta_chaves' AND ref_externa_id = v_ref AND deleted_at IS NULL
       ORDER BY created_at DESC NULLS LAST LIMIT 1;
    ELSE
      SELECT id, status, valor, data_vencimento INTO v_titulo_id, v_titulo_status, v_titulo_valor, v_titulo_venc
        FROM public.erp_receber
       WHERE company_id = v_company AND ref_externa_sistema = 'permuta_chaves' AND ref_externa_id = v_ref AND deleted_at IS NULL
       ORDER BY created_at DESC NULLS LAST LIMIT 1;
    END IF;
  END IF;

  v_aberto := (v_titulo_status IS NOT NULL AND v_titulo_status IN ('aberto','vencido','agendado','previsto'));

  -- alerta derivado do vencimento do título (se gerado) ou da data das chaves
  v_dias := CASE WHEN COALESCE(v_titulo_venc, v_venc) IS NULL THEN NULL
                 ELSE (COALESCE(v_titulo_venc, v_venc) - CURRENT_DATE) END;
  v_alerta := CASE
    WHEN v_dias IS NULL THEN NULL
    WHEN v_dias < 0 THEN 'vencido'
    WHEN v_dias <= 7 THEN '7'
    WHEN v_dias <= 15 THEN '15'
    WHEN v_dias <= 30 THEN '30'
    ELSE NULL END;

  RETURN jsonb_build_object(
    'ok', true,
    'lado', v_lado,
    'saldo_chaves', v_saldo,
    'parcelas_chaves', v_qtd,
    'vencimento', v_venc,
    'indexado', COALESCE(v_ix, false),
    'indice_nome', v_indice,
    'saldo_unidades', v_un_saldo,
    'numero_indice_vigente', v_num_vig,
    'titulo_gerado', (v_titulo_id IS NOT NULL AND COALESCE(v_titulo_status,'') <> 'cancelado'),
    'titulo_id', v_titulo_id,
    'titulo_status', v_titulo_status,
    'titulo_valor', v_titulo_valor,
    'titulo_vencimento', v_titulo_venc,
    'titulo_aberto', v_aberto,
    'dias_para_vencer', v_dias,
    'alerta', v_alerta
  );
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_chaves_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_chaves_status(uuid) TO authenticated, service_role;

-- ── 5) fn_permuta_chaves_gerar_titulo: materializa o saldo das chaves como título na GE (write, idempotente) ──────────
-- Exige o LADO escolhido (nunca adivinha). Valor: indexado → saldo indexado do extrato; sem índice → nominal das chaves.
CREATE OR REPLACE FUNCTION public.fn_permuta_chaves_gerar_titulo(p_permuta_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_lado text; v_prev_chaves date; v_contratante text;
  v_unid_ed text; v_unid_num text;
  v_saldo numeric; v_venc date; v_ref text; v_desc text; v_comp date; v_obs text;
  v_ix boolean; v_saldo_ix numeric; v_un_saldo numeric; v_num_vig numeric; v_indice text;
  v_titulo_id uuid;
BEGIN
  SELECT company_id, lado_chaves, data_prevista_chaves, contratante, unidade_edificio, unidade_numero
    INTO v_company, v_lado, v_prev_chaves, v_contratante, v_unid_ed, v_unid_num
    FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  -- O sistema NUNCA adivinha o lado: sem a escolha, recusa com erro amigável.
  IF v_lado IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'lado_nao_definido',
      'mensagem', 'Escolha se o saldo das chaves é a pagar ou a receber antes de gerar o título.');
  END IF;

  -- vencimento = parcela das chaves em aberto mais próxima; fallback data_prevista_chaves
  SELECT min(vencimento) INTO v_venc
    FROM public.hub_permuta_parcela
   WHERE permuta_id = p_permuta_id AND deleted_at IS NULL AND tipo = 'chaves' AND NOT baixada;
  v_venc := COALESCE(v_venc, v_prev_chaves);

  -- valor do saldo: indexado → extrato; sem índice → nominal das parcelas das chaves
  SELECT indexado, saldo_reais, saldo_unidades, numero_indice_vigente, indice_nome
    INTO v_ix, v_saldo_ix, v_un_saldo, v_num_vig, v_indice
    FROM public.fn__permuta_saldo_chaves(p_permuta_id);
  IF COALESCE(v_ix, false) THEN
    IF v_saldo_ix IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'sem_indice_vigente',
        'mensagem', 'Não há número-índice vigente para calcular o saldo das chaves. Lance o índice do mês antes de gerar.');
    END IF;
    v_saldo := v_saldo_ix;
    v_obs := format('Saldo das chaves gerado em %s pelo índice %s: %s un × %s = %s.',
             to_char(now(), 'DD/MM/YYYY'), v_indice,
             to_char(v_un_saldo, 'FM999999990.000000'), to_char(v_num_vig, 'FM999999990.000000'),
             to_char(v_saldo, 'FM999G999G990D00'));
  ELSE
    SELECT COALESCE(sum(valor),0) INTO v_saldo
      FROM public.hub_permuta_parcela
     WHERE permuta_id = p_permuta_id AND deleted_at IS NULL AND tipo = 'chaves' AND NOT baixada;
    v_obs := format('Saldo das chaves (soma nominal das parcelas de chaves em aberto) gerado em %s: %s.',
             to_char(now(), 'DD/MM/YYYY'), to_char(v_saldo, 'FM999G999G990D00'));
  END IF;

  IF v_saldo IS NULL OR v_saldo <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_saldo_chaves');
  END IF;
  IF v_venc IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_vencimento_chaves');
  END IF;

  v_ref  := format('permuta:%s:chaves', p_permuta_id);
  v_comp := date_trunc('month', v_venc)::date;
  v_desc := 'Saldo das chaves — permuta '
            || COALESCE(NULLIF(btrim(v_unid_ed || ' ' || COALESCE(v_unid_num,'')), ''), 'imóvel')
            || COALESCE(' · ' || NULLIF(btrim(v_contratante),''), '');

  IF v_lado = 'a_pagar' THEN
    INSERT INTO public.erp_pagar (
      company_id, fornecedor_id, fornecedor_nome, descricao, categoria,
      valor, data_emissao, data_vencimento, data_competencia, status,
      observacoes, ref_externa_id, ref_externa_sistema
    ) VALUES (
      v_company, NULL, NULLIF(btrim(v_contratante),''), v_desc, 'Permuta',
      v_saldo, CURRENT_DATE, v_venc, v_comp, 'aberto',
      v_obs, v_ref, 'permuta_chaves'
    )
    ON CONFLICT (company_id, ref_externa_sistema, ref_externa_id) WHERE ref_externa_id IS NOT NULL
    DO NOTHING
    RETURNING id INTO v_titulo_id;
    IF v_titulo_id IS NULL THEN
      SELECT id INTO v_titulo_id FROM public.erp_pagar
        WHERE company_id = v_company AND ref_externa_sistema = 'permuta_chaves' AND ref_externa_id = v_ref;
      RETURN jsonb_build_object('ok', false, 'erro', 'titulo_ja_gerado', 'idempotente', true,
        'titulo_id', v_titulo_id, 'lado', v_lado);
    END IF;
  ELSE
    INSERT INTO public.erp_receber (
      company_id, cliente_id, cliente_nome, descricao, categoria,
      valor, data_emissao, data_vencimento, data_competencia, status,
      observacoes, ref_externa_id, ref_externa_sistema
    ) VALUES (
      v_company, NULL, NULLIF(btrim(v_contratante),''), v_desc, 'Permuta',
      v_saldo, CURRENT_DATE, v_venc, v_comp, 'aberto',
      v_obs, v_ref, 'permuta_chaves'
    )
    ON CONFLICT (company_id, ref_externa_sistema, ref_externa_id) WHERE ref_externa_id IS NOT NULL
    DO NOTHING
    RETURNING id INTO v_titulo_id;
    IF v_titulo_id IS NULL THEN
      SELECT id INTO v_titulo_id FROM public.erp_receber
        WHERE company_id = v_company AND ref_externa_sistema = 'permuta_chaves' AND ref_externa_id = v_ref;
      RETURN jsonb_build_object('ok', false, 'erro', 'titulo_ja_gerado', 'idempotente', true,
        'titulo_id', v_titulo_id, 'lado', v_lado);
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'titulo_id', v_titulo_id, 'lado', v_lado,
    'valor', v_saldo, 'vencimento', v_venc, 'indexado', COALESCE(v_ix,false),
    'saldo_unidades', v_un_saldo, 'numero_indice_vigente', v_num_vig, 'indice_nome', v_indice,
    'tabela', CASE WHEN v_lado='a_pagar' THEN 'erp_pagar' ELSE 'erp_receber' END);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_chaves_gerar_titulo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_chaves_gerar_titulo(uuid) TO authenticated, service_role;

-- ── 6) fn_permuta_chaves_atualizar_titulo: título acompanha o índice até a baixa (write) ─────────────────────────────
-- Recalcula o saldo indexado e ATUALIZA o valor do MESMO título em aberto (histórico do valor anterior em observacoes).
-- Título baixado/pago/cancelado NUNCA é alterado. Só faz sentido em contrato indexado.
CREATE OR REPLACE FUNCTION public.fn_permuta_chaves_atualizar_titulo(p_permuta_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_lado text; v_ref text;
  v_ix boolean; v_novo numeric; v_un_saldo numeric; v_num_vig numeric; v_indice text;
  v_titulo_id uuid; v_status text; v_valor_antigo numeric; v_hist text;
BEGIN
  SELECT company_id, lado_chaves INTO v_company, v_lado
    FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF v_lado IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'lado_nao_definido',
      'mensagem', 'Escolha o lado do saldo das chaves antes de atualizar o título.'); END IF;

  SELECT indexado, saldo_reais, saldo_unidades, numero_indice_vigente, indice_nome
    INTO v_ix, v_novo, v_un_saldo, v_num_vig, v_indice
    FROM public.fn__permuta_saldo_chaves(p_permuta_id);
  IF NOT COALESCE(v_ix, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'contrato_sem_indice',
      'mensagem', 'Este contrato não é indexado; o saldo não muda pelo índice.'); END IF;
  IF v_novo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_indice_vigente',
      'mensagem', 'Não há número-índice vigente para recalcular o saldo das chaves.'); END IF;

  v_ref := format('permuta:%s:chaves', p_permuta_id);
  IF v_lado = 'a_pagar' THEN
    SELECT id, status, valor INTO v_titulo_id, v_status, v_valor_antigo FROM public.erp_pagar
      WHERE company_id = v_company AND ref_externa_sistema = 'permuta_chaves' AND ref_externa_id = v_ref AND deleted_at IS NULL
      ORDER BY created_at DESC NULLS LAST LIMIT 1;
  ELSE
    SELECT id, status, valor INTO v_titulo_id, v_status, v_valor_antigo FROM public.erp_receber
      WHERE company_id = v_company AND ref_externa_sistema = 'permuta_chaves' AND ref_externa_id = v_ref AND deleted_at IS NULL
      ORDER BY created_at DESC NULLS LAST LIMIT 1;
  END IF;

  IF v_titulo_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_titulo',
      'mensagem', 'Gere o título das chaves antes de atualizá-lo pelo índice.'); END IF;
  IF v_status NOT IN ('aberto','vencido','agendado','previsto') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_baixado',
      'mensagem', 'O título já foi baixado/pago e não pode ser alterado.', 'titulo_id', v_titulo_id, 'status', v_status); END IF;

  v_hist := format(' | [%s] valor atualizado pelo índice %s: %s → %s (%s un × %s)',
            to_char(now(), 'DD/MM/YYYY'), v_indice,
            to_char(v_valor_antigo, 'FM999G999G990D00'), to_char(v_novo, 'FM999G999G990D00'),
            to_char(v_un_saldo, 'FM999999990.000000'), to_char(v_num_vig, 'FM999999990.000000'));

  IF v_lado = 'a_pagar' THEN
    UPDATE public.erp_pagar SET valor = v_novo, observacoes = COALESCE(observacoes,'') || v_hist, updated_at = now()
      WHERE id = v_titulo_id;
  ELSE
    UPDATE public.erp_receber SET valor = v_novo, observacoes = COALESCE(observacoes,'') || v_hist, updated_at = now()
      WHERE id = v_titulo_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'titulo_id', v_titulo_id, 'lado', v_lado,
    'valor_antigo', v_valor_antigo, 'valor', v_novo, 'indice_nome', v_indice,
    'saldo_unidades', v_un_saldo, 'numero_indice_vigente', v_num_vig);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_chaves_atualizar_titulo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_chaves_atualizar_titulo(uuid) TO authenticated, service_role;

-- ── 7) Ajuda "?" (RD-95) dos campos novos ────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.permutas.chaves.lado','/dashboard/gestao-empresarial/permutas','Chaves','Lado do saldo das chaves',
   'Escolha se, na entrega das chaves, o saldo é A RECEBER (a empresa recebe) ou A PAGAR (a empresa deve). Nasce em branco — o sistema não escolhe por você.',
   'Define em qual conta da GE o título das chaves nasce: contas a receber ou contas a pagar.',
   'Numa venda indexada ao CUB, o saldo na entrega é "a receber"; numa permuta em que a empresa entrega a unidade, é "a pagar".',
   'Gerar o título sem escolher o lado — o sistema recusa até você definir a pagar ou a receber.',
   'gestao_empresarial',300,2,'publicado'),
  ('ge.permutas.chaves.saldo','/dashboard/gestao-empresarial/permutas','Chaves','Saldo das chaves',
   'É calculado pelo sistema. Contrato indexado: unidades restantes × índice vigente (+ aditivos fixos em aberto). Contrato sem índice: soma das parcelas "chaves" em aberto.',
   'Mostra quanto ainda falta na entrega para virar um título no financeiro da GE, já corrigido pelo índice do contrato.',
   '342,6016 un × 1.301,724 (INCC-M) = R$ 445.972,74 de saldo na entrega.',
   'Digitar o saldo à mão — ele vem do extrato da permuta (unidades × índice) ou das parcelas das chaves.',
   'gestao_empresarial',310,2,'publicado'),
  ('ge.permutas.chaves.gerar','/dashboard/gestao-empresarial/permutas','Chaves','Gerar título na GE',
   'Cria, no financeiro da GE, o título do saldo das chaves (a pagar ou a receber, conforme o lado), com vencimento na data das chaves.',
   'Leva o saldo da entrega para contas a pagar/receber sem redigitar; o mesmo saldo nunca gera dois títulos.',
   'Ao definir a data das chaves, gerar o título para ele aparecer no fluxo de caixa.',
   'Clicar duas vezes esperando dois títulos — o sistema gera só um (idempotente).',
   'gestao_empresarial',320,2,'publicado'),
  ('ge.permutas.chaves.atualizar','/dashboard/gestao-empresarial/permutas','Chaves','Atualizar valor pelo índice',
   'Recalcula o saldo das chaves pelo índice vigente e atualiza o valor do título enquanto ele estiver em aberto.',
   'Mantém o título alinhado ao índice do contrato até a baixa; o valor anterior fica no histórico do título.',
   'Lançou o índice do mês → "Atualizar valor pelo índice" e o título passa de R$ 445.972,74 para o novo saldo.',
   'Tentar atualizar um título já pago — o sistema recusa; título baixado nunca muda.',
   'gestao_empresarial',325,1,'publicado'),
  ('ge.permutas.chaves.alerta','/dashboard/gestao-empresarial/permutas','Chaves','Alerta das chaves',
   'Aviso automático de proximidade do vencimento das chaves: 30, 15 e 7 dias antes, e quando já venceu.',
   'Ajuda a cobrar/pagar o saldo da entrega na hora certa, sem perder o prazo contratual.',
   'Faltando 15 dias, a tela destaca o saldo das chaves.',
   'Esperar o título vencer para só então agir — o alerta existe para antecipar.',
   'gestao_empresarial',330,2,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, versao = EXCLUDED.versao, status = EXCLUDED.status;
