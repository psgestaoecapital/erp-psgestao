-- ============================================================================
-- Receita "Antecipada" — marcar, conciliar sem dar baixa, liquidar sem duplicar caixa
-- Pedido da sócia Jordana, para TODAS as empresas. NÚCLEO FINANCEIRO (conciliação, baixa,
-- fluxo de caixa). Sem uso (nenhum título marcado), nada muda em nenhuma empresa:
--   • os campos/tabela novos nascem vazios/false;
--   • o gatilho de baixa só muda de comportamento quando existe antecipação do título;
--   • os leitores de caixa só filtram linhas que só existem quando há antecipação.
--
-- Modelo (decisão da sócia): a antecipação NÃO cria baixa no título. O dinheiro que entra é o
-- CRÉDITO do extrato conciliado como antecipação (conciliacao_movimento, match_origem='antecipacao'),
-- e é ele que conta no realizado/saldo. A liquidação posterior (cliente paga) gera baixa com
-- sem_caixa=true (ignorada pelo caixa), e o título vira 'pago' normalmente.
--
-- Aditiva e idempotente. Faixa de segundos 20 (Jordana).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- (1) Modelo de dados
-- ----------------------------------------------------------------------------
ALTER TABLE public.erp_receber
  ADD COLUMN IF NOT EXISTS antecipado    boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS antecipado_em date;
COMMENT ON COLUMN public.erp_receber.antecipado IS
  'Marca de recebível antecipado no banco. NÃO é status: o título segue aberto/vencido/pago e na inadimplência.';

-- baixa: sem_caixa = baixa que NÃO entra no caixa (a liquidação de um título já recebido por antecipação).
ALTER TABLE public.erp_receber_baixa
  ADD COLUMN IF NOT EXISTS sem_caixa boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.erp_receber_baixa.sem_caixa IS
  'true = baixa que não é entrada de caixa (liquidação de título já antecipado). Os leitores de realizado/saldo a ignoram.';

-- origem_baixa do título: acrescenta liquidacao_antecipada (aditivo, idempotente)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.erp_receber'::regclass AND contype='c'
             AND pg_get_constraintdef(oid) ILIKE '%origem_baixa%'
             AND pg_get_constraintdef(oid) NOT ILIKE '%liquidacao_antecipada%') THEN
    ALTER TABLE public.erp_receber DROP CONSTRAINT IF EXISTS erp_receber_origem_baixa_check;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.erp_receber'::regclass AND contype='c'
                 AND conname='erp_receber_origem_baixa_check') THEN
    ALTER TABLE public.erp_receber ADD CONSTRAINT erp_receber_origem_baixa_check
      CHECK (origem_baixa IS NULL OR origem_baixa = ANY (ARRAY[
        'retorno_cnab','conciliacao','manual','permuta','dinheiro','boleto','importacao','liquidacao_antecipada']::text[]));
  END IF;
END$$;

-- Tabela da antecipação (1 por título vivo). RLS por empresa, REVOKE anon, sem exclusão física.
CREATE TABLE IF NOT EXISTS public.erp_receber_antecipacao (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL,
  receber_id        uuid NOT NULL REFERENCES public.erp_receber(id) ON DELETE CASCADE,
  valor_titulo      numeric NOT NULL,
  valor_recebido    numeric,
  taxa              numeric,
  data_antecipacao  date,
  conta_bancaria_id uuid,
  movimento_banco_id uuid,
  status            text NOT NULL DEFAULT 'marcada'
                      CHECK (status IN ('marcada','conciliada','liquidada','cancelada')),
  observacao        text,
  criado_por        uuid,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  atualizado_por    uuid,
  atualizado_em     timestamptz NOT NULL DEFAULT now()
);
-- um registro ATIVO (não cancelado) por título
CREATE UNIQUE INDEX IF NOT EXISTS uq_receber_antecipacao_ativa
  ON public.erp_receber_antecipacao (receber_id) WHERE status <> 'cancelada';
CREATE INDEX IF NOT EXISTS idx_receber_antecipacao_company ON public.erp_receber_antecipacao (company_id);
CREATE INDEX IF NOT EXISTS idx_receber_antecipacao_status  ON public.erp_receber_antecipacao (status);
CREATE INDEX IF NOT EXISTS idx_receber_antecipacao_mov     ON public.erp_receber_antecipacao (movimento_banco_id);

ALTER TABLE public.erp_receber_antecipacao ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='erp_receber_antecipacao' AND policyname='receber_antecipacao_rls') THEN
    CREATE POLICY receber_antecipacao_rls ON public.erp_receber_antecipacao
      FOR ALL USING (company_id IN (SELECT get_user_company_ids()) OR is_admin())
              WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());
  END IF;
END$$;
REVOKE ALL ON public.erp_receber_antecipacao FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.erp_receber_antecipacao TO authenticated;
GRANT ALL ON public.erp_receber_antecipacao TO service_role;

-- índice para os leitores de caixa cruzarem título × baixa sem_caixa / antecipação conciliada rapidamente
CREATE INDEX IF NOT EXISTS idx_receber_baixa_sem_caixa ON public.erp_receber_baixa (receber_id) WHERE sem_caixa;

-- ----------------------------------------------------------------------------
-- (2) Marcar / desmarcar antecipado (tela de receitas; borderô = vários de uma vez)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_receber_antecipar_marcar(
  p_company_id uuid, p_receber_ids uuid[], p_data date DEFAULT NULL,
  p_conta_bancaria_id uuid DEFAULT NULL, p_obs text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_r record; v_ok int := 0; v_erros jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_receber_ids IS NULL THEN RETURN jsonb_build_object('ok', true, 'marcados', 0, 'erros', '[]'::jsonb); END IF;
  FOREACH v_id IN ARRAY p_receber_ids LOOP
    SELECT * INTO v_r FROM erp_receber WHERE id = v_id AND company_id = p_company_id AND deleted_at IS NULL;
    IF NOT FOUND THEN v_erros := v_erros || jsonb_build_object('id', v_id, 'erro', 'título não encontrado'); CONTINUE; END IF;
    IF v_r.status NOT IN ('aberto','vencido') THEN
      v_erros := v_erros || jsonb_build_object('id', v_id, 'erro', 'só título aberto ou vencido pode ser antecipado'); CONTINUE; END IF;
    IF COALESCE(v_r.valor_pago,0) > 0 OR v_r.status = 'cancelado' THEN
      v_erros := v_erros || jsonb_build_object('id', v_id, 'erro', 'título com baixa ou cancelado não pode ser antecipado'); CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM erp_receber_antecipacao a WHERE a.receber_id = v_id AND a.status <> 'cancelada') THEN
      v_ok := v_ok + 1; CONTINUE;  -- idempotente: já marcado/conciliado
    END IF;
    INSERT INTO erp_receber_antecipacao (company_id, receber_id, valor_titulo, data_antecipacao, conta_bancaria_id, status, observacao, criado_por, atualizado_por)
      VALUES (p_company_id, v_id, v_r.valor, p_data, p_conta_bancaria_id, 'marcada', nullif(btrim(coalesce(p_obs,'')),''), auth.uid(), auth.uid());
    UPDATE erp_receber SET antecipado = true, antecipado_em = COALESCE(p_data, CURRENT_DATE), updated_at = now() WHERE id = v_id;
    v_ok := v_ok + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'marcados', v_ok, 'erros', v_erros);
END $function$;
REVOKE ALL ON FUNCTION public.fn_receber_antecipar_marcar(uuid, uuid[], date, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_receber_antecipar_marcar(uuid, uuid[], date, uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_receber_antecipar_desmarcar(p_company_id uuid, p_receber_ids uuid[])
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_st text; v_ok int := 0; v_erros jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_receber_ids IS NULL THEN RETURN jsonb_build_object('ok', true, 'desmarcados', 0, 'erros', '[]'::jsonb); END IF;
  FOREACH v_id IN ARRAY p_receber_ids LOOP
    SELECT status INTO v_st FROM erp_receber_antecipacao WHERE receber_id = v_id AND company_id = p_company_id AND status <> 'cancelada'
      ORDER BY criado_em DESC LIMIT 1;
    IF v_st IS NULL THEN v_ok := v_ok + 1; CONTINUE; END IF;  -- idempotente
    IF v_st <> 'marcada' THEN
      v_erros := v_erros || jsonb_build_object('id', v_id, 'erro', 'antecipação já '||v_st||' — desfaça a conciliação primeiro'); CONTINUE; END IF;
    UPDATE erp_receber_antecipacao SET status = 'cancelada', atualizado_por = auth.uid(), atualizado_em = now()
      WHERE receber_id = v_id AND company_id = p_company_id AND status = 'marcada';
    UPDATE erp_receber SET antecipado = false, antecipado_em = NULL, updated_at = now() WHERE id = v_id AND company_id = p_company_id;
    v_ok := v_ok + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'desmarcados', v_ok, 'erros', v_erros);
END $function$;
REVOKE ALL ON FUNCTION public.fn_receber_antecipar_desmarcar(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_receber_antecipar_desmarcar(uuid, uuid[]) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- (3) Conciliar como antecipação — NÃO altera título, NÃO cria baixa (decisão da sócia)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_conciliacao_fechar_antecipacao(
  p_movimento_id uuid, p_operador_id uuid DEFAULT NULL, p_tolerancia numeric DEFAULT 0.05, p_ajustes jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_mov record; v_soma numeric; v_sum_desc numeric := 0; v_efetivo numeric;
  v_conta uuid; v_vin record; v_aj jsonb; v_lid uuid; v_desc numeric; v_vv numeric; v_qtd int := 0;
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
BEGIN
  SELECT * INTO v_mov FROM conciliacao_movimento WHERE id = p_movimento_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'movimento nao encontrado'); END IF;
  IF NOT (v_interno OR auth.role()='service_role' OR v_mov.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode='42501';
  END IF;
  IF v_mov.status = 'conciliado' THEN RETURN jsonb_build_object('ok', true, 'conciliado', true, 'ja', true, 'valor', v_mov.valor); END IF;
  IF v_mov.valor <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'A antecipação concilia um CRÉDITO (entrada) do extrato.'); END IF;
  SELECT conta_bancaria_id INTO v_conta FROM conciliacao_lote WHERE id = v_mov.lote_id;
  SELECT coalesce(sum(valor_vinculado),0) INTO v_soma FROM conciliacao_vinculo WHERE movimento_id = p_movimento_id;
  IF v_soma = 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'nenhuma conta vinculada'); END IF;

  -- todos os vínculos têm de ser títulos a receber MARCADOS como antecipados (status 'marcada')
  FOR v_vin IN SELECT * FROM conciliacao_vinculo WHERE movimento_id = p_movimento_id LOOP
    IF v_vin.lancamento_tabela <> 'erp_receber' THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'A antecipação só vale para títulos a receber.'); END IF;
    IF NOT EXISTS (SELECT 1 FROM erp_receber_antecipacao a WHERE a.receber_id = v_vin.lancamento_id AND a.status = 'marcada') THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Há título nesta conciliação que não está marcado como antecipado (ou já conciliado).',
        'lancamento_id', v_vin.lancamento_id); END IF;
  END LOOP;

  -- valida ajustes (o "desconto" de cada título é a TAXA de antecipação)
  FOR v_aj IN SELECT * FROM jsonb_array_elements(coalesce(p_ajustes,'[]'::jsonb)) LOOP
    v_lid := nullif(v_aj->>'lancamento_id','')::uuid; v_desc := round(coalesce((v_aj->>'desconto')::numeric,0), 2);
    IF v_lid IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'ajuste_invalido'); END IF;
    IF v_desc < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'ajuste_negativo', 'msg', 'A taxa não pode ser negativa.'); END IF;
    SELECT valor_vinculado INTO v_vv FROM conciliacao_vinculo WHERE movimento_id=p_movimento_id AND lancamento_tabela='erp_receber' AND lancamento_id=v_lid;
    IF v_vv IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'titulo_nao_vinculado', 'lancamento_id', v_lid); END IF;
    IF v_desc > v_vv + 0.0001 THEN RETURN jsonb_build_object('ok', false, 'erro', 'desconto_maior_que_titulo', 'lancamento_id', v_lid,
      'msg', 'A taxa não pode ser maior que o valor do título.'); END IF;
    v_sum_desc := round(v_sum_desc + v_desc, 2);
  END LOOP;

  -- fecha só se |crédito| = Σ(títulos) − Σ(taxa), dentro da tolerância
  v_efetivo := round(v_soma - v_sum_desc, 2);
  IF abs(abs(v_mov.valor) - v_efetivo) > p_tolerancia THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'soma nao fecha com o crédito',
      'valor_movimento', v_mov.valor, 'soma_titulos', v_soma, 'taxa', v_sum_desc,
      'saldo', round(abs(v_mov.valor) - v_efetivo, 2)); END IF;

  -- grava a antecipação de cada título (taxa, valor_recebido); LIGA o título ao movimento.
  -- NÃO toca em desconto/valor_pago/status do título e NÃO cria baixa.
  FOR v_vin IN SELECT * FROM conciliacao_vinculo WHERE movimento_id = p_movimento_id LOOP
    v_desc := round(coalesce((SELECT (e->>'desconto')::numeric FROM jsonb_array_elements(coalesce(p_ajustes,'[]'::jsonb)) e
                              WHERE (e->>'lancamento_id')::uuid = v_vin.lancamento_id LIMIT 1), 0), 2);
    UPDATE erp_receber_antecipacao a
       SET status='conciliada', taxa=v_desc, valor_recebido=round(a.valor_titulo - v_desc, 2),
           data_antecipacao=COALESCE(a.data_antecipacao, v_mov.data_transacao),
           conta_bancaria_id=COALESCE(a.conta_bancaria_id, v_conta), movimento_banco_id=p_movimento_id,
           atualizado_por=auth.uid(), atualizado_em=now()
     WHERE a.receber_id = v_vin.lancamento_id AND a.status='marcada';
    UPDATE erp_receber SET conciliado=true, movimento_banco_id=p_movimento_id,
           conta_bancaria_id=COALESCE(conta_bancaria_id, v_conta), updated_at=now()
     WHERE id = v_vin.lancamento_id;
    v_qtd := v_qtd + 1;
  END LOOP;

  UPDATE conciliacao_movimento SET status='conciliado', match_origem='antecipacao',
    match_aplicado_em=now(), match_aplicado_por=COALESCE(auth.uid(), p_operador_id) WHERE id = p_movimento_id;

  RETURN jsonb_build_object('ok', true, 'conciliado', true, 'antecipacao', true, 'qtd', v_qtd,
    'valor', v_mov.valor, 'taxa_total', v_sum_desc, 'soma_titulos', v_soma);
END $function$;
REVOKE ALL ON FUNCTION public.fn_conciliacao_fechar_antecipacao(uuid, uuid, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_fechar_antecipacao(uuid, uuid, numeric, jsonb) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- (4) Desfazer: desvincular reconhece a antecipação conciliada e a volta para 'marcada'
--     (mantém o conserto da #7392: limpar TODOS os vínculos do movimento).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_conciliacao_desvincular(p_lancamento_id uuid, p_tipo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_tipo   text := lower(regexp_replace(coalesce(p_tipo, ''), '^erp_', ''));
  v_tabela text;
  v_mov_count int := 0; v_vin_count int := 0; v_vin_1x1 int := 0;
  v_movs_agrup uuid[] := '{}'; v_movs_1x1 uuid[] := '{}';
  v_tit_pagar uuid[] := '{}'; v_tit_receber uuid[] := '{}';
  v_agrup_liberados int := 0; v_transf_del int := 0;
BEGIN
  IF v_tipo NOT IN ('pagar','receber','transferencia') THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'tipo_invalido', 'tipo_recebido', p_tipo);
  END IF;

  IF v_tipo = 'transferencia' THEN
    UPDATE public.conciliacao_movimento
       SET status = 'pendente', lancamento_tabela = NULL, lancamento_id = NULL, match_score = NULL,
           match_origem = NULL, match_aplicado_em = NULL, match_aplicado_por = NULL, updated_at = now()
     WHERE lancamento_id = p_lancamento_id AND lancamento_tabela = 'erp_transferencia'
       AND company_id IN (SELECT get_user_company_ids());
    GET DIAGNOSTICS v_mov_count = ROW_COUNT;
    DELETE FROM public.erp_transferencia WHERE id = p_lancamento_id AND company_id IN (SELECT get_user_company_ids());
    GET DIAGNOSTICS v_transf_del = ROW_COUNT;
    IF v_mov_count = 0 AND v_transf_del = 0 THEN
      RETURN jsonb_build_object('sucesso', false, 'erro', 'nenhum_movimento_encontrado', 'lancamento_id', p_lancamento_id, 'tipo', v_tipo); END IF;
    RETURN jsonb_build_object('sucesso', true, 'movimentos_resetados', v_mov_count, 'transferencias_removidas', v_transf_del,
                              'lancamento_id', p_lancamento_id, 'tipo', v_tipo);
  END IF;

  v_tabela := 'erp_' || v_tipo;

  WITH m_reset AS (
    UPDATE public.conciliacao_movimento
       SET status='pendente', lancamento_tabela=NULL, lancamento_id=NULL, match_score=NULL,
           match_origem=NULL, match_aplicado_em=NULL, match_aplicado_por=NULL, updated_at=now()
     WHERE lancamento_id = p_lancamento_id AND lancamento_tabela = v_tabela AND company_id IN (SELECT get_user_company_ids())
    RETURNING id
  )
  SELECT count(*), COALESCE(array_agg(id), '{}') INTO v_mov_count, v_movs_1x1 FROM m_reset;

  IF v_tipo = 'pagar' THEN
    UPDATE public.erp_pagar SET conciliado=false, movimento_banco_id=NULL, updated_at=now()
     WHERE id = p_lancamento_id AND company_id IN (SELECT get_user_company_ids());
  ELSE
    UPDATE public.erp_receber SET conciliado=false, movimento_banco_id=NULL, updated_at=now()
     WHERE id = p_lancamento_id AND company_id IN (SELECT get_user_company_ids());
  END IF;

  IF array_length(v_movs_1x1, 1) IS NOT NULL THEN
    WITH apagados_1x1 AS (
      DELETE FROM public.conciliacao_vinculo WHERE movimento_id = ANY (v_movs_1x1) AND company_id IN (SELECT get_user_company_ids())
      RETURNING lancamento_tabela, lancamento_id
    )
    SELECT count(*),
           COALESCE(array_agg(DISTINCT lancamento_id) FILTER (WHERE lancamento_tabela = 'erp_pagar'),   '{}'),
           COALESCE(array_agg(DISTINCT lancamento_id) FILTER (WHERE lancamento_tabela = 'erp_receber'), '{}')
      INTO v_vin_1x1, v_tit_pagar, v_tit_receber FROM apagados_1x1;
    IF array_length(v_tit_pagar, 1) IS NOT NULL THEN
      UPDATE public.erp_pagar p SET conciliado=false, movimento_banco_id=NULL, updated_at=now()
       WHERE p.id = ANY (v_tit_pagar) AND p.company_id IN (SELECT get_user_company_ids())
         AND NOT EXISTS (SELECT 1 FROM public.conciliacao_vinculo v WHERE v.lancamento_id=p.id AND v.lancamento_tabela='erp_pagar'
                          AND v.company_id IN (SELECT get_user_company_ids()));
    END IF;
    IF array_length(v_tit_receber, 1) IS NOT NULL THEN
      UPDATE public.erp_receber r SET conciliado=false, movimento_banco_id=NULL, updated_at=now()
       WHERE r.id = ANY (v_tit_receber) AND r.company_id IN (SELECT get_user_company_ids())
         AND NOT EXISTS (SELECT 1 FROM public.conciliacao_vinculo v WHERE v.lancamento_id=r.id AND v.lancamento_tabela='erp_receber'
                          AND v.company_id IN (SELECT get_user_company_ids()));
    END IF;
  END IF;

  WITH apagados AS (
    DELETE FROM public.conciliacao_vinculo WHERE lancamento_id = p_lancamento_id AND lancamento_tabela = v_tabela
       AND company_id IN (SELECT get_user_company_ids())
    RETURNING movimento_id
  )
  SELECT count(*), COALESCE(array_agg(DISTINCT movimento_id), '{}') INTO v_vin_count, v_movs_agrup FROM apagados;

  UPDATE public.conciliacao_movimento m
     SET status='pendente', lancamento_tabela=NULL, lancamento_id=NULL,
         match_score=NULL, match_origem=NULL, match_aplicado_em=NULL, match_aplicado_por=NULL, updated_at=now()
   WHERE m.id = ANY (v_movs_agrup) AND m.status='conciliado' AND m.lancamento_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.conciliacao_vinculo v WHERE v.movimento_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.erp_pagar_baixa   b WHERE b.movimento_banco_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.erp_receber_baixa b WHERE b.movimento_banco_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.erp_pagar   p WHERE p.movimento_banco_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.erp_receber r WHERE r.movimento_banco_id = m.id);
  GET DIAGNOSTICS v_agrup_liberados = ROW_COUNT;

  -- SPEC receita antecipada: títulos a receber reabertos que tinham antecipação CONCILIADA voltam para 'marcada'
  IF v_tipo = 'receber' THEN
    UPDATE public.erp_receber_antecipacao a
       SET status='marcada', movimento_banco_id=NULL, valor_recebido=NULL, taxa=NULL, atualizado_por=auth.uid(), atualizado_em=now()
     WHERE a.status='conciliada' AND a.company_id IN (SELECT get_user_company_ids())
       AND (a.receber_id = p_lancamento_id OR a.receber_id = ANY (v_tit_receber));
  END IF;

  IF v_mov_count = 0 AND v_vin_count = 0 AND v_vin_1x1 = 0 THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'nenhum_movimento_encontrado', 'lancamento_id', p_lancamento_id, 'tipo', v_tipo); END IF;

  RETURN jsonb_build_object('sucesso', true, 'movimentos_resetados', v_mov_count,
                            'vinculos_removidos', v_vin_count + v_vin_1x1, 'agrupados_liberados', v_agrup_liberados,
                            'lancamento_id', p_lancamento_id, 'tipo', v_tipo);
END $function$;
REVOKE ALL ON FUNCTION public.fn_conciliacao_desvincular(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_desvincular(uuid, text) TO authenticated, service_role;

-- desvincular o MOVIMENTO inteiro (via "Desfazer antecipação" ou desfazer de agrupado)
CREATE OR REPLACE FUNCTION public.fn_conciliacao_desvincular_movimento(p_movimento_id uuid, p_operador_id uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_mov RECORD; v_vin RECORD; v_rest RECORD;
  v_reabertos int := 0; v_com_ajuste int := 0; v_ajuste_ids jsonb := '[]'::jsonb;
  v_receber uuid[] := '{}'; v_pagar uuid[] := '{}'; v_antec int := 0;
BEGIN
  SELECT * INTO v_mov FROM public.conciliacao_movimento WHERE id = p_movimento_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('sucesso', false, 'erro', 'movimento_nao_encontrado'); END IF;
  IF NOT (v_mov.company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'sem_acesso'); END IF;

  IF NOT EXISTS (SELECT 1 FROM public.conciliacao_vinculo WHERE movimento_id = p_movimento_id) THEN
    IF v_mov.status = 'conciliado' AND v_mov.lancamento_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.erp_pagar_baixa   b WHERE b.movimento_banco_id = p_movimento_id)
       AND NOT EXISTS (SELECT 1 FROM public.erp_receber_baixa b WHERE b.movimento_banco_id = p_movimento_id)
       AND NOT EXISTS (SELECT 1 FROM public.erp_pagar   p WHERE p.movimento_banco_id = p_movimento_id)
       AND NOT EXISTS (SELECT 1 FROM public.erp_receber r WHERE r.movimento_banco_id = p_movimento_id)
    THEN
      UPDATE public.conciliacao_movimento SET status='pendente', lancamento_tabela=NULL, lancamento_id=NULL,
             match_score=NULL, match_origem=NULL, match_aplicado_em=NULL, match_aplicado_por=NULL, updated_at=now()
       WHERE id = p_movimento_id;
      RETURN jsonb_build_object('sucesso', true, 'movimento_id', p_movimento_id, 'titulos_reabertos', 0,
        'titulos_com_ajuste', 0, 'titulos_com_ajuste_ids', '[]'::jsonb, 'liberado_sem_vinculo', true, 'aviso', NULL);
    END IF;
    IF v_mov.lancamento_id IS NULL AND v_mov.status = 'conciliado' THEN
      RETURN jsonb_build_object('sucesso', false, 'erro', 'baixa_ligada_sem_vinculo',
        'msg', 'Este movimento tem pagamento (baixa) ligado a ele, mas nenhum título na fatura. Desfaça o pagamento pelo histórico do título e tente de novo.'); END IF;
    RETURN jsonb_build_object('sucesso', false, 'erro', 'sem_vinculos',
      'msg', 'Movimento sem vínculos agrupados. Para vínculo 1:1 use a desvinculação normal.');
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _desv_restore (tabela text, lanc uuid, vp numeric, j numeric, d numeric) ON COMMIT DROP;
  DELETE FROM _desv_restore WHERE true;

  IF v_mov.status = 'conciliado' THEN
    FOR v_vin IN
      SELECT cv.lancamento_tabela, cv.lancamento_id, cv.antes_valor_pago, cv.antes_juros, cv.antes_desconto,
             ( cv.ajuste_valor_pago_antes IS NOT NULL
               OR (cv.antes_valor_pago IS NOT NULL AND COALESCE(cv.antes_juros,0) = 0
                   AND EXISTS (SELECT 1 FROM public.erp_receber r WHERE r.id = cv.lancamento_id AND COALESCE(r.juros,0) <> 0))
               OR EXISTS (SELECT 1 FROM public.erp_pagar   p WHERE p.id = cv.lancamento_id
                        AND (COALESCE(p.juros,0) <> 0 OR COALESCE(p.desconto,0) <> 0 OR p.observacoes ILIKE '%AJUSTE%' OR p.observacoes ILIKE '%VALOR AJUSTADO%'))
               OR EXISTS (SELECT 1 FROM public.erp_receber r WHERE r.id = cv.lancamento_id
                        AND (COALESCE(r.juros,0) <> 0 OR COALESCE(r.desconto,0) <> 0 OR r.observacoes ILIKE '%AJUSTE%' OR r.observacoes ILIKE '%VALOR AJUSTADO%')) ) AS had_ajuste
      FROM public.conciliacao_vinculo cv WHERE cv.movimento_id = p_movimento_id
    LOOP
      IF v_vin.antes_valor_pago IS NOT NULL THEN
        INSERT INTO _desv_restore VALUES (v_vin.lancamento_tabela, v_vin.lancamento_id, v_vin.antes_valor_pago, COALESCE(v_vin.antes_juros,0), COALESCE(v_vin.antes_desconto,0));
      END IF;
      IF v_vin.lancamento_tabela = 'erp_pagar' THEN
        UPDATE public.erp_pagar SET conciliado=false, movimento_banco_id=NULL, updated_at=now() WHERE id = v_vin.lancamento_id AND company_id = v_mov.company_id;
        v_pagar := array_append(v_pagar, v_vin.lancamento_id);
      ELSE
        UPDATE public.erp_receber SET conciliado=false, movimento_banco_id=NULL, updated_at=now() WHERE id = v_vin.lancamento_id AND company_id = v_mov.company_id;
        v_receber := array_append(v_receber, v_vin.lancamento_id);
      END IF;
      v_reabertos := v_reabertos + 1;
      IF v_vin.had_ajuste THEN v_com_ajuste := v_com_ajuste + 1; v_ajuste_ids := v_ajuste_ids || to_jsonb(v_vin.lancamento_id); END IF;
    END LOOP;
  END IF;

  -- SPEC receita antecipada: antecipação CONCILIADA deste movimento volta para 'marcada' (sem baixa, sem tocar no título)
  UPDATE public.erp_receber_antecipacao a
     SET status='marcada', movimento_banco_id=NULL, valor_recebido=NULL, taxa=NULL, atualizado_por=auth.uid(), atualizado_em=now()
   WHERE a.company_id = v_mov.company_id AND a.movimento_banco_id = p_movimento_id AND a.status='conciliada';
  GET DIAGNOSTICS v_antec = ROW_COUNT;

  DELETE FROM public.conciliacao_vinculo WHERE movimento_id = p_movimento_id;

  UPDATE public.conciliacao_movimento SET status='pendente', lancamento_tabela=NULL, lancamento_id=NULL,
         match_score=NULL, match_origem=NULL, match_aplicado_em=NULL, match_aplicado_por=NULL, updated_at=now()
   WHERE id = p_movimento_id;

  PERFORM public.fn_receber_conciliacao_sync(x) FROM unnest(v_receber) x;
  PERFORM public.fn_pagar_conciliacao_sync(x) FROM unnest(v_pagar) x;

  FOR v_rest IN SELECT * FROM _desv_restore LOOP
    IF v_rest.tabela = 'erp_pagar' THEN
      UPDATE public.erp_pagar SET juros=v_rest.j, desconto=v_rest.d, valor_pago=v_rest.vp, updated_at=now() WHERE id = v_rest.lanc AND company_id = v_mov.company_id;
    ELSE
      UPDATE public.erp_receber SET juros=v_rest.j, desconto=v_rest.d, valor_pago=v_rest.vp, updated_at=now() WHERE id = v_rest.lanc AND company_id = v_mov.company_id;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('sucesso', true, 'movimento_id', p_movimento_id, 'titulos_reabertos', v_reabertos,
    'titulos_com_ajuste', v_com_ajuste, 'titulos_com_ajuste_ids', v_ajuste_ids, 'antecipacoes_revertidas', v_antec,
    'aviso', CASE WHEN v_com_ajuste > 0 THEN format('%s título(s) tinham ajuste de juros/desconto: restaurado o estado anterior; confira se precisar.', v_com_ajuste) ELSE NULL END);
END $function$;
REVOKE ALL ON FUNCTION public.fn_conciliacao_desvincular_movimento(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_desvincular_movimento(uuid, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- (5) Liquidação pelo banco: ponto único da baixa (trigger de valor_pago).
--     Título com antecipação CONCILIADA → baixa sem_caixa + origem liquidacao_antecipada + antecipação 'liquidada'.
--     Título só MARCADA e cliente paga → baixa normal + antecipação 'cancelada' (aviso).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_receber_valor_pago_guard()
 RETURNS trigger LANGUAGE plpgsql
AS $function$
DECLARE
  v_soma numeric; v_delta numeric; v_teto numeric := 100000000000;
  v_antec text; v_sem boolean := false; v_origem text := 'trigger_guarda';
BEGIN
  IF NEW.company_id IS NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(SUM(b.valor), 0) INTO v_soma FROM public.erp_receber_baixa b WHERE b.receber_id = NEW.id AND b.deleted_at IS NULL;
  v_delta := round(COALESCE(NEW.valor_pago,0) - v_soma, 2);
  IF v_delta <> 0 THEN
    IF abs(v_delta) > v_teto OR abs(COALESCE(NEW.valor_pago,0)) > v_teto THEN
      RAISE WARNING 'valor_pago_guard[receber]: valor absurdo barrado (titulo %, valor_pago %, delta %) — baixa NAO gerada', NEW.id, NEW.valor_pago, v_delta;
      RETURN NULL;
    END IF;
    -- SPEC receita antecipada: a liquidação de um título já antecipado NÃO é entrada de caixa (o dinheiro entrou na antecipação)
    SELECT a.status INTO v_antec FROM public.erp_receber_antecipacao a
      WHERE a.receber_id = NEW.id AND a.status IN ('marcada','conciliada') ORDER BY (a.status='conciliada') DESC LIMIT 1;
    IF v_delta > 0 AND v_antec = 'conciliada' THEN v_sem := true; v_origem := 'liquidacao_antecipada'; END IF;
    INSERT INTO public.erp_receber_baixa (receber_id, company_id, valor, data, origem, sem_caixa, criado_por, criado_em)
    VALUES (NEW.id, NEW.company_id, v_delta, COALESCE(NEW.data_pagamento, CURRENT_DATE), v_origem, v_sem, auth.uid(), now());
    IF v_delta > 0 AND v_antec = 'conciliada' THEN
      UPDATE public.erp_receber_antecipacao SET status='liquidada', atualizado_em=now() WHERE receber_id = NEW.id AND status='conciliada';
    ELSIF v_delta > 0 AND v_antec = 'marcada' THEN
      UPDATE public.erp_receber_antecipacao SET status='cancelada',
             observacao = COALESCE(observacao,'') || ' [cliente pagou antes de conciliar a antecipação]', atualizado_em=now()
       WHERE receber_id = NEW.id AND status='marcada';
    END IF;
  END IF;
  RETURN NULL;
END;
$function$;

-- ----------------------------------------------------------------------------
-- (6) Fluxo de caixa / saldo: o CRÉDITO da antecipação (conciliacao_movimento, match_origem='antecipacao')
--     conta no realizado/saldo; a baixa sem_caixa=true (liquidação) é ignorada; títulos com antecipação
--     CONCILIADA saem das entradas futuras (já recebidos). Sem antecipação, nada muda (regressão).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fluxo_caixa_projecao(p_company_id uuid, p_dias_futuro integer DEFAULT 90)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_saldo_atual numeric; v_resultado jsonb := '[]'::jsonb;
  v_saldo_projetado numeric; v_saldo_com_previsao numeric; v_dia record; v_data_negativo date := NULL;
BEGIN
  v_saldo_atual := fn_saldo_bancos_dinamico(ARRAY[p_company_id]);
  v_saldo_projetado := v_saldo_atual; v_saldo_com_previsao := v_saldo_atual;
  FOR v_dia IN
    WITH dias AS (SELECT generate_series(CURRENT_DATE, CURRENT_DATE + p_dias_futuro, INTERVAL '1 day') AS d)
    SELECT d::date AS data,
      COALESCE((SELECT SUM(valor) FROM (SELECT * FROM public.erp_receber WHERE deleted_at IS NULL) erp_receber WHERE company_id = p_company_id
                AND data_vencimento = d::date AND status NOT IN ('pago','recebido','cancelado','previsto','renegociado')
                AND NOT EXISTS (SELECT 1 FROM public.erp_receber_antecipacao a WHERE a.receber_id = erp_receber.id AND a.status = 'conciliada')), 0) AS receitas_previstas,
      COALESCE((SELECT SUM(valor) FROM (SELECT * FROM public.erp_receber WHERE deleted_at IS NULL) erp_receber WHERE company_id = p_company_id
                AND data_vencimento = d::date AND status = 'previsto'), 0) AS receitas_previsao,
      -- SPEC antecipada: linha informativa "Antecipados a vencer (já recebidos)" — NÃO entra no saldo
      COALESCE((SELECT SUM(valor) FROM (SELECT * FROM public.erp_receber WHERE deleted_at IS NULL) erp_receber WHERE company_id = p_company_id
                AND data_vencimento = d::date AND status NOT IN ('pago','recebido','cancelado','renegociado')
                AND EXISTS (SELECT 1 FROM public.erp_receber_antecipacao a WHERE a.receber_id = erp_receber.id AND a.status = 'conciliada')), 0) AS receitas_antecipadas,
      COALESCE((SELECT SUM(valor) FROM (SELECT * FROM public.erp_pagar WHERE deleted_at IS NULL) erp_pagar WHERE company_id = p_company_id
                AND data_vencimento = d::date AND status NOT IN ('pago','cancelado')), 0) AS despesas_previstas,
      COALESCE((SELECT SUM(COALESCE(c.valor_atual, c.valor_mensal, 0)) FROM erp_contratos c
                WHERE c.company_id = p_company_id AND LOWER(c.status::text) = 'ativo'
                  AND EXTRACT(DAY FROM d::date) = COALESCE(c.dia_vencimento, 10)
                  AND d::date > COALESCE(c.data_primeiro_vencimento, c.data_inicio)
                  AND (c.data_fim IS NULL OR d::date <= c.data_fim)), 0) AS receitas_recorrentes
    FROM dias
  LOOP
    v_saldo_projetado := v_saldo_projetado + v_dia.receitas_previstas + v_dia.receitas_recorrentes - v_dia.despesas_previstas;
    v_saldo_com_previsao := v_saldo_com_previsao + v_dia.receitas_previstas + v_dia.receitas_recorrentes + v_dia.receitas_previsao - v_dia.despesas_previstas;
    IF v_saldo_projetado < 0 AND v_data_negativo IS NULL THEN v_data_negativo := v_dia.data; END IF;
    v_resultado := v_resultado || jsonb_build_object('data', v_dia.data,
      'receitas_previstas', v_dia.receitas_previstas, 'receitas_previsao', v_dia.receitas_previsao,
      'receitas_antecipadas', v_dia.receitas_antecipadas,
      'receitas_recorrentes', v_dia.receitas_recorrentes, 'despesas_previstas', v_dia.despesas_previstas,
      'movimento_projetado', v_dia.receitas_previstas + v_dia.receitas_recorrentes - v_dia.despesas_previstas,
      'saldo_projetado', v_saldo_projetado, 'saldo_projetado_com_previsao', v_saldo_com_previsao,
      'alerta_negativo', v_saldo_projetado < 0);
  END LOOP;
  RETURN jsonb_build_object('company_id', p_company_id, 'saldo_atual', v_saldo_atual,
    'saldo_final_projetado', v_saldo_projetado, 'saldo_final_com_previsao', v_saldo_com_previsao,
    'total_previsao_nao_faturada', (SELECT COALESCE(SUM((d ->> 'receitas_previsao')::numeric),0) FROM jsonb_array_elements(v_resultado) d),
    'total_antecipados_a_vencer', (SELECT COALESCE(SUM((d ->> 'receitas_antecipadas')::numeric),0) FROM jsonb_array_elements(v_resultado) d),
    'data_primeiro_negativo', v_data_negativo,
    'dias_ate_negativo', CASE WHEN v_data_negativo IS NOT NULL THEN (v_data_negativo - CURRENT_DATE) ELSE NULL END,
    'alerta_ia', CASE
      WHEN v_data_negativo IS NOT NULL THEN FORMAT('Você ficará negativo em %s dias (%s). Considere antecipar recebíveis ou postergar despesas.', v_data_negativo - CURRENT_DATE, v_data_negativo)
      WHEN v_saldo_projetado > v_saldo_atual * 2 THEN FORMAT('Caixa projetado +%s%% em %s dias. Considere reinvestir ou aplicar.', ROUND(((v_saldo_projetado / NULLIF(v_saldo_atual, 0)) - 1) * 100), p_dias_futuro)
      ELSE 'Caixa estável no período. Sem alertas.' END,
    'dias', v_resultado);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_fluxo_caixa_projecao(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fluxo_caixa_projecao(uuid, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_saldo_gerencial_contas(p_company_ids uuid[])
 RETURNS TABLE(company_id uuid, conta_id uuid, nome text, tipo_conta text, soma_no_saldo boolean, saldo_inicial numeric, data_saldo_inicial date, recebido numeric, pago numeric, saldo_gerencial numeric, saldo_extrato numeric, diferenca numeric, n_titulos integer, transf_entrada numeric, transf_saida numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_ids uuid[];
BEGIN
  IF coalesce(current_setting('request.jwt.claims', true), '') = '' OR auth.role() = 'service_role' THEN
    v_ids := p_company_ids;
  ELSE
    SELECT array_agg(x) INTO v_ids FROM unnest(p_company_ids) x WHERE x IN (SELECT get_user_company_ids());
  END IF;
  IF v_ids IS NULL OR array_length(v_ids,1) IS NULL THEN RETURN; END IF;

  RETURN QUERY
  WITH contas AS (
    SELECT bc.id, bc.company_id AS cid, bc.nome::text AS nm, lower(btrim(bc.nome)) AS nkey,
           bc.tipo_conta::text AS tipo, COALESCE(bc.soma_no_saldo,true) AS soma,
           COALESCE(bc.saldo_inicial,0) AS si, COALESCE(bc.data_saldo_inicial,'1900-01-01'::date) AS dsi, bc.saldo_extrato AS se
    FROM erp_banco_contas bc WHERE bc.company_id = ANY(v_ids) AND bc.ativo = true
  ),
  nkey_ct AS (SELECT c.cid, c.nkey, count(*) AS n FROM contas c GROUP BY 1,2),
  rbx AS (SELECT b.receber_id AS tid, b.valor, b.data FROM erp_receber_baixa b WHERE b.company_id = ANY(v_ids) AND b.deleted_at IS NULL),
  pbx AS (SELECT b.pagar_id AS tid, b.valor, b.data FROM erp_pagar_baixa b WHERE b.company_id = ANY(v_ids) AND b.deleted_at IS NULL),
  rtem AS (SELECT DISTINCT tid FROM rbx),
  ptem AS (SELECT DISTINCT tid FROM pbx),
  rtit AS (
    SELECT er.id, er.company_id AS cid, er.conta_bancaria_id AS conta, er.valor_pago, er.valor, er.data_pagamento, er.data_vencimento AS venc,
           (rt.tid IS NOT NULL) AS tem_baixa
    FROM erp_receber er LEFT JOIN rtem rt ON rt.tid = er.id
    WHERE er.company_id = ANY(v_ids) AND er.deleted_at IS NULL
      -- SPEC antecipada: título liquidado por antecipação (baixa sem_caixa) NÃO é caixa — o dinheiro entrou pelo crédito
      AND NOT EXISTS (SELECT 1 FROM erp_receber_baixa b2 WHERE b2.receber_id = er.id AND b2.deleted_at IS NULL AND COALESCE(b2.sem_caixa,false))
      AND ( (rt.tid IS NOT NULL AND er.status IN ('recebido','pago','parcial'))
         OR (rt.tid IS NULL AND er.status IN ('recebido','pago') AND er.data_pagamento IS NOT NULL) )
  ),
  ptit AS (
    SELECT ep.id, ep.company_id AS cid, lower(btrim(ep.conta_bancaria)) AS nkey, ep.valor_pago, ep.valor, ep.data_pagamento, ep.data_vencimento AS venc,
           (pt.tid IS NOT NULL) AS tem_baixa
    FROM erp_pagar ep LEFT JOIN ptem pt ON pt.tid = ep.id
    WHERE ep.company_id = ANY(v_ids) AND ep.deleted_at IS NULL
      AND ( (pt.tid IS NOT NULL AND ep.status IN ('pago','parcial'))
         OR (pt.tid IS NULL AND ep.status = 'pago' AND ep.data_pagamento IS NOT NULL) )
  ),
  rlan0 AS (
    SELECT t.id, t.cid, t.conta, b.valor AS v, b.data AS d, t.venc FROM rtit t JOIN rbx b ON b.tid = t.id WHERE t.tem_baixa
    UNION ALL
    SELECT t.id, t.cid, t.conta, COALESCE(t.valor_pago, t.valor), t.data_pagamento, t.venc FROM rtit t WHERE NOT t.tem_baixa
  ),
  plan0 AS (
    SELECT t.id, t.cid, t.nkey, b.valor AS v, b.data AS d, t.venc FROM ptit t JOIN pbx b ON b.tid = t.id WHERE t.tem_baixa
    UNION ALL
    SELECT t.id, t.cid, t.nkey, COALESCE(t.valor_pago, t.valor), t.data_pagamento, t.venc FROM ptit t WHERE NOT t.tem_baixa
  ),
  corte AS (SELECT ch.company_id AS cid, ch.data_corte AS dc FROM erp_empresa_corte_historico ch WHERE ch.company_id = ANY(v_ids)),
  rlan AS (
    SELECT l.id, l.cid, l.conta, l.v, l.d FROM rlan0 l LEFT JOIN corte k ON k.cid = l.cid
    WHERE k.dc IS NULL OR l.d >= k.dc OR COALESCE(l.venc, l.d) >= k.dc
  ),
  plan AS (
    SELECT l.id, l.cid, l.nkey, l.v, l.d FROM plan0 l LEFT JOIN corte k ON k.cid = l.cid
    WHERE k.dc IS NULL OR l.d >= k.dc OR COALESCE(l.venc, l.d) >= k.dc
  ),
  -- SPEC antecipada: o CRÉDITO conciliado como antecipação é dinheiro na conta (realizado), por conta do lote
  antecip AS (
    SELECT c.id AS conta_id, round(SUM(m.valor),2) AS v, count(*)::int AS n
    FROM contas c
    JOIN conciliacao_lote l ON l.conta_bancaria_id = c.id AND l.company_id = c.cid
    JOIN conciliacao_movimento m ON m.lote_id = l.id AND m.company_id = c.cid
    LEFT JOIN corte k ON k.cid = c.cid
    WHERE m.status = 'conciliado' AND m.match_origem = 'antecipacao' AND m.data_transacao >= c.dsi
      AND (k.dc IS NULL OR m.data_transacao >= k.dc)
    GROUP BY c.id
  ),
  rec AS (
    SELECT c.id AS conta_id, SUM(l.v) AS v, count(DISTINCT l.id)::int AS n
    FROM contas c JOIN rlan l ON l.conta = c.id AND l.d >= c.dsi GROUP BY c.id
  ),
  pag AS (
    SELECT c.id AS conta_id, SUM(l.v) AS v, count(DISTINCT l.id)::int AS n
    FROM contas c JOIN nkey_ct k ON k.cid = c.cid AND k.nkey = c.nkey AND k.n = 1
    JOIN plan l ON l.nkey = c.nkey AND l.cid = c.cid AND l.d >= c.dsi GROUP BY c.id
  ),
  tr AS (SELECT * FROM public.fn_saldo_transferencias_contas(v_ids)),
  te AS (SELECT tr.conta_destino_id AS conta_id, SUM(tr.valor) AS v FROM tr WHERE tr.conta_na_entrada GROUP BY 1),
  ts AS (SELECT tr.conta_origem_id AS conta_id, SUM(tr.valor) AS v FROM tr WHERE tr.conta_na_saida GROUP BY 1),
  sem AS (
    SELECT vid AS cid,
      COALESCE((SELECT SUM(l.v) FROM rlan l WHERE l.cid = vid AND l.conta IS NULL),0) AS rec_v,
      COALESCE((SELECT count(DISTINCT l.id) FROM rlan l WHERE l.cid = vid AND l.conta IS NULL),0)::int AS rec_n,
      COALESCE((SELECT SUM(l.v) FROM plan l WHERE l.cid = vid AND COALESCE((SELECT k.n FROM nkey_ct k WHERE k.cid = vid AND k.nkey = l.nkey),0) <> 1),0) AS pag_v,
      COALESCE((SELECT count(DISTINCT l.id) FROM plan l WHERE l.cid = vid AND COALESCE((SELECT k.n FROM nkey_ct k WHERE k.cid = vid AND k.nkey = l.nkey),0) <> 1),0)::int AS pag_n
    FROM unnest(v_ids) AS vid
  ),
  calc AS (
    SELECT c.*, COALESCE(rec.v,0) + COALESCE(ant.v,0) AS rv, COALESCE(pag.v,0) AS pv, COALESCE(te.v,0) AS tev, COALESCE(ts.v,0) AS tsv,
           COALESCE(rec.n,0) + COALESCE(pag.n,0) + COALESCE(ant.n,0) AS nt
    FROM contas c
    LEFT JOIN rec ON rec.conta_id = c.id LEFT JOIN pag ON pag.conta_id = c.id
    LEFT JOIN antecip ant ON ant.conta_id = c.id
    LEFT JOIN te ON te.conta_id = c.id LEFT JOIN ts ON ts.conta_id = c.id
  )
  SELECT k.cid, k.id, k.nm, k.tipo, k.soma, round(k.si,2), k.dsi, round(k.rv,2), round(k.pv,2),
         round(k.si + k.rv - k.pv + k.tev - k.tsv, 2), k.se,
         CASE WHEN k.se IS NOT NULL THEN round((k.si + k.rv - k.pv + k.tev - k.tsv) - k.se, 2) END,
         k.nt, round(k.tev,2), round(k.tsv,2)
  FROM calc k
  UNION ALL
  SELECT s.cid, NULL::uuid, 'Sem conta'::text, NULL::text, false, 0::numeric, NULL::date,
         round(s.rec_v,2), round(s.pag_v,2), round(s.rec_v - s.pag_v,2), NULL::numeric, NULL::numeric,
         (s.rec_n + s.pag_n), 0::numeric, 0::numeric
  FROM sem s WHERE (s.rec_n + s.pag_n) > 0
  ORDER BY 1, 5 DESC, 3;
END $function$;
REVOKE ALL ON FUNCTION public.fn_saldo_gerencial_contas(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_saldo_gerencial_contas(uuid[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_fluxo_caixa_diario(p_company_id uuid, p_data_inicio date DEFAULT ((CURRENT_DATE - '30 days'::interval))::date, p_data_fim date DEFAULT ((CURRENT_DATE + '30 days'::interval))::date, p_conta_id uuid DEFAULT NULL::uuid, p_categoria text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_saldo_inicial numeric; v_data_saldo_inicial date; v_resultado jsonb := '[]'::jsonb;
  v_saldo_acumulado numeric; v_dia record; v_hoje date := CURRENT_DATE;
  v_primeiro_futuro date := GREATEST(CURRENT_DATE + 1, p_data_inicio);
  v_receber_vencido numeric; v_pagar_vencido numeric; v_conta_nome text;
  v_categoria text := NULLIF(btrim(p_categoria), '');
  v_antecip_vencer numeric;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF p_conta_id IS NOT NULL THEN
    SELECT nome INTO v_conta_nome FROM erp_banco_contas WHERE id = p_conta_id AND company_id = p_company_id;
  END IF;
  IF v_categoria IS NULL THEN
    SELECT COALESCE(SUM(saldo_inicial), 0), MIN(data_saldo_inicial) INTO v_saldo_inicial, v_data_saldo_inicial
    FROM erp_banco_contas WHERE company_id = p_company_id AND ativo = true AND COALESCE(soma_no_saldo, true) = true AND (p_conta_id IS NULL OR id = p_conta_id);
  ELSE
    v_saldo_inicial := 0; v_data_saldo_inicial := NULL;
  END IF;
  v_saldo_acumulado := v_saldo_inicial;

  -- Vencidos em aberto: exclui título com antecipação CONCILIADA (já recebido via crédito)
  SELECT COALESCE(SUM(GREATEST(COALESCE(er.valor,0) - COALESCE(er.valor_pago,0), 0)), 0) INTO v_receber_vencido
  FROM (SELECT * FROM public.erp_receber WHERE deleted_at IS NULL) er
  WHERE er.company_id = p_company_id AND er.data_vencimento < v_hoje
    AND er.status NOT IN ('pago', 'recebido', 'cancelado', 'renegociado')
    AND NOT EXISTS (SELECT 1 FROM public.erp_receber_antecipacao a WHERE a.receber_id = er.id AND a.status = 'conciliada')
    AND (CASE WHEN p_conta_id IS NOT NULL THEN er.conta_bancaria_id = p_conta_id
              ELSE NOT EXISTS (SELECT 1 FROM erp_banco_contas b WHERE b.id = er.conta_bancaria_id AND b.incluir_no_fluxo = false) END)
    AND (v_categoria IS NULL OR er.categoria = v_categoria);

  SELECT COALESCE(SUM(GREATEST(COALESCE(ep.valor,0) - COALESCE(ep.valor_pago,0), 0)), 0) INTO v_pagar_vencido
  FROM (SELECT * FROM public.erp_pagar WHERE deleted_at IS NULL) ep
  WHERE ep.company_id = p_company_id AND ep.data_vencimento < v_hoje AND ep.status NOT IN ('pago', 'cancelado')
    AND (CASE WHEN p_conta_id IS NOT NULL THEN lower(ep.conta_bancaria) = lower(v_conta_nome)
              ELSE NOT EXISTS (SELECT 1 FROM erp_banco_contas b WHERE b.company_id = ep.company_id AND b.incluir_no_fluxo = false AND lower(b.nome) = lower(ep.conta_bancaria)) END)
    AND (v_categoria IS NULL OR ep.categoria = v_categoria);

  -- total informativo "Antecipados a vencer (já recebidos)"
  SELECT COALESCE(SUM(GREATEST(COALESCE(er.valor,0) - COALESCE(er.valor_pago,0), 0)), 0) INTO v_antecip_vencer
  FROM (SELECT * FROM public.erp_receber WHERE deleted_at IS NULL) er
  WHERE er.company_id = p_company_id AND er.status NOT IN ('pago','recebido','cancelado','renegociado')
    AND EXISTS (SELECT 1 FROM public.erp_receber_antecipacao a WHERE a.receber_id = er.id AND a.status = 'conciliada')
    AND (v_categoria IS NULL OR er.categoria = v_categoria);

  FOR v_dia IN
    WITH dias AS (SELECT d::date AS data FROM generate_series(p_data_inicio, p_data_fim, INTERVAL '1 day') AS d),
    rec_real AS (
      SELECT b.data, SUM(b.valor) AS v
      FROM public.erp_receber_baixa b JOIN public.erp_receber er ON er.id = b.receber_id AND er.deleted_at IS NULL
      WHERE b.company_id = p_company_id AND b.deleted_at IS NULL AND b.data BETWEEN p_data_inicio AND p_data_fim
        AND NOT COALESCE(b.sem_caixa, false)   -- SPEC antecipada: liquidação de antecipado não é caixa
        AND er.status NOT IN ('cancelado', 'renegociado')
        AND (CASE WHEN p_conta_id IS NOT NULL THEN er.conta_bancaria_id = p_conta_id
                  ELSE NOT EXISTS (SELECT 1 FROM erp_banco_contas bc WHERE bc.id = er.conta_bancaria_id AND bc.incluir_no_fluxo = false) END)
        AND (v_categoria IS NULL OR er.categoria = v_categoria)
      GROUP BY b.data
    ),
    -- SPEC antecipada: o CRÉDITO conciliado como antecipação é entrada de caixa na data do extrato
    antecip_real AS (
      SELECT m.data_transacao AS data, SUM(m.valor) AS v
      FROM public.conciliacao_movimento m JOIN public.conciliacao_lote l ON l.id = m.lote_id
      WHERE m.company_id = p_company_id AND m.status = 'conciliado' AND m.match_origem = 'antecipacao'
        AND m.data_transacao BETWEEN p_data_inicio AND p_data_fim AND v_categoria IS NULL
        AND (CASE WHEN p_conta_id IS NOT NULL THEN l.conta_bancaria_id = p_conta_id
                  ELSE NOT EXISTS (SELECT 1 FROM erp_banco_contas bc WHERE bc.id = l.conta_bancaria_id AND bc.incluir_no_fluxo = false) END)
      GROUP BY m.data_transacao
    ),
    pag_real AS (
      SELECT b.data, SUM(b.valor) AS v
      FROM public.erp_pagar_baixa b JOIN public.erp_pagar ep ON ep.id = b.pagar_id AND ep.deleted_at IS NULL
      WHERE b.company_id = p_company_id AND b.deleted_at IS NULL AND b.data BETWEEN p_data_inicio AND p_data_fim
        AND ep.status <> 'cancelado'
        AND (CASE WHEN p_conta_id IS NOT NULL THEN lower(ep.conta_bancaria) = lower(v_conta_nome)
                  ELSE NOT EXISTS (SELECT 1 FROM erp_banco_contas bc WHERE bc.company_id = ep.company_id AND bc.incluir_no_fluxo = false AND lower(bc.nome) = lower(ep.conta_bancaria)) END)
        AND (v_categoria IS NULL OR ep.categoria = v_categoria)
      GROUP BY b.data
    ),
    rec_prev AS (
      SELECT er.data_vencimento AS data, SUM(GREATEST(COALESCE(er.valor,0) - COALESCE(er.valor_pago,0), 0)) AS v
      FROM public.erp_receber er
      WHERE er.deleted_at IS NULL AND er.company_id = p_company_id AND er.data_vencimento > v_hoje
        AND er.data_vencimento BETWEEN p_data_inicio AND p_data_fim
        AND er.status NOT IN ('pago', 'recebido', 'cancelado', 'renegociado')
        AND NOT EXISTS (SELECT 1 FROM public.erp_receber_antecipacao a WHERE a.receber_id = er.id AND a.status = 'conciliada')
        AND (CASE WHEN p_conta_id IS NOT NULL THEN er.conta_bancaria_id = p_conta_id
                  ELSE NOT EXISTS (SELECT 1 FROM erp_banco_contas b WHERE b.id = er.conta_bancaria_id AND b.incluir_no_fluxo = false) END)
        AND (v_categoria IS NULL OR er.categoria = v_categoria)
      GROUP BY er.data_vencimento
    ),
    pag_prev AS (
      SELECT ep.data_vencimento AS data, SUM(GREATEST(COALESCE(ep.valor,0) - COALESCE(ep.valor_pago,0), 0)) AS v
      FROM public.erp_pagar ep
      WHERE ep.deleted_at IS NULL AND ep.company_id = p_company_id AND ep.data_vencimento > v_hoje
        AND ep.data_vencimento BETWEEN p_data_inicio AND p_data_fim AND ep.status NOT IN ('pago', 'cancelado')
        AND (CASE WHEN p_conta_id IS NOT NULL THEN lower(ep.conta_bancaria) = lower(v_conta_nome)
                  ELSE NOT EXISTS (SELECT 1 FROM erp_banco_contas b WHERE b.company_id = ep.company_id AND b.incluir_no_fluxo = false AND lower(b.nome) = lower(ep.conta_bancaria)) END)
        AND (v_categoria IS NULL OR ep.categoria = v_categoria)
      GROUP BY ep.data_vencimento
    ),
    transf AS (
      SELECT t.data, SUM(CASE WHEN t.conta_destino_id = p_conta_id THEN t.valor ELSE 0 END) AS entrada,
             SUM(CASE WHEN t.conta_origem_id = p_conta_id THEN t.valor ELSE 0 END) AS saida
      FROM erp_transferencia t WHERE t.company_id = p_company_id AND t.data BETWEEN p_data_inicio AND p_data_fim
        AND v_categoria IS NULL AND p_conta_id IS NOT NULL AND (t.conta_destino_id = p_conta_id OR t.conta_origem_id = p_conta_id)
      GROUP BY t.data
    )
    SELECT dias.data, (dias.data > v_hoje) AS eh_futuro,
      COALESCE(rec_real.v, 0) + COALESCE(antecip_real.v, 0) AS recebimentos,
      COALESCE(pag_real.v, 0) AS pagamentos,
      CASE WHEN dias.data > v_hoje THEN COALESCE(rec_prev.v, 0) + CASE WHEN dias.data = v_primeiro_futuro THEN v_receber_vencido ELSE 0 END ELSE 0 END AS recebimentos_previstos,
      CASE WHEN dias.data > v_hoje THEN COALESCE(pag_prev.v, 0) + CASE WHEN dias.data = v_primeiro_futuro THEN v_pagar_vencido ELSE 0 END ELSE 0 END AS pagamentos_previstos,
      COALESCE(transf.entrada, 0) AS transferencias_entrada, COALESCE(transf.saida, 0) AS transferencias_saida
    FROM dias
    LEFT JOIN rec_real ON rec_real.data = dias.data
    LEFT JOIN antecip_real ON antecip_real.data = dias.data
    LEFT JOIN pag_real ON pag_real.data = dias.data
    LEFT JOIN rec_prev ON rec_prev.data = dias.data
    LEFT JOIN pag_prev ON pag_prev.data = dias.data
    LEFT JOIN transf ON transf.data = dias.data
    ORDER BY dias.data
  LOOP
    v_saldo_acumulado := v_saldo_acumulado + v_dia.recebimentos - v_dia.pagamentos
                         + v_dia.recebimentos_previstos - v_dia.pagamentos_previstos
                         + v_dia.transferencias_entrada - v_dia.transferencias_saida;
    v_resultado := v_resultado || jsonb_build_object('data', v_dia.data, 'eh_futuro', v_dia.eh_futuro,
      'recebimentos', v_dia.recebimentos, 'pagamentos', v_dia.pagamentos,
      'recebimentos_previstos', v_dia.recebimentos_previstos, 'pagamentos_previstos', v_dia.pagamentos_previstos,
      'transferencias_entrada', v_dia.transferencias_entrada, 'transferencias_saida', v_dia.transferencias_saida,
      'movimento_dia', v_dia.recebimentos - v_dia.pagamentos + v_dia.recebimentos_previstos - v_dia.pagamentos_previstos + v_dia.transferencias_entrada - v_dia.transferencias_saida,
      'saldo_final', v_saldo_acumulado);
  END LOOP;

  RETURN jsonb_build_object('company_id', p_company_id,
    'periodo', jsonb_build_object('inicio', p_data_inicio, 'fim', p_data_fim), 'hoje', v_hoje,
    'conta_id', p_conta_id, 'categoria', v_categoria, 'saldo_inicial', v_saldo_inicial, 'saldo_final', v_saldo_acumulado,
    'total_recebimentos', (SELECT COALESCE(SUM((d ->> 'recebimentos')::numeric), 0) FROM jsonb_array_elements(v_resultado) d),
    'total_pagamentos', (SELECT COALESCE(SUM((d ->> 'pagamentos')::numeric), 0) FROM jsonb_array_elements(v_resultado) d),
    'total_recebimentos_previstos', (SELECT COALESCE(SUM((d ->> 'recebimentos_previstos')::numeric), 0) FROM jsonb_array_elements(v_resultado) d),
    'total_pagamentos_previstos', (SELECT COALESCE(SUM((d ->> 'pagamentos_previstos')::numeric), 0) FROM jsonb_array_elements(v_resultado) d),
    'total_receber_vencido_aberto', v_receber_vencido, 'total_pagar_vencido_aberto', v_pagar_vencido,
    'total_antecipados_a_vencer', v_antecip_vencer,
    'total_transferencias_entrada', (SELECT COALESCE(SUM((d ->> 'transferencias_entrada')::numeric), 0) FROM jsonb_array_elements(v_resultado) d),
    'total_transferencias_saida', (SELECT COALESCE(SUM((d ->> 'transferencias_saida')::numeric), 0) FROM jsonb_array_elements(v_resultado) d),
    'movimento_liquido', v_saldo_acumulado - v_saldo_inicial, 'dias', v_resultado);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_fluxo_caixa_diario(uuid, date, date, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fluxo_caixa_diario(uuid, date, date, uuid, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- (6b) Demais leitores do ledger: excluem a baixa sem_caixa (liquidação de antecipado) do realizado.
--      movimentacao: reescrita direta (corpo curto). caixa_grupo_*: a baixa sem_caixa do título liquidado
--      faria o título entrar como "recebido" em dobro; excluímos o título que tem baixa sem_caixa do rtit.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_relatorio_movimentacao_linhas(p_company_id uuid, p_data_inicio date, p_data_fim date)
 RETURNS TABLE(chave text, data date, tipo text, pessoa text, descricao text, categoria text, documento text, conta text, forma text, entrada numeric, saida numeric, transferido numeric, origem text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH rbx AS (
    SELECT b.id, b.receber_id AS tid, b.valor, b.data, b.forma, b.origem, COALESCE(b.sem_caixa,false) AS sem_caixa
      FROM erp_receber_baixa b WHERE b.company_id = p_company_id AND b.deleted_at IS NULL
  ),
  pbx AS (
    SELECT b.id, b.pagar_id AS tid, b.valor, b.data, b.forma, b.origem
      FROM erp_pagar_baixa b WHERE b.company_id = p_company_id AND b.deleted_at IS NULL
  ),
  rtit AS (
    SELECT er.*, EXISTS (SELECT 1 FROM rbx WHERE rbx.tid = er.id) AS tem_baixa
      FROM erp_receber er WHERE er.company_id = p_company_id AND er.deleted_at IS NULL
  ),
  ptit AS (
    SELECT ep.*, EXISTS (SELECT 1 FROM pbx WHERE pbx.tid = ep.id) AS tem_baixa
      FROM erp_pagar ep WHERE ep.company_id = p_company_id AND ep.deleted_at IS NULL
  )
  SELECT 'rb:' || b.id, b.data, 'Recebimento', t.cliente_nome::text, t.descricao::text, t.categoria::text,
         coalesce(nullif(t.numero_nf::text,''), t.numero_documento::text), bc.nome::text,
         coalesce(b.forma, t.forma_pagamento::text), b.valor, NULL::numeric, NULL::numeric, coalesce(b.origem, 'baixa')
    FROM rtit t JOIN rbx b ON b.tid = t.id
    LEFT JOIN erp_banco_contas bc ON bc.id = t.conta_bancaria_id
   WHERE t.tem_baixa AND t.status IN ('recebido','pago','parcial') AND b.data BETWEEN p_data_inicio AND p_data_fim
     AND NOT b.sem_caixa   -- SPEC antecipada: liquidação de antecipado não é caixa
  UNION ALL
  SELECT 'r:' || t.id, t.data_pagamento, 'Recebimento', t.cliente_nome::text, t.descricao::text, t.categoria::text,
         coalesce(nullif(t.numero_nf::text,''), t.numero_documento::text), bc.nome::text,
         t.forma_pagamento::text, coalesce(t.valor_pago, t.valor), NULL::numeric, NULL::numeric, 'título quitado'
    FROM rtit t LEFT JOIN erp_banco_contas bc ON bc.id = t.conta_bancaria_id
   WHERE NOT t.tem_baixa AND t.status IN ('recebido','pago') AND t.data_pagamento BETWEEN p_data_inicio AND p_data_fim
  UNION ALL
  SELECT 'pb:' || b.id, b.data, 'Pagamento', t.fornecedor_nome::text, t.descricao::text, t.categoria::text,
         coalesce(nullif(t.numero_nf::text,''), t.numero_documento::text), t.conta_bancaria::text,
         coalesce(b.forma, t.forma_pagamento::text), NULL::numeric, b.valor, NULL::numeric, coalesce(b.origem, 'baixa')
    FROM ptit t JOIN pbx b ON b.tid = t.id
   WHERE t.tem_baixa AND t.status IN ('pago','parcial') AND b.data BETWEEN p_data_inicio AND p_data_fim
  UNION ALL
  SELECT 'p:' || t.id, t.data_pagamento, 'Pagamento', t.fornecedor_nome::text, t.descricao::text, t.categoria::text,
         coalesce(nullif(t.numero_nf::text,''), t.numero_documento::text), t.conta_bancaria::text,
         t.forma_pagamento::text, NULL::numeric, coalesce(t.valor_pago, t.valor), NULL::numeric, 'título quitado'
    FROM ptit t WHERE NOT t.tem_baixa AND t.status = 'pago' AND t.data_pagamento BETWEEN p_data_inicio AND p_data_fim
  UNION ALL
  SELECT 'tr:' || tr.id, tr.data, 'Transferência', NULL::text, coalesce(tr.descricao, 'Transferência entre contas'),
         NULL::text, NULL::text, coalesce(o.nome, '?')::text || ' → ' || coalesce(d.nome, '?')::text,
         NULL::text, NULL::numeric, NULL::numeric, tr.valor, 'transferência'
    FROM erp_transferencia tr
    LEFT JOIN erp_banco_contas o ON o.id = tr.conta_origem_id
    LEFT JOIN erp_banco_contas d ON d.id = tr.conta_destino_id
   WHERE tr.company_id = p_company_id AND tr.data BETWEEN p_data_inicio AND p_data_fim
$function$;
REVOKE ALL ON FUNCTION public.fn_relatorio_movimentacao_linhas(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_relatorio_movimentacao_linhas(uuid, date, date) TO authenticated, service_role;

-- caixa_grupo_* : injeta o filtro no rtit sem reescrever o corpo (idempotente; falha alto se a âncora sumir)
DO $$
DECLARE v_sig text; v_src text; v_anchor text; v_inject text;
BEGIN
  v_anchor := E'WHERE er.company_id = ANY(v_ids) AND er.deleted_at IS NULL\n      AND ( (rt.tid IS NOT NULL AND er.status IN (''recebido'',''pago'',''parcial''))';
  v_inject := E'WHERE er.company_id = ANY(v_ids) AND er.deleted_at IS NULL\n      AND NOT EXISTS (SELECT 1 FROM public.erp_receber_baixa _bsc WHERE _bsc.receber_id = er.id AND _bsc.deleted_at IS NULL AND COALESCE(_bsc.sem_caixa,false))\n      AND ( (rt.tid IS NOT NULL AND er.status IN (''recebido'',''pago'',''parcial''))';
  FOR v_sig IN
    SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname IN ('fn_caixa_grupo_dia','fn_caixa_grupo_mes','fn_caixa_grupo_periodo','fn_caixa_grupo_titulos')
  LOOP
    v_src := pg_get_functiondef(v_sig::regprocedure);
    CONTINUE WHEN position('_bsc.sem_caixa' in v_src) > 0;      -- já aplicado
    CONTINUE WHEN position(v_anchor in v_src) = 0;              -- função sem o padrão rtit (ex.: não lê baixa assim)
    EXECUTE replace(v_src, v_anchor, v_inject);
    RAISE NOTICE 'guarda sem_caixa aplicada em %', v_sig;
  END LOOP;
END$$;

-- ----------------------------------------------------------------------------
-- (7) Ajuda RD-95 dos controles novos no front
-- ----------------------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, status)
VALUES
 ('financeiro.receber.acao_antecipar', '/dashboard/financeiro/receber', 'Ações na linha', 'gestao_empresarial',
  'Antecipar',
  'Selecione um ou mais títulos a receber e clique em Antecipar: marca que o recebível foi antecipado no banco.',
  'O título continua "a vencer" (e na inadimplência) com o selo Antecipado; quando o crédito entrar no extrato, você concilia como antecipação.',
  'Antecipar as duplicatas de um borderô de uma vez.',
  'Só vale para título aberto ou vencido, sem baixa. Título já pago/cancelado não entra.', 1, 'publicado'),
 ('financeiro.receber.filtro_antecipado', '/dashboard/financeiro/receber', 'Filtros', 'gestao_empresarial',
  'Antecipado',
  'Liga o filtro para ver só os títulos marcados como antecipados.',
  'Ajuda a acompanhar o que já foi antecipado no banco mas ainda não foi pago pelo cliente.',
  'Filtrar os antecipados a vencer.',
  'O selo some quando o cliente paga (o título vira pago).', 2, 'publicado'),
 ('financeiro.receber.acao_desfazer_antecipacao', '/dashboard/financeiro/receber', 'Ações na linha', 'gestao_empresarial',
  'Desfazer antecipação',
  'Tira a marca de antecipado do título (só enquanto a antecipação não foi conciliada no banco).',
  'Use se marcou por engano. Depois de conciliar o crédito, desfaça primeiro pela tela de Conciliação.',
  'Desmarcar um título antecipado sem querer.',
  'Se já conciliou o crédito, aqui não desmarca: desfaça a conciliação antes.', 3, 'publicado'),
 ('financeiro.conciliacao.antecipacao', '/dashboard/financeiro/conciliacao/inbox', 'Conciliação · antecipação', 'financeiro',
  'Conciliar como antecipação',
  'Quando o crédito do extrato é a antecipação de títulos marcados, concilie assim: o "desconto" de cada título é a taxa de antecipação.',
  'O título continua em aberto (sem baixa, sem valor pago) até o cliente pagar; o dinheiro do crédito entra no caixa uma vez.',
  'Crédito de R$ 9.800 = título de R$ 10.000 com taxa de R$ 200.',
  'Todos os títulos precisam estar marcados como antecipados antes.', 4, 'publicado')
ON CONFLICT (chave) DO NOTHING;
