-- fix(conciliacao): extrato sobreposto nao duplica mais
-- CEO + Jordana 08/12/2026 (erp_contexto_projeto 23a2dd57). GENERICO: vale para toda empresa,
-- todo banco e todo arquivo (OFX/CSV/integracao). Nucleo financeiro/conciliacao.
--
-- Fecha os 4 furos do diagnostico:
--   (a) o ignorado volta: a dedup passa a CONTAR o movimento 'ignorado' (ja visto). Reincluir continua manual.
--   (b) o banco muda a descricao: mesma conta+data+valor+natureza com descricao diferente entra como
--       'possivel_duplicado' (fora do casamento automatico) ate alguem decidir.
--   (c) lancamento agendado (futuro): nao vira movimento conciliavel; entra como 'agendado', contado a parte.
--   (d) nada impedia conciliar dois iguais: trava ao conciliar (aviso + motivo no historico).
-- + relatorio "Conciliacoes em dobro" (leitura) e acao de resolver o possivel duplicado.
--
-- AJUSTES do revisor (Eng. Chefe 08/12, AJUSTES ANTES DO MERGE):
--   1. versao unica da migration (renumerada acima da ultima da main e dentro de now+2d; segundos :45);
--   2. os 'ignorado'/'lancamento_futuro' antigos (gatilho velho) saem da contagem da dedup (0) e
--      sao migrados para 'agendado' com backup e contagem antes/depois (esta migration e SOLO: toca
--      dado de cliente no nivel superior);
--   3. 'agendado' que liquidou e fechado quando o movimento real entra (status 'ignorado',
--      motivo 'liquidou_no_extrato'), para nao ficar pendurado na contagem de agendados.

-- 1) STATUS novos: possivel_duplicado e agendado (ANTES da migracao de dado, senao o UPDATE para
--    'agendado' viola o CHECK antigo) ------------------------------------------------------------
ALTER TABLE public.conciliacao_movimento DROP CONSTRAINT IF EXISTS cm_status_check;
ALTER TABLE public.conciliacao_movimento ADD CONSTRAINT cm_status_check
  CHECK (status = ANY (ARRAY['pendente','conciliado','ignorado','divergente','possivel_duplicado','agendado']));

-- 0) MIGRACAO DE DADO (fix 2b) — os futuros ja marcados 'ignorado'/'lancamento_futuro' pelo gatilho
--    antigo viram 'agendado'. Antes a dedup NAO contava ignorado, entao o gatilho velho marcava o
--    futuro como 'ignorado'. Agora a dedup conta o ignorado (mas NAO o de lancamento_futuro — ver
--    fix 2a), e esses precisam estar como 'agendado' para o lancamento real liquidar e entrar.
--    Backup antes + contagem antes/depois (prova RD-38). Idempotente: so toca os que ainda casam.
DO $mig$
DECLARE v_antes int; v_depois int; v_bkp int;
BEGIN
  SELECT count(*) INTO v_antes FROM public.conciliacao_movimento
   WHERE status='ignorado' AND motivo_status='lancamento_futuro';

  -- backup append-only (recriavel; idempotente por id)
  CREATE TABLE IF NOT EXISTS public.conciliacao_movimento_bkp_rd_futuro_agendado (
    id uuid PRIMARY KEY, company_id uuid, status_antes text, motivo_antes text, migrado_em timestamptz DEFAULT now());
  INSERT INTO public.conciliacao_movimento_bkp_rd_futuro_agendado (id, company_id, status_antes, motivo_antes)
  SELECT id, company_id, status, motivo_status FROM public.conciliacao_movimento
   WHERE status='ignorado' AND motivo_status='lancamento_futuro'
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_bkp = ROW_COUNT;

  UPDATE public.conciliacao_movimento
     SET status='agendado', updated_at=now()
   WHERE status='ignorado' AND motivo_status='lancamento_futuro';

  SELECT count(*) INTO v_depois FROM public.conciliacao_movimento
   WHERE status='ignorado' AND motivo_status='lancamento_futuro';

  RAISE NOTICE 'fix 2b: antes(ignorado/futuro)=% backup=% depois(ignorado/futuro)=%', v_antes, v_bkp, v_depois;
END $mig$;

-- AJUSTE revisor (1 — Eng. Chefe 08/12): a tabela de backup nasce no schema public e, sem RLS e com os
-- grants padrao do Supabase, ficaria legivel/gravavel pela API REST por qualquer usuario logado, com
-- company_id de todas as empresas. Fecha: liga RLS (sem policy = ninguem passa via REST) e tira os grants
-- de anon/authenticated/PUBLIC. So o service_role (e o dono) leem, para auditoria e rollback. Idempotente.
ALTER TABLE public.conciliacao_movimento_bkp_rd_futuro_agendado ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conciliacao_movimento_bkp_rd_futuro_agendado FROM anon, authenticated, PUBLIC;

-- 2) TRIGGER before: lancamento futuro vira 'agendado' (antes virava 'ignorado', o que, com a dedup
--    que agora conta o ignorado, bloquearia a entrada do lancamento de verdade quando ele liquidasse).
CREATE OR REPLACE FUNCTION public.fn_conciliacao_movimento_before()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.descricao := trim(NEW.descricao);
  NEW.descricao_normalizada := fn_normalizar_texto_alerta(NEW.descricao);
  NEW.updated_at := now();

  IF TG_OP = 'INSERT' AND NEW.natureza IS NULL THEN
    NEW.natureza := fn_normalizar_natureza_ofx(NEW.descricao);
  END IF;

  IF TG_OP = 'INSERT' AND COALESCE(NEW.status,'pendente') = 'pendente' THEN
    IF lower(NEW.descricao) LIKE ANY (ARRAY[
         '%saldo anterior%','%saldo do dia%','%saldo em conta%','%saldo bloqueado%',
         '%saldo disponivel%','%saldo disponível%','%saldo inicial%','%saldo final%',
         '%saldo da conta%'])
    THEN
      NEW.status := 'ignorado';
      NEW.motivo_status := 'saldo_informativo';
    ELSIF NEW.data_transacao > CURRENT_DATE THEN
      NEW.status := 'agendado';
      NEW.motivo_status := 'lancamento_futuro';
    END IF;
  END IF;

  RETURN NEW;
END; $function$;

-- 3) CRIAR LOTE: dedup conta o ignorado; classifica possivel_duplicado e agendado -----------------
-- Histórico deixou DUAS grafias textuais da MESMA assinatura (timestamptz x timestamp with time zone)
-- em migrations antigas — no banco é UMA só função (os tipos são idênticos). Dropamos a grafia que não
-- vamos recriar, para a função ficar com UMA assinatura viva (evita overload/PGRST203 — gate check-rpc-overload).
-- Não há dependentes no banco (verificado em pg_depend); DROP sem CASCADE é seguro. Os GRANT/REVOKE são
-- refeitos abaixo porque DROP+CREATE não preserva as permissões (função nova nasce com EXECUTE para PUBLIC).
DROP FUNCTION IF EXISTS public.fn_conciliacao_criar_lote(uuid, text, text, text, text, text, text, jsonb, date, date, uuid, uuid, text, numeric, timestamp with time zone, jsonb);
CREATE OR REPLACE FUNCTION public.fn_conciliacao_criar_lote(p_company_id uuid, p_tipo text, p_origem text, p_nome text, p_arquivo_nome text, p_arquivo_hash text, p_storage_path text, p_movimentos jsonb, p_periodo_inicio date DEFAULT NULL::date, p_periodo_fim date DEFAULT NULL::date, p_conta_bancaria_id uuid DEFAULT NULL::uuid, p_cartao_id uuid DEFAULT NULL::uuid, p_operadora text DEFAULT NULL::text, p_saldo_fechamento numeric DEFAULT NULL::numeric, p_saldo_data timestamptz DEFAULT NULL::timestamptz, p_saldo_bruto jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lote_id uuid; v_user_id uuid := auth.uid();
  v_recebidos int := 0; v_novos int := 0; v_ignorados int := 0;
  v_possiveis int := 0; v_agendados int := 0; v_agendados_liquidados int := 0;
  v_fechou int := 0;
  v_total_valor numeric := 0;
  v_existing_lote_id uuid; v_movimento jsonb;
  v_min_data date; v_max_data date; v_tipo_norm text;
  v_fitid text; v_data date; v_valor numeric; v_desc text; v_desc_norm text; v_nat text;
  v_n_arq int; v_n_banco int; v_n_sim int;
  v_fim date; v_status text;
  v_saldo_res jsonb := NULL;
BEGIN
  IF p_company_id IS NULL THEN RAISE EXCEPTION 'company_id obrigatorio'; END IF;
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Usuario nao autenticado'; END IF;

  v_tipo_norm := CASE lower(COALESCE(p_tipo,''))
    WHEN 'bancario' THEN 'bancario' WHEN 'extrato_bancario' THEN 'bancario'
    WHEN 'cartao_despesa' THEN 'cartao_despesa' WHEN 'fatura_cartao' THEN 'cartao_despesa'
    WHEN 'cartao_venda' THEN 'cartao_venda' WHEN 'outro' THEN 'outro' ELSE NULL END;
  IF v_tipo_norm IS NULL THEN RAISE EXCEPTION 'tipo invalido: %', p_tipo; END IF;

  IF p_movimentos IS NULL OR jsonb_array_length(p_movimentos) = 0 THEN
    RAISE EXCEPTION 'movimentos vazios - parse OFX falhou'; END IF;

  IF NOT EXISTS(SELECT 1 FROM user_companies WHERE user_id = v_user_id AND company_id = p_company_id)
     AND NOT is_admin() THEN RAISE EXCEPTION 'Sem permissao para essa empresa'; END IF;

  -- Serializa imports da mesma empresa+conta/cartao.
  PERFORM pg_advisory_xact_lock(hashtextextended('conc:' || p_company_id::text || ':' || COALESCE(p_conta_bancaria_id::text,'') || ':' || COALESCE(p_cartao_id::text,''), 0));

  IF p_arquivo_hash IS NOT NULL THEN
    SELECT id INTO v_existing_lote_id FROM conciliacao_lote
    WHERE company_id = p_company_id AND arquivo_hash = p_arquivo_hash AND status <> 'cancelado' LIMIT 1;
    IF v_existing_lote_id IS NOT NULL THEN
      RETURN jsonb_build_object('sucesso', false, 'erro', 'arquivo_duplicado',
        'mensagem', 'Esse arquivo já foi importado antes.', 'lote_existente_id', v_existing_lote_id);
    END IF;
  END IF;

  IF p_periodo_inicio IS NULL OR p_periodo_fim IS NULL THEN
    SELECT MIN((m->>'data_transacao')::date), MAX((m->>'data_transacao')::date)
    INTO v_min_data, v_max_data FROM jsonb_array_elements(p_movimentos) m;
  END IF;
  v_fim := COALESCE(p_periodo_fim, v_max_data);  -- fim do extrato: define o que e "agendado"

  INSERT INTO conciliacao_lote (company_id, tipo, origem, nome, arquivo_nome, arquivo_hash,
    importado_por, periodo_inicio, periodo_fim, conta_bancaria_id, cartao_id, operadora, status)
  VALUES (p_company_id, v_tipo_norm, p_origem, p_nome, p_arquivo_nome, p_arquivo_hash,
    v_user_id, COALESCE(p_periodo_inicio, v_min_data), COALESCE(p_periodo_fim, v_max_data),
    p_conta_bancaria_id, p_cartao_id, p_operadora, 'em_andamento')
  RETURNING id INTO v_lote_id;

  -- Contagem por chave natural (data + valor + descricao normalizada) NESTE arquivo.
  DROP TABLE IF EXISTS _arq_conc;
  CREATE TEMP TABLE _arq_conc ON COMMIT DROP AS
    SELECT (m->>'data_transacao')::date AS d,
           round((m->>'valor')::numeric, 2) AS v,
           fn_normalizar_texto_alerta(btrim(m->>'descricao')) AS dn,
           count(*)::int AS n_arq
    FROM jsonb_array_elements(p_movimentos) m
    GROUP BY 1, 2, 3;

  FOR v_movimento IN SELECT * FROM jsonb_array_elements(p_movimentos)
  LOOP
    v_recebidos := v_recebidos + 1;
    v_fitid := NULLIF(btrim(v_movimento->>'id_externo'), '');
    v_data  := (v_movimento->>'data_transacao')::date;
    v_valor := (v_movimento->>'valor')::numeric;
    v_desc  := btrim(v_movimento->>'descricao');
    v_desc_norm := fn_normalizar_texto_alerta(v_desc);
    v_nat   := COALESCE(NULLIF(v_movimento->>'natureza',''), fn_normalizar_natureza_ofx(v_desc));

    -- (a) DUPLICADO EXATO: mesma conta+data+valor+descricao. Conta TODOS os status menos 'agendado'
    --     (inclusive 'ignorado' = ja visto). Se o banco ja tem tantas quanto o arquivo, ignora.
    SELECT n_arq INTO v_n_arq FROM _arq_conc
     WHERE d = v_data AND v = round(v_valor,2) AND dn = v_desc_norm;
    SELECT count(*) INTO v_n_banco
    FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
    WHERE cm.company_id = p_company_id
      AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
      AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
      AND l.status <> 'cancelado'
      -- fix 2a: 'agendado' e o futuro antigo ('ignorado'/'lancamento_futuro') nao contam na dedup,
      -- senao o lancamento real nunca liquidaria/entraria.
      AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
      AND cm.data_transacao = v_data
      AND round(cm.valor,2) = round(v_valor,2)
      AND cm.descricao_normalizada = v_desc_norm;

    IF v_n_banco >= COALESCE(v_n_arq, 1) THEN
      v_ignorados := v_ignorados + 1; CONTINUE;
    END IF;

    -- (c) AGENDADO: data posterior ao fim do extrato OU posterior a hoje. Nao vira movimento conciliavel.
    IF v_data > COALESCE(v_fim, v_data) OR v_data > CURRENT_DATE THEN
      v_status := 'agendado';
    ELSE
      -- (b) POSSIVEL DUPLICADO: ja existe mesma conta+data+valor+natureza, com descricao DIFERENTE.
      SELECT count(*) INTO v_n_sim
      FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
      WHERE cm.company_id = p_company_id
        AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
        AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
        AND l.status <> 'cancelado'
        AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
        AND cm.data_transacao = v_data
        AND round(cm.valor,2) = round(v_valor,2)
        AND cm.natureza = v_nat
        AND cm.descricao_normalizada <> v_desc_norm;
      v_status := CASE WHEN COALESCE(v_n_sim,0) > 0 THEN 'possivel_duplicado' ELSE 'pendente' END;
    END IF;

    INSERT INTO conciliacao_movimento (lote_id, company_id, data_transacao, valor, descricao,
      natureza, id_externo, documento, parcela, adq_bandeira, adq_modalidade, status,
      motivo_status)
    VALUES (v_lote_id, p_company_id, v_data, v_valor, v_desc,
      v_nat, v_fitid,
      v_movimento->>'documento', v_movimento->>'parcela',
      v_movimento->>'adq_bandeira', v_movimento->>'adq_modalidade', v_status,
      CASE v_status WHEN 'agendado' THEN 'lancamento_futuro'
                    WHEN 'possivel_duplicado' THEN 'descricao_divergente' ELSE NULL END);

    IF v_status = 'agendado' THEN
      v_agendados := v_agendados + 1;
    ELSIF v_status = 'possivel_duplicado' THEN
      v_possiveis := v_possiveis + 1;
    ELSE
      v_novos := v_novos + 1;
      v_total_valor := v_total_valor + v_valor;
    END IF;

    -- (fix 3) AGENDADO QUE LIQUIDOU: o movimento real entrou (nao e agendado). Fecha o 'agendado'
    -- correspondente (mesma conta+data+valor+descricao) com 'ignorado'/'liquidou_no_extrato', para
    -- nao ficar pendurado na contagem de agendados.
    IF v_status <> 'agendado' THEN
      UPDATE conciliacao_movimento cm
         SET status='ignorado', motivo_status='liquidou_no_extrato', updated_at=now()
       FROM conciliacao_lote l
      WHERE l.id = cm.lote_id
        AND cm.company_id = p_company_id
        AND cm.status = 'agendado'
        AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
        AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
        AND l.status <> 'cancelado'
        AND cm.data_transacao = v_data
        AND round(cm.valor,2) = round(v_valor,2)
        AND cm.descricao_normalizada = v_desc_norm;
      GET DIAGNOSTICS v_fechou = ROW_COUNT;
      v_agendados_liquidados := v_agendados_liquidados + v_fechou;
    END IF;
  END LOOP;

  -- Saldo de fechamento (RD-65/RD-67): ponto unico de escrita, mesma transacao.
  IF p_saldo_fechamento IS NOT NULL AND p_saldo_data IS NOT NULL AND p_conta_bancaria_id IS NOT NULL THEN
    v_saldo_res := fn_banco_saldo_registrar(
      p_conta_bancaria_id, p_saldo_fechamento,
      COALESCE(NULLIF(p_saldo_bruto->>'origem',''), 'ofx'),
      jsonb_build_object('balamt_bruto', p_saldo_bruto->>'balamt_bruto',
                         'dtasof_bruto', p_saldo_bruto->>'dtasof_bruto',
                         'descricao_linha', p_saldo_bruto->>'descricao_linha',
                         'arquivo_nome', p_arquivo_nome),
      p_saldo_data);
  END IF;

  -- Nenhuma linha util (nem novo, nem possivel, nem agendado): descarta o lote vazio.
  IF v_novos = 0 AND v_possiveis = 0 AND v_agendados = 0 THEN
    DELETE FROM conciliacao_movimento WHERE lote_id = v_lote_id;
    DELETE FROM conciliacao_lote WHERE id = v_lote_id;
    RETURN jsonb_build_object('sucesso', true, 'lote_id', NULL,
      'total_recebidos', v_recebidos, 'importados_novos', 0, 'ignorados_duplicados', v_ignorados,
      'possiveis_duplicados', 0, 'agendados', 0,
      'total_valor', 0, 'saldo', v_saldo_res,
      'mensagem', format('Nenhum lançamento novo. Todos os %s já existiam no sistema (ignorados, sem duplicar).', v_recebidos));
  END IF;

  UPDATE conciliacao_lote SET total_movimentos = v_novos + v_possiveis,
    total_valor = v_total_valor, total_pendentes = v_novos, total_ignorados = v_ignorados
   WHERE id = v_lote_id;

  RETURN jsonb_build_object('sucesso', true, 'lote_id', v_lote_id, 'tipo', v_tipo_norm,
    'total_recebidos', v_recebidos, 'importados_novos', v_novos, 'ignorados_duplicados', v_ignorados,
    'possiveis_duplicados', v_possiveis, 'agendados', v_agendados,
    'agendados_liquidados', v_agendados_liquidados,
    'total_valor', v_total_valor,
    'periodo_inicio', COALESCE(p_periodo_inicio, v_min_data), 'periodo_fim', COALESCE(p_periodo_fim, v_max_data),
    'saldo', v_saldo_res,
    'mensagem', trim(both ' ·' from concat_ws(' · ',
      CASE WHEN v_novos > 0 THEN format('%s novos importados', v_novos) ELSE NULL END,
      CASE WHEN v_ignorados > 0 THEN format('%s já existiam (ignorados)', v_ignorados) ELSE NULL END,
      CASE WHEN v_possiveis > 0 THEN format('%s parecem repetidos — confira', v_possiveis) ELSE NULL END,
      CASE WHEN v_agendados > 0 THEN format('%s agendados (entram quando liquidarem)', v_agendados) ELSE NULL END)));
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('sucesso', false, 'erro', SQLERRM, 'detalhe', SQLSTATE);
END; $function$;

-- 4) PREVIA do lote (leitura): detecta periodo repetido e conta antes de gravar -------------------
CREATE OR REPLACE FUNCTION public.fn_conciliacao_previa_lote(
  p_company_id uuid, p_movimentos jsonb,
  p_conta_bancaria_id uuid DEFAULT NULL, p_cartao_id uuid DEFAULT NULL,
  p_arquivo_hash text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  v_min date; v_max date; v_fim date;
  v_novos int := 0; v_ignorados int := 0; v_possiveis int := 0; v_agendados int := 0;
  v_data date; v_valor numeric; v_desc_norm text; v_nat text; v_n_arq int; v_n_banco int; v_n_sim int;
  r record; v_sobrepoe boolean := false; v_lote_id uuid; v_lote_em date; v_arq_dup boolean := false;
BEGIN
  IF p_company_id IS NULL OR p_movimentos IS NULL OR jsonb_array_length(p_movimentos)=0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_invalidos'); END IF;
  IF NOT (p_company_id IN (SELECT public.get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  SELECT min((m->>'data_transacao')::date), max((m->>'data_transacao')::date)
    INTO v_min, v_max FROM jsonb_array_elements(p_movimentos) m;
  v_fim := v_max;

  IF p_arquivo_hash IS NOT NULL THEN
    SELECT true INTO v_arq_dup FROM conciliacao_lote
     WHERE company_id=p_company_id AND arquivo_hash=p_arquivo_hash AND status<>'cancelado' LIMIT 1;
  END IF;

  -- periodo repetido: algum lote da mesma conta/cartao cujo intervalo cruza [v_min,v_max]
  SELECT id, created_at::date INTO v_lote_id, v_lote_em FROM conciliacao_lote
   WHERE company_id=p_company_id
     AND conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
     AND cartao_id IS NOT DISTINCT FROM p_cartao_id
     AND status<>'cancelado'
     AND periodo_inicio IS NOT NULL AND periodo_fim IS NOT NULL
     AND periodo_inicio <= v_max AND periodo_fim >= v_min
   ORDER BY created_at LIMIT 1;
  v_sobrepoe := v_lote_id IS NOT NULL;

  DROP TABLE IF EXISTS _prev_arq;
  CREATE TEMP TABLE _prev_arq ON COMMIT DROP AS
    SELECT (m->>'data_transacao')::date AS d, round((m->>'valor')::numeric,2) AS v,
           fn_normalizar_texto_alerta(btrim(m->>'descricao')) AS dn,
           COALESCE(NULLIF(m->>'natureza',''), fn_normalizar_natureza_ofx(btrim(m->>'descricao'))) AS nat,
           count(*)::int AS n_arq
    FROM jsonb_array_elements(p_movimentos) m GROUP BY 1,2,3,4;

  FOR r IN SELECT * FROM _prev_arq LOOP
    SELECT count(*) INTO v_n_banco
    FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id=cm.lote_id
    WHERE cm.company_id=p_company_id
      AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
      AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
      AND l.status<>'cancelado'
      AND NOT (cm.status='agendado' OR (cm.status='ignorado' AND cm.motivo_status='lancamento_futuro'))
      AND cm.data_transacao=r.d AND round(cm.valor,2)=r.v AND cm.descricao_normalizada=r.dn;

    v_ignorados := v_ignorados + LEAST(r.n_arq, v_n_banco);
    IF v_n_banco >= r.n_arq THEN CONTINUE; END IF;

    IF r.d > COALESCE(v_fim, r.d) OR r.d > CURRENT_DATE THEN
      v_agendados := v_agendados + (r.n_arq - v_n_banco);
    ELSE
      SELECT count(*) INTO v_n_sim
      FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id=cm.lote_id
      WHERE cm.company_id=p_company_id
        AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
        AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
        AND l.status<>'cancelado'
        AND NOT (cm.status='agendado' OR (cm.status='ignorado' AND cm.motivo_status='lancamento_futuro'))
        AND cm.data_transacao=r.d AND round(cm.valor,2)=r.v AND cm.natureza=r.nat
        AND cm.descricao_normalizada<>r.dn;
      IF COALESCE(v_n_sim,0) > 0 THEN
        v_possiveis := v_possiveis + (r.n_arq - v_n_banco);
      ELSE
        v_novos := v_novos + (r.n_arq - v_n_banco);
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true,
    'periodo_inicio', v_min, 'periodo_fim', v_max,
    'arquivo_ja_importado', COALESCE(v_arq_dup,false),
    'sobrepoe_periodo', v_sobrepoe, 'lote_sobreposto_id', v_lote_id, 'lote_sobreposto_em', v_lote_em,
    'novos', v_novos, 'ja_existiam', v_ignorados, 'possiveis_duplicados', v_possiveis, 'agendados', v_agendados);
END; $function$;

-- 5) TRAVA ao conciliar: se ja ha outro conciliado igual (conta+data+valor+natureza), exige motivo ---
CREATE OR REPLACE FUNCTION public.fn_conciliacao_aplicar_match(p_movimento_id uuid, p_lancamento_tabela text, p_lancamento_id uuid, p_operador_id uuid, p_origem text DEFAULT 'manual'::text, p_motivo text DEFAULT NULL::text)
 RETURNS TABLE(movimento_id uuid, status_resultado text, mensagem text)
 LANGUAGE plpgsql
AS $function$
#variable_conflict use_column
DECLARE v_mov RECORD; v_score numeric; v_ja numeric; v_liq numeric; v_conta uuid; v_conta_nome text;
        v_cartao uuid; v_dup RECORD; v_obs text;
BEGIN
  SELECT * INTO v_mov FROM conciliacao_movimento WHERE id = p_movimento_id;
  IF NOT FOUND THEN RETURN QUERY SELECT p_movimento_id, 'erro', 'Movimento não encontrado'; RETURN; END IF;
  IF v_mov.status NOT IN ('pendente','divergente') THEN
    RETURN QUERY SELECT p_movimento_id, 'erro', 'Movimento já processado: ' || v_mov.status; RETURN;
  END IF;
  -- conta bancaria / cartao do lote do movimento
  SELECT conta_bancaria_id, cartao_id INTO v_conta, v_cartao FROM public.conciliacao_lote WHERE id = v_mov.lote_id;
  SELECT nome INTO v_conta_nome FROM public.erp_banco_contas WHERE id = v_conta;

  -- TRAVA (fix d): ja existe outro movimento CONCILIADO igual (mesma conta+data+valor+natureza)?
  SELECT cm2.id, cm2.data_transacao, cm2.match_aplicado_em, cm2.match_aplicado_por
    INTO v_dup
  FROM public.conciliacao_movimento cm2 JOIN public.conciliacao_lote l2 ON l2.id = cm2.lote_id
  WHERE cm2.company_id = v_mov.company_id AND cm2.id <> p_movimento_id
    AND cm2.status = 'conciliado'
    AND l2.conta_bancaria_id IS NOT DISTINCT FROM v_conta
    AND l2.cartao_id IS NOT DISTINCT FROM v_cartao
    AND cm2.data_transacao = v_mov.data_transacao
    AND round(cm2.valor,2) = round(v_mov.valor,2)
    AND cm2.natureza = v_mov.natureza
  ORDER BY cm2.match_aplicado_em NULLS LAST LIMIT 1;
  IF v_dup.id IS NOT NULL AND COALESCE(btrim(p_motivo),'') = '' THEN
    RETURN QUERY SELECT p_movimento_id, 'duplicidade',
      format('Possível duplicidade com o lançamento de %s (conciliado em %s por %s). Confirme com um motivo para prosseguir.',
        to_char(v_dup.data_transacao,'DD/MM'),
        COALESCE(to_char(v_dup.match_aplicado_em,'DD/MM'),'—'),
        COALESCE(public.fn_usuario_nome(v_dup.match_aplicado_por),'—'))::text;
    RETURN;
  END IF;

  SELECT COALESCE(SUM(valor),0) INTO v_ja FROM public.conciliacao_movimento
    WHERE lancamento_tabela = p_lancamento_tabela AND lancamento_id = p_lancamento_id AND status = 'conciliado' AND id <> p_movimento_id;
  IF p_lancamento_tabela = 'erp_pagar' THEN
    SELECT round(valor + COALESCE(juros,0) - COALESCE(desconto,0), 2) INTO v_liq FROM public.erp_pagar WHERE id = p_lancamento_id;
  ELSIF p_lancamento_tabela = 'erp_receber' THEN
    SELECT round(valor + COALESCE(juros,0) - COALESCE(desconto,0), 2) INTO v_liq FROM public.erp_receber WHERE id = p_lancamento_id;
  END IF;
  IF v_liq IS NOT NULL AND round(v_ja + v_mov.valor, 2) > v_liq + 0.01 THEN
    RETURN QUERY SELECT p_movimento_id, 'erro', 'Este título já foi conciliado (valor já coberto). Não vou duplicar a baixa.'::text; RETURN;
  END IF;
  IF p_lancamento_tabela = 'erp_pagar' THEN
    SELECT CASE WHEN abs(COALESCE(public.fn_pagar_valor_referencia(p.id, v_mov.valor), p.valor) - abs(v_mov.valor)) < 0.01 THEN 50 ELSE 25 END
         + CASE WHEN abs(EXTRACT(DAY FROM (p.data_vencimento::timestamp - v_mov.data_transacao::timestamp))) <= 1 THEN 30 ELSE 10 END + 20
      INTO v_score FROM erp_pagar p WHERE p.id = p_lancamento_id;
  ELSE
    SELECT CASE WHEN abs(COALESCE(public.fn_receber_valor_referencia(r.id, v_mov.valor), r.valor) - abs(v_mov.valor)) < 0.01 THEN 50 ELSE 25 END
         + CASE WHEN abs(EXTRACT(DAY FROM (r.data_vencimento::timestamp - v_mov.data_transacao::timestamp))) <= 1 THEN 30 ELSE 10 END + 20
      INTO v_score FROM erp_receber r WHERE r.id = p_lancamento_id;
  END IF;
  IF COALESCE(v_score,0) < 70 AND COALESCE(btrim(p_motivo),'') = '' THEN
    RETURN QUERY SELECT p_movimento_id, 'erro', 'Match de baixa confiança (score '||COALESCE(v_score,0)::text||'). Informe o motivo para confirmar.'; RETURN;
  END IF;

  v_obs := CASE
    WHEN v_dup.id IS NOT NULL AND COALESCE(btrim(p_motivo),'')<>'' THEN left('[duplicidade confirmada] '||p_motivo, 500)
    WHEN COALESCE(btrim(p_motivo),'')<>'' THEN left('[match '||COALESCE(v_score,0)::text||'] '||p_motivo, 500)
    ELSE v_mov.obs END;

  UPDATE conciliacao_movimento
     SET lancamento_tabela = p_lancamento_tabela, lancamento_id = p_lancamento_id,
         match_score = v_score, match_origem = p_origem, match_aplicado_em = now(),
         match_aplicado_por = p_operador_id, status = 'conciliado',
         obs = v_obs, updated_at = now()
   WHERE id = p_movimento_id;

  INSERT INTO conciliacao_vinculo (movimento_id, company_id, lancamento_tabela, lancamento_id, valor_vinculado, criado_por)
  VALUES (p_movimento_id, v_mov.company_id, p_lancamento_tabela, p_lancamento_id, round(abs(v_mov.valor),2), p_operador_id)
  ON CONFLICT (movimento_id, lancamento_tabela, lancamento_id) DO UPDATE SET valor_vinculado = EXCLUDED.valor_vinculado;

  IF p_lancamento_tabela = 'erp_pagar' THEN
    UPDATE erp_pagar SET conciliado = true, movimento_banco_id = p_movimento_id,
           conta_bancaria = COALESCE(NULLIF(btrim(conta_bancaria),''), v_conta_nome), updated_at = now() WHERE id = p_lancamento_id;
  ELSE
    UPDATE erp_receber SET conciliado = true, movimento_banco_id = p_movimento_id,
           conta_bancaria_id = COALESCE(conta_bancaria_id, v_conta), updated_at = now() WHERE id = p_lancamento_id;
  END IF;

  IF length(v_mov.descricao_normalizada) >= 5 THEN
    INSERT INTO conciliacao_regra (company_id, tipo_lote, padrao_descricao, padrao_tipo, sugestao_psgc, origem, hits_total, hits_aceitos, ultima_aplicacao)
    SELECT v_mov.company_id, cl.tipo, substring(v_mov.descricao_normalizada FROM 1 FOR LEAST(30, length(v_mov.descricao_normalizada))),
           'substring', v_mov.psgc_sugestao, 'aprendido', 1, 1, now()
    FROM conciliacao_lote cl WHERE cl.id = v_mov.lote_id
    ON CONFLICT (company_id, tipo_lote, padrao_descricao) DO UPDATE
      SET hits_total = conciliacao_regra.hits_total + 1, hits_aceitos = conciliacao_regra.hits_aceitos + 1, ultima_aplicacao = now(), updated_at = now();
  END IF;
  RETURN QUERY SELECT p_movimento_id, 'conciliado', 'Match aplicado com score ' || v_score::text;
END; $function$;

-- 6) RESOLVER possivel duplicado: "e o mesmo (ignorar)" / "e outro (manter)" ---------------------
CREATE OR REPLACE FUNCTION public.fn_conciliacao_resolver_duplicado(p_movimento_id uuid, p_decisao text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_status text;
BEGIN
  SELECT company_id, status INTO v_company, v_status FROM conciliacao_movimento WHERE id = p_movimento_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('sucesso',false,'erro','nao_encontrado'); END IF;
  IF NOT (v_company IN (SELECT public.get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('sucesso',false,'erro','sem_acesso'); END IF;
  IF v_status <> 'possivel_duplicado' THEN
    RETURN jsonb_build_object('sucesso',false,'erro','nao_possivel_duplicado','status_atual',v_status); END IF;

  IF lower(coalesce(p_decisao,'')) IN ('mesmo','ignorar','duplicado') THEN
    UPDATE conciliacao_movimento SET status='ignorado', motivo_status='confirmado_duplicado', updated_at=now()
     WHERE id = p_movimento_id;
    RETURN jsonb_build_object('sucesso',true,'movimento_id',p_movimento_id,'status','ignorado');
  ELSIF lower(coalesce(p_decisao,'')) IN ('outro','manter','diferente') THEN
    UPDATE conciliacao_movimento SET status='pendente', motivo_status=NULL, updated_at=now()
     WHERE id = p_movimento_id;
    RETURN jsonb_build_object('sucesso',true,'movimento_id',p_movimento_id,'status','pendente');
  ELSE
    RETURN jsonb_build_object('sucesso',false,'erro','decisao_invalida','recebido',p_decisao);
  END IF;
END; $function$;

-- 7) RELATORIO "Conciliacoes em dobro" (leitura): pares conciliados iguais por empresa -------------
CREATE OR REPLACE FUNCTION public.fn_conciliacao_em_dobro(p_company_id uuid)
 RETURNS TABLE(
   grupo_chave text, conta_nome text, data_transacao date, valor numeric, natureza text,
   qtd int, movimento_id uuid, descricao text, lote_nome text,
   lancamento_tabela text, lancamento_id uuid, titulo_descricao text, titulo_valor numeric,
   conciliado_em timestamptz, conciliado_por text)
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH base AS (
    SELECT cm.id, cm.data_transacao, round(cm.valor,2) AS valor, cm.natureza, cm.descricao,
           cm.lancamento_tabela, cm.lancamento_id, cm.match_aplicado_em, cm.match_aplicado_por,
           l.conta_bancaria_id, l.cartao_id, l.nome AS lote_nome
    FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
    WHERE cm.company_id = p_company_id AND cm.status = 'conciliado'
      AND (p_company_id IN (SELECT public.get_user_company_ids()) OR is_admin())
  ),
  grupos AS (
    SELECT conta_bancaria_id, cartao_id, data_transacao, valor, natureza, count(*) AS qtd
    FROM base GROUP BY 1,2,3,4,5 HAVING count(*) > 1
  )
  SELECT
    md5(coalesce(b.conta_bancaria_id::text,'')||coalesce(b.cartao_id::text,'')||b.data_transacao::text||b.valor::text||b.natureza) AS grupo_chave,
    bc.nome AS conta_nome, b.data_transacao, b.valor, b.natureza, g.qtd::int,
    b.id AS movimento_id, b.descricao, b.lote_nome,
    b.lancamento_tabela, b.lancamento_id,
    CASE b.lancamento_tabela WHEN 'erp_pagar' THEN (SELECT descricao FROM erp_pagar WHERE id=b.lancamento_id)
                             WHEN 'erp_receber' THEN (SELECT descricao FROM erp_receber WHERE id=b.lancamento_id)
                             ELSE NULL END AS titulo_descricao,
    CASE b.lancamento_tabela WHEN 'erp_pagar' THEN (SELECT valor FROM erp_pagar WHERE id=b.lancamento_id)
                             WHEN 'erp_receber' THEN (SELECT valor FROM erp_receber WHERE id=b.lancamento_id)
                             ELSE NULL END AS titulo_valor,
    b.match_aplicado_em AS conciliado_em, public.fn_usuario_nome(b.match_aplicado_por) AS conciliado_por
  FROM base b
  JOIN grupos g ON g.conta_bancaria_id IS NOT DISTINCT FROM b.conta_bancaria_id
               AND g.cartao_id IS NOT DISTINCT FROM b.cartao_id
               AND g.data_transacao = b.data_transacao AND g.valor = b.valor AND g.natureza = b.natureza
  LEFT JOIN erp_banco_contas bc ON bc.id = b.conta_bancaria_id
  ORDER BY b.data_transacao DESC, grupo_chave, b.match_aplicado_em NULLS LAST;
$function$;

-- Guardas de acesso: sem anon, so autenticado --------------------------------------------------
-- criar_lote foi recriada (DROP+CREATE) — refaz as permissões que o CREATE OR REPLACE preservaria:
REVOKE ALL ON FUNCTION public.fn_conciliacao_criar_lote(uuid, text, text, text, text, text, text, jsonb, date, date, uuid, uuid, text, numeric, timestamptz, jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_criar_lote(uuid, text, text, text, text, text, text, jsonb, date, date, uuid, uuid, text, numeric, timestamptz, jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_conciliacao_previa_lote(uuid,jsonb,uuid,uuid,text) FROM anon, public;
REVOKE ALL ON FUNCTION public.fn_conciliacao_resolver_duplicado(uuid,text) FROM anon, public;
REVOKE ALL ON FUNCTION public.fn_conciliacao_em_dobro(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_previa_lote(uuid,jsonb,uuid,uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_resolver_duplicado(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_em_dobro(uuid) TO authenticated;

-- 8) AJUDA RD-95: "?" dos campos/acoes novos ----------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('conciliacao.previa_periodo','/dashboard/financeiro/conciliacao','Importar extrato','Prévia do extrato',
  'Nada — é só uma conferência antes de gravar.',
  'Mostra, antes de importar, quantos lançamentos são novos, quantos já existiam, quantos parecem repetidos e quantos estão agendados. Se o período do arquivo repete um extrato já importado, avisa aqui.',
  '“Este extrato repete o período 01/12–04/12, já importado em 05/12. 3 novos · 40 já existiam · 1 parece repetido.”',
  'Reimportar o mesmo mês sem olhar a prévia e achar que duplicou.','todas',10,'publicado'),
 ('conciliacao.status_possivel_duplicado','/dashboard/financeiro/conciliacao','Lançamentos','Parece repetido',
  'Nada — decida “É o mesmo (ignorar)” ou “É outro (manter)”.',
  'Marcamos assim quando já existe um lançamento com a mesma conta, data, valor e natureza, mas com a descrição diferente (o banco às vezes muda o texto). Fica fora do casamento automático até você decidir.',
  'Transferência de 04/12 que veio “PIX ENVIADO” num arquivo e “TRANSF 04/12” noutro.',
  'Conciliar os dois e baixar o título em dobro.','todas',11,'publicado'),
 ('conciliacao.status_agendado','/dashboard/financeiro/conciliacao','Lançamentos','Agendado',
  'Nada — entra sozinho quando o extrato do dia trouxer.',
  'Lançamento com data posterior ao fim do extrato (ou ao dia de hoje). É um agendamento, ainda não aconteceu, então não entra na conciliação até liquidar.',
  'Boleto agendado para o próximo dia 10 que aparece no extrato de hoje.',
  'Conciliar um agendamento como se já tivesse saído do caixa.','todas',12,'publicado'),
 ('conciliacao.trava_conciliar_motivo','/dashboard/financeiro/conciliacao','Conciliar','Motivo da duplicidade',
  'Explique por que este lançamento NÃO é cópia do que já foi conciliado igual.',
  'Quando já existe outro lançamento conciliado com a mesma conta, data, valor e natureza, pedimos um motivo para não baixar o mesmo dinheiro duas vezes. O motivo fica no histórico.',
  '“São duas compras iguais no mesmo dia, notas fiscais 123 e 124.”',
  'Confirmar sem ler — e duplicar a baixa.','todas',13,'publicado'),
 ('conciliacao.em_dobro','/dashboard/financeiro/conciliacao','Relatórios','Conciliações em dobro',
  'Nada — é um relatório de conferência.',
  'Lista pares de lançamentos conciliados iguais (mesma conta, data, valor e natureza) para você conferir e, se for cópia, desfazer. Nada é apagado automaticamente.',
  'O mesmo PIX importado duas vezes e conciliado nos dois.',
  'Desfazer um par que na verdade são duas operações distintas.','todas',14,'publicado'),
 ('conciliacao.em_dobro_desfazer','/dashboard/financeiro/conciliacao','Relatórios','Desfazer a cópia',
  'Nada — confirme só depois de ter certeza de que é cópia.',
  'Desfaz a conciliação da cópia e remove o título duplicado de forma rastreável, pelo caminho normal de exclusão. Você decide; o sistema nunca faz sozinho.',
  'Desfazer a segunda baixa de um PIX conciliado duas vezes.',
  'Desfazer o lançamento certo em vez da cópia.','todas',15,'publicado')
ON CONFLICT (chave) DO NOTHING;
