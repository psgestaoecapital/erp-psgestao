-- GE › Financeiro › Permutas V2 — FATIA 8: SALDO DAS CHAVES VIRA TÍTULO NA GE (CEO 28/11, spec tag permutas).
-- Na entrega das chaves o saldo em aberto das parcelas do tipo 'chaves' vira UM título no financeiro da GE:
--   • a RECEBER (empresa recebe o saldo na entrega) ou a PAGAR (empresa deve o saldo na entrega), conforme o LADO
--     do contrato — escolha explícita (coluna hub_permuta.lado_chaves). O sistema NUNCA adivinha o lado.
--   • vencimento = a data da parcela das chaves (fallback: hub_permuta.data_prevista_chaves);
--   • o alerta "30/15/7 dias antes" é derivado do vencimento (fn_permuta_chaves_status) e também fica visível
--     naturalmente na própria tela de contas a pagar/receber da GE, onde o título passa a existir.
-- RD-26: evolui o modelo hub_permuta* (coluna + funções novas; não recria). RD-98: idempotente, nunca duplica título.
-- RD-38: auditado read-only — nenhuma permuta tem parcela 'chaves' hoje; prova por BEGIN/ROLLBACK no PR.
-- ADITIVA: 1 coluna NOT NULL com default seguro, 3 funções novas, RLS/guarda por empresa (fail-closed), REVOKE anon.
--
-- ## Base legal (RD-104)
-- A entrega das chaves é marco contratual da incorporação imobiliária (Lei 4.591/1964) e o saldo a liquidar nessa
-- data pode ser corrigido por índice setorial do contrato (Lei 10.931/2004, art. 46). Esta fatia apenas MATERIALIZA,
-- no financeiro, a obrigação/direito já pactuado no contrato de permuta (um título a pagar ou a receber com o
-- vencimento das chaves); não cria obrigação tributária nem lançamento fiscal próprio. Confirmar com o
-- contador/jurídico antes do merge.

-- ── 1) Lado do saldo das chaves (a_receber | a_pagar) — escolha explícita, nunca adivinhada ──────────────────────────
ALTER TABLE public.hub_permuta
  ADD COLUMN IF NOT EXISTS lado_chaves text NOT NULL DEFAULT 'a_receber'
    CHECK (lado_chaves IN ('a_receber','a_pagar'));
COMMENT ON COLUMN public.hub_permuta.lado_chaves IS
  'Lado do saldo das chaves no financeiro da GE: a_receber (a empresa recebe o saldo na entrega) ou a_pagar (a '
  'empresa deve o saldo na entrega). Define em qual contas (receber/pagar) o título das chaves é gerado. '
  'Escolha explícita do usuário — o sistema nunca adivinha o lado.';

-- ── 2) fn_permuta_chaves_lado_salvar: grava o lado (write, guarda por empresa) ───────────────────────────────────────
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

-- ── 3) fn_permuta_chaves_status: saldo das chaves + lado + título já gerado + alerta 30/15/7 (read) ───────────────────
-- Saldo = soma das parcelas tipo 'chaves' em aberto (não baixadas, não excluídas). Vencimento = o mais próximo
-- dessas parcelas; fallback data_prevista_chaves. Alerta: vencido / 7 / 15 / 30 dias antes / null.
CREATE OR REPLACE FUNCTION public.fn_permuta_chaves_status(p_permuta_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_lado text; v_prev_chaves date;
  v_saldo numeric; v_qtd integer; v_venc date; v_ref text;
  v_titulo_id uuid; v_titulo_status text; v_titulo_valor numeric; v_titulo_venc date;
  v_dias integer; v_alerta text;
BEGIN
  SELECT company_id, lado_chaves, data_prevista_chaves
    INTO v_company, v_lado, v_prev_chaves
    FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  IF NOT (public.is_admin() OR v_company IN (SELECT public.get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_empresa'); END IF;

  SELECT COALESCE(sum(valor),0), COALESCE(count(*),0), min(vencimento)
    INTO v_saldo, v_qtd, v_venc
    FROM public.hub_permuta_parcela
   WHERE permuta_id = p_permuta_id AND deleted_at IS NULL AND tipo = 'chaves' AND NOT baixada;
  v_venc := COALESCE(v_venc, v_prev_chaves);

  v_ref := format('permuta:%s:chaves', p_permuta_id);
  IF v_lado = 'a_pagar' THEN
    SELECT id, status, valor, data_vencimento INTO v_titulo_id, v_titulo_status, v_titulo_valor, v_titulo_venc
      FROM public.erp_pagar
     WHERE company_id = v_company AND ref_externa_sistema = 'permuta_chaves' AND ref_externa_id = v_ref
     ORDER BY created_at DESC NULLS LAST LIMIT 1;
  ELSE
    SELECT id, status, valor, data_vencimento INTO v_titulo_id, v_titulo_status, v_titulo_valor, v_titulo_venc
      FROM public.erp_receber
     WHERE company_id = v_company AND ref_externa_sistema = 'permuta_chaves' AND ref_externa_id = v_ref
     ORDER BY created_at DESC NULLS LAST LIMIT 1;
  END IF;

  -- alerta derivado do vencimento do título (se gerado) ou da parcela das chaves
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
    'titulo_gerado', (v_titulo_id IS NOT NULL AND COALESCE(v_titulo_status,'') <> 'cancelado'),
    'titulo_id', v_titulo_id,
    'titulo_status', v_titulo_status,
    'titulo_valor', v_titulo_valor,
    'titulo_vencimento', v_titulo_venc,
    'dias_para_vencer', v_dias,
    'alerta', v_alerta
  );
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_chaves_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_chaves_status(uuid) TO authenticated, service_role;

-- ── 4) fn_permuta_chaves_gerar_titulo: materializa o saldo das chaves como título na GE (write, idempotente) ──────────
-- Idempotência: ref_externa_sistema='permuta_chaves' + ref_externa_id='permuta:<id>:chaves' + unique parcial
-- (company_id, ref_externa_sistema, ref_externa_id). Um título por permuta; nunca duplica (ON CONFLICT DO NOTHING).
CREATE OR REPLACE FUNCTION public.fn_permuta_chaves_gerar_titulo(p_permuta_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_lado text; v_prev_chaves date; v_contratante text;
  v_unid_ed text; v_unid_num text;
  v_saldo numeric; v_venc date; v_ref text; v_desc text; v_comp date;
  v_titulo_id uuid;
BEGIN
  SELECT company_id, lado_chaves, data_prevista_chaves, contratante, unidade_edificio, unidade_numero
    INTO v_company, v_lado, v_prev_chaves, v_contratante, v_unid_ed, v_unid_num
    FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  SELECT COALESCE(sum(valor),0), min(vencimento)
    INTO v_saldo, v_venc
    FROM public.hub_permuta_parcela
   WHERE permuta_id = p_permuta_id AND deleted_at IS NULL AND tipo = 'chaves' AND NOT baixada;
  v_venc := COALESCE(v_venc, v_prev_chaves);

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
      ref_externa_id, ref_externa_sistema
    ) VALUES (
      v_company, NULL, NULLIF(btrim(v_contratante),''), v_desc, 'Permuta',
      v_saldo, CURRENT_DATE, v_venc, v_comp, 'aberto',
      v_ref, 'permuta_chaves'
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
      ref_externa_id, ref_externa_sistema
    ) VALUES (
      v_company, NULL, NULLIF(btrim(v_contratante),''), v_desc, 'Permuta',
      v_saldo, CURRENT_DATE, v_venc, v_comp, 'aberto',
      v_ref, 'permuta_chaves'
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
    'valor', v_saldo, 'vencimento', v_venc, 'tabela', CASE WHEN v_lado='a_pagar' THEN 'erp_pagar' ELSE 'erp_receber' END);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_chaves_gerar_titulo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_chaves_gerar_titulo(uuid) TO authenticated, service_role;

-- ── 5) Ajuda "?" (RD-95) dos campos novos ────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.permutas.chaves.lado','/dashboard/gestao-empresarial/permutas','Chaves','Lado do saldo das chaves',
   'Escolha se, na entrega das chaves, o saldo é A RECEBER (a empresa recebe) ou A PAGAR (a empresa deve).',
   'Define em qual conta da GE o título das chaves nasce: contas a receber ou contas a pagar.',
   'Numa venda indexada ao CUB, o saldo na entrega é "a receber"; numa permuta em que a empresa entrega a unidade, é "a pagar".',
   'Deixar no lado errado e gerar o título na conta trocada (receber no lugar de pagar).',
   'gestao_empresarial',300,1,'publicado'),
  ('ge.permutas.chaves.saldo','/dashboard/gestao-empresarial/permutas','Chaves','Saldo das chaves',
   'É calculado pelo sistema: a soma das parcelas do tipo "chaves" ainda em aberto (não baixadas).',
   'Mostra quanto ainda falta na entrega para virar um título no financeiro da GE.',
   'R$ 445.972,74 de saldo na entrega.',
   'Digitar o saldo à mão — ele vem das parcelas das chaves do cronograma.',
   'gestao_empresarial',310,1,'publicado'),
  ('ge.permutas.chaves.gerar','/dashboard/gestao-empresarial/permutas','Chaves','Gerar título na GE',
   'Cria, no financeiro da GE, o título do saldo das chaves (a pagar ou a receber, conforme o lado), com vencimento na data das chaves.',
   'Leva o saldo da entrega para contas a pagar/receber sem redigitar; o mesmo saldo nunca gera dois títulos.',
   'Ao definir a data das chaves, gerar o título para ele aparecer no fluxo de caixa.',
   'Clicar duas vezes esperando dois títulos — o sistema gera só um (idempotente).',
   'gestao_empresarial',320,1,'publicado'),
  ('ge.permutas.chaves.alerta','/dashboard/gestao-empresarial/permutas','Chaves','Alerta das chaves',
   'Aviso automático de proximidade do vencimento das chaves: 30, 15 e 7 dias antes, e quando já venceu.',
   'Ajuda a cobrar/pagar o saldo da entrega na hora certa, sem perder o prazo contratual.',
   'Faltando 15 dias, a tela destaca o saldo das chaves.',
   'Esperar o título vencer para só então agir — o alerta existe para antecipar.',
   'gestao_empresarial',330,1,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, versao = EXCLUDED.versao, status = EXCLUDED.status;
