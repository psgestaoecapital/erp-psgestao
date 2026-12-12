-- fix(conciliacao · P0 duplicidade zero): regra única em todas as entradas + código do banco (FITID) + trava no banco
-- Ordem do CEO 09/12 (erp_contexto_projeto 0125ab98): nunca mais, em nenhuma empresa, entra PIX/recebimento/pagamento
-- duplicado no extrato. GENÉRICO: toda empresa, todo banco, toda origem (arquivo OFX/CSV, API de banco, Pluggy).
-- Base: #8194 (aplicada como 20261211120345). Esta migration roda depois dela e redefine só o que está abaixo.
--
-- REGRA ÚNICA (RD-52): fn__conciliacao_classificar_entrada classifica cada linha que entra no extrato, nas três portas
--   · fn_conciliacao_criar_lote           (arquivo OFX/CSV/fatura — tela)
--   · fn_extrato_importar_sistema         (API do banco — sync)
--   · sp_pluggy_promover_para_conciliacao (Pluggy)
--   e no gatilho de conciliacao_movimento (qualquer outro caminho que grave direto na tabela).
--
-- Desvios conscientes ACEITOS pelo Eng. Chefe (09/12):
--   1. código do banco repetido = duplicado SÓ com mesma conta + data + valor + natureza (o banco reaproveita códigos
--      entre exportações para lançamentos diferentes: 82 casos no banco, todos com outra data e outro valor);
--   2. natureza entra na chave do duplicado exato (valor é sempre positivo; sem ela um estorno com o mesmo texto sumiria);
--   3. fn_conciliacao_criar_lote cria o lote sob demanda e não tem mais DELETE.
--
-- Ajustes da 2ª revisão (09/12):
--   B1  a exceção "id de API fora do pacote = outra transação" ficou SÓ para a Pluggy (id que o provedor manda). O código
--       sicoob:/bb: é um hash NOSSO que inclui a ordem do lançamento no dia: muda quando a ordem muda — não serve.
--   I1  código repetido no MESMO arquivo (ex.: CHECKNUM 000000 3x) não derruba nada: compara com quantas vezes o código
--       aparece no arquivo; código só de zeros não é código.
--   I2  "nada some": no ARQUIVO, o duplicado exato também é gravado, como 'ignorado'/'duplicado_exato' (aba Ignorados,
--       "Reincluir"). Códigos de banco válidos e DIFERENTES com o mesmo conteúdo viram 'possivel_duplicado'
--       ('codigo_banco_diferente'), nunca descarte. Na sincronização automática (API/Pluggy) o que já existe não é
--       regravado a cada sincronização (contado em ignorados/ja_existiam) — senão cada sync duplicaria as cópias.
--   I3  API e Pluggy reaproveitam o lote: o possível duplicado exclui só as linhas gravadas NESTA chamada (ids), não o lote.
--   I4  a checagem por id da API/Pluggy ignora 'agendado' quando a linha já não é futura, e o agendado fecha pelo id.
--   I5  gravação direta (fora das portas): compara também com o próprio lote e usa o mesmo advisory lock das portas.
--   Menores: chave de repetição sem colisão com nulo; Pluggy qtd_movimentos_inseridos volta a contar só pendente.
--
-- Sem DML em dado de cliente. Sem DROP. Idempotente (CREATE OR REPLACE / ON CONFLICT).

-- ── 0) CÓDIGO DO BANCO CONFIÁVEL ───────────────────────────────────────────────────────────────────────────────
-- Devolve o código quando ele identifica a transação de forma estável; NULL quando não serve:
--   vazio · UUID 8-4-4-4-12 (o banco gera um novo a cada exportação: 565 gravados, 0 repetidos entre lotes) ·
--   "AAAA-MM-DD-…" (importador antigo) · sicoob:/bb: (hash nosso, inclui a ordem no dia) · só zeros (CHECKNUM vazio).
-- SQL IMMUTABLE sem SET: o planejador embute a expressão (não é chamada de função por linha).
CREATE OR REPLACE FUNCTION public.fn__conciliacao_codigo_banco(p_id_externo text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN NULLIF(btrim(p_id_externo), '') IS NULL THEN NULL
    WHEN btrim(p_id_externo) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN NULL
    WHEN btrim(p_id_externo) ~ '^\d{4}-\d{2}-\d{2}-' THEN NULL
    WHEN btrim(p_id_externo) ~ '^(sicoob|bb):' THEN NULL
    WHEN btrim(p_id_externo) ~ '^0+$' THEN NULL
    ELSE btrim(p_id_externo)
  END
$function$;
REVOKE ALL ON FUNCTION public.fn__conciliacao_codigo_banco(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__conciliacao_codigo_banco(text) TO authenticated, service_role;

-- ── 1) CLASSIFICADOR ÚNICO ─────────────────────────────────────────────────────────────────────────────────────
-- Devolve (status_entrada, motivo):
--   ('duplicado','duplicado_exato')     mesma conta+data+valor+natureza+descrição e o banco já tem tantas quantas o
--                                       arquivo traz (2 PIX iguais no mesmo arquivo entram os 2)
--   ('duplicado','duplicado_fitid')     mesmo código do banco + conta + data + valor + natureza (descrição livre),
--                                       e o banco já tem tantos quantos o arquivo traz com esse código
--   ('agendado','lancamento_futuro')    data depois do fim do extrato ou de hoje
--   ('possivel_duplicado', 'codigo_banco_diferente' | 'descricao_divergente' | 'natureza_divergente')
--   ('pendente', NULL)                  novo
-- Contagem:
--   p_n_no_arquivo / p_n_codigo_no_arquivo: quantas vezes a chave exata / o código vêm no arquivo (1 = gravação avulsa).
--   As contagens de repetição incluem o que esta chamada já gravou (multiplicidade, regra da #8194) e não incluem as
--   cópias já marcadas como repetidas (motivo duplicado_exato/duplicado_fitid) nem 'agendado'.
--   p_ids_desta_chamada: linhas que esta chamada já gravou — o possível duplicado nunca compara a chamada com ela mesma.
--   p_ids_no_arquivo (só Pluggy): ids do provedor que vêm no pacote com a mesma chave; linha Pluggy com outro id fora do
--   pacote é outra transação e não conta na repetição.
CREATE OR REPLACE FUNCTION public.fn__conciliacao_classificar_entrada(
  p_company_id uuid,
  p_conta_bancaria_id uuid,
  p_cartao_id uuid,
  p_data date,
  p_valor numeric,
  p_natureza text,
  p_descricao text,
  p_id_externo text DEFAULT NULL,
  p_origem text DEFAULT NULL,
  p_n_no_arquivo integer DEFAULT 1,
  p_n_codigo_no_arquivo integer DEFAULT 1,
  p_fim_extrato date DEFAULT NULL,
  p_ids_desta_chamada uuid[] DEFAULT NULL,
  p_movimento_excluir uuid DEFAULT NULL,
  p_ids_no_arquivo text[] DEFAULT NULL)
 RETURNS TABLE(status_entrada text, motivo text)
 LANGUAGE plpgsql
 -- VOLATILE de propósito: precisa enxergar o que a mesma chamada acabou de gravar (linha a linha).
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_dn text := fn_normalizar_texto_alerta(btrim(COALESCE(p_descricao, '')));
  v_val numeric := round(p_valor, 2);
  v_nat text := NULLIF(btrim(COALESCE(p_natureza, '')), '');
  v_cod text := fn__conciliacao_codigo_banco(p_id_externo);
  v_ext text := NULLIF(btrim(COALESCE(p_id_externo, '')), '');
  v_pluggy boolean := COALESCE(p_origem, '') = 'api_pluggy';
  v_desta uuid[] := COALESCE(p_ids_desta_chamada, ARRAY[]::uuid[]);
  v_n int; v_n_fora int; v_n_cod_dif int;
BEGIN
  IF v_uid IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM user_companies uc WHERE uc.user_id = v_uid AND uc.company_id = p_company_id)
     AND NOT (p_company_id IN (SELECT get_user_company_ids()))
     AND NOT is_admin() THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode = '42501';
  END IF;
  IF p_company_id IS NULL OR p_data IS NULL OR p_valor IS NULL THEN
    RETURN QUERY SELECT 'pendente'::text, NULL::text; RETURN;
  END IF;

  -- (a) DUPLICADO EXATO
  SELECT count(*),
         count(*) FILTER (WHERE NOT (cm.id = ANY (v_desta))),
         count(*) FILTER (WHERE NOT (cm.id = ANY (v_desta))
                            AND fn__conciliacao_codigo_banco(cm.id_externo) IS NOT NULL
                            AND fn__conciliacao_codigo_banco(cm.id_externo) <> v_cod)
    INTO v_n, v_n_fora, v_n_cod_dif
  FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
  WHERE cm.company_id = p_company_id
    AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
    AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
    AND l.status <> 'cancelado'
    AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
    AND NOT (cm.status = 'ignorado' AND cm.motivo_status IN ('duplicado_exato', 'duplicado_fitid'))
    AND cm.data_transacao = p_data
    AND round(cm.valor, 2) = v_val
    AND cm.descricao_normalizada = v_dn
    AND cm.natureza IS NOT DISTINCT FROM v_nat
    AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir)
    AND NOT (v_pluggy AND p_ids_no_arquivo IS NOT NULL AND l.origem = 'api_pluggy'
             AND NULLIF(cm.id_externo, '') IS NOT NULL AND NOT (cm.id_externo = ANY (p_ids_no_arquivo)));
  IF v_n >= GREATEST(COALESCE(p_n_no_arquivo, 1), 1) THEN
    -- Códigos do banco válidos e DIFERENTES com o mesmo conteúdo: pode ser outra operação → a pessoa decide.
    IF v_cod IS NOT NULL AND v_n_fora > 0 AND v_n_cod_dif = v_n_fora THEN
      RETURN QUERY SELECT 'possivel_duplicado'::text, 'codigo_banco_diferente'::text; RETURN;
    END IF;
    RETURN QUERY SELECT 'duplicado'::text, 'duplicado_exato'::text; RETURN;
  END IF;

  -- (b) CÓDIGO DO BANCO repetido (mesma conta+data+valor+natureza), descrição livre
  IF v_cod IS NOT NULL THEN
    SELECT count(*) INTO v_n
    FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
    WHERE cm.company_id = p_company_id
      AND cm.id_externo = v_cod
      AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
      AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
      AND l.status <> 'cancelado'
      AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
      AND NOT (cm.status = 'ignorado' AND cm.motivo_status IN ('duplicado_exato', 'duplicado_fitid'))
      AND cm.data_transacao = p_data
      AND round(cm.valor, 2) = v_val
      AND cm.natureza IS NOT DISTINCT FROM v_nat
      AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir);
    IF v_n >= GREATEST(COALESCE(p_n_codigo_no_arquivo, 1), 1) THEN
      RETURN QUERY SELECT 'duplicado'::text, 'duplicado_fitid'::text; RETURN;
    END IF;
  END IF;

  -- (c) AGENDADO
  IF p_data > CURRENT_DATE OR (p_fim_extrato IS NOT NULL AND p_data > p_fim_extrato) THEN
    RETURN QUERY SELECT 'agendado'::text, 'lancamento_futuro'::text; RETURN;
  END IF;

  -- (d) POSSÍVEL DUPLICADO: mesma conta+data+valor+natureza, descrição diferente, fora desta chamada
  SELECT count(*) INTO v_n
  FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
  WHERE cm.company_id = p_company_id
    AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
    AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
    AND l.status <> 'cancelado'
    AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
    AND cm.data_transacao = p_data
    AND round(cm.valor, 2) = v_val
    AND cm.natureza IS NOT DISTINCT FROM v_nat
    AND cm.descricao_normalizada <> v_dn
    AND NOT (cm.id = ANY (v_desta))
    AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir)
    AND NOT (v_pluggy AND l.origem = 'api_pluggy' AND NULLIF(cm.id_externo, '') IS NOT NULL
             AND cm.id_externo IS DISTINCT FROM v_ext);
  IF v_n > 0 THEN
    RETURN QUERY SELECT 'possivel_duplicado'::text, 'descricao_divergente'::text; RETURN;
  END IF;

  -- (e) POSSÍVEL DUPLICADO: mesma descrição/data/valor, entrada × saída trocada, fora desta chamada
  SELECT count(*) INTO v_n
  FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
  WHERE cm.company_id = p_company_id
    AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
    AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
    AND l.status <> 'cancelado'
    AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
    AND cm.data_transacao = p_data
    AND round(cm.valor, 2) = v_val
    AND cm.descricao_normalizada = v_dn
    AND cm.natureza IS DISTINCT FROM v_nat
    AND NOT (cm.id = ANY (v_desta))
    AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir);
  IF v_n > 0 THEN
    RETURN QUERY SELECT 'possivel_duplicado'::text, 'natureza_divergente'::text; RETURN;
  END IF;

  RETURN QUERY SELECT 'pendente'::text, NULL::text;
END; $function$;

COMMENT ON FUNCTION public.fn__conciliacao_classificar_entrada(uuid, uuid, uuid, date, numeric, text, text, text, text, integer, integer, date, uuid[], uuid, text[]) IS
  'P0 duplicidade zero (CEO 09/12): regra ÚNICA (RD-52) de classificação de linha de extrato — duplicado exato, duplicado pelo código do banco, agendado, possível duplicado, pendente. Usada por fn_conciliacao_criar_lote, fn_extrato_importar_sistema, sp_pluggy_promover_para_conciliacao e pelo gatilho de conciliacao_movimento.';

REVOKE ALL ON FUNCTION public.fn__conciliacao_classificar_entrada(uuid, uuid, uuid, date, numeric, text, text, text, text, integer, integer, date, uuid[], uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__conciliacao_classificar_entrada(uuid, uuid, uuid, date, numeric, text, text, text, text, integer, integer, date, uuid[], uuid, text[]) TO service_role;

-- ── 2) AGENDADO QUE LIQUIDOU (fix 3 da #8194), num lugar só para as três portas ───────────────────────────────
-- Fecha o 'agendado' da mesma conta com a mesma data+valor+descrição OU com o mesmo id (I4: o mesmo código voltou).
CREATE OR REPLACE FUNCTION public.fn__conciliacao_fechar_agendado(
  p_company_id uuid, p_conta_bancaria_id uuid, p_cartao_id uuid, p_data date, p_valor numeric, p_descricao text,
  p_id_externo text DEFAULT NULL)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_n int := 0; v_ext text := NULLIF(btrim(COALESCE(p_id_externo, '')), '');
BEGIN
  IF v_uid IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM user_companies uc WHERE uc.user_id = v_uid AND uc.company_id = p_company_id)
     AND NOT (p_company_id IN (SELECT get_user_company_ids()))
     AND NOT is_admin() THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode = '42501';
  END IF;
  UPDATE conciliacao_movimento cm
     SET status = 'ignorado', motivo_status = 'liquidou_no_extrato', updated_at = now()
    FROM conciliacao_lote l
   WHERE l.id = cm.lote_id
     AND cm.company_id = p_company_id
     AND cm.status = 'agendado'
     AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
     AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
     AND l.status <> 'cancelado'
     AND (
       (cm.data_transacao = p_data
        AND round(cm.valor, 2) = round(p_valor, 2)
        AND cm.descricao_normalizada = fn_normalizar_texto_alerta(btrim(COALESCE(p_descricao, ''))))
       OR (v_ext IS NOT NULL AND cm.id_externo = v_ext)
     );
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END; $function$;

REVOKE ALL ON FUNCTION public.fn__conciliacao_fechar_agendado(uuid, uuid, uuid, date, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__conciliacao_fechar_agendado(uuid, uuid, uuid, date, numeric, text, text) TO service_role;

-- ── 3) GATILHO: mesma regra para qualquer caminho fora das portas ──────────────────────────────────────────────
-- SECURITY DEFINER: chama o classificador (fechado a authenticated) com a visão da empresa inteira, não só das linhas
-- que a RLS do usuário mostra. Comportamento antigo preservado: limpa descrição, normaliza, natureza pela descrição
-- quando vazia, saldo informativo -> 'ignorado', futuro -> 'agendado'.
-- Fora das portas (I5): sem "arquivo" para contar repetição legítima, toda linha igual já gravada (inclusive no mesmo
-- lote) torna a nova um repetido — que entra como 'ignorado' com o motivo (visível, reincluível). Mesmo advisory lock
-- das portas, para duas gravações simultâneas não passarem juntas.
CREATE OR REPLACE FUNCTION public.fn_conciliacao_movimento_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_conta uuid; v_cartao uuid; v_origem text; v_fim date;
  v_status text; v_motivo text;
BEGIN
  NEW.descricao := trim(NEW.descricao);
  NEW.descricao_normalizada := fn_normalizar_texto_alerta(NEW.descricao);
  NEW.updated_at := now();

  IF TG_OP = 'INSERT' AND NEW.natureza IS NULL THEN
    NEW.natureza := fn_normalizar_natureza_ofx(NEW.descricao);
  END IF;

  IF TG_OP = 'INSERT' AND COALESCE(NEW.status, 'pendente') = 'pendente' THEN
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
    ELSIF COALESCE(current_setting('ps.conciliacao_classificado', true), '') <> 'on' THEN
      SELECT l.conta_bancaria_id, l.cartao_id, l.origem, l.periodo_fim
        INTO v_conta, v_cartao, v_origem, v_fim
        FROM conciliacao_lote l WHERE l.id = NEW.lote_id;
      PERFORM pg_advisory_xact_lock(hashtextextended('conc:' || NEW.company_id::text || ':' || COALESCE(v_conta::text,'') || ':' || COALESCE(v_cartao::text,''), 0));
      SELECT c.status_entrada, c.motivo INTO v_status, v_motivo
        FROM fn__conciliacao_classificar_entrada(
          NEW.company_id, v_conta, v_cartao, NEW.data_transacao, NEW.valor, NEW.natureza, NEW.descricao,
          NEW.id_externo, v_origem, 1, 1, v_fim, NULL, NEW.id, NULL) c;
      IF v_status = 'duplicado' THEN
        NEW.status := 'ignorado';
        NEW.motivo_status := v_motivo;
      ELSIF v_status IN ('possivel_duplicado', 'agendado') THEN
        NEW.status := v_status;
        NEW.motivo_status := v_motivo;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END; $function$;

-- Função de gatilho: ninguém chama direto (o gatilho dispara sem checar EXECUTE). Fecha para PUBLIC/anon.
REVOKE ALL ON FUNCTION public.fn_conciliacao_movimento_before() FROM PUBLIC, anon;

-- ── 4) PORTA 1 · ARQUIVO (fn_conciliacao_criar_lote): mesma assinatura e retorno da #8194 ────────────────────────
-- Toda linha do arquivo é gravada (I2: nada some). Duplicado exato e repetido pelo código entram como 'ignorado' com o
-- motivo; o resumo continua contando-os em ignorados_duplicados / duplicados_codigo_banco.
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
  v_dup_codigo int := 0;
  v_total_valor numeric := 0;
  v_existing_lote_id uuid; v_movimento jsonb;
  v_min_data date; v_max_data date; v_tipo_norm text;
  v_fitid text; v_data date; v_valor numeric; v_desc text; v_desc_norm text; v_nat text;
  v_n_arq int; v_n_cod int; v_mult jsonb; v_mult_cod jsonb; v_cod text;
  v_ids uuid[] := ARRAY[]::uuid[]; v_novo_id uuid;
  v_fim date; v_status text; v_motivo text;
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

  -- Serializa imports da mesma empresa+conta/cartao (mesma chave da API, da Pluggy e do gatilho).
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

  -- Quantas vezes cada chave exata (data|valor|descrição|natureza) e cada código (código|data|valor|natureza) vêm
  -- NESTE arquivo. Cada parte com COALESCE + separador fixo: nulo não colide com texto vazio.
  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_mult
  FROM (
    SELECT COALESCE(((m->>'data_transacao')::date)::text, '∅') || '|' || COALESCE(round((m->>'valor')::numeric, 2)::text, '∅')
           || '|' || COALESCE(fn_normalizar_texto_alerta(btrim(m->>'descricao')), '∅')
           || '|' || COALESCE(COALESCE(NULLIF(m->>'natureza',''), fn_normalizar_natureza_ofx(btrim(m->>'descricao'))), '∅') AS k,
           count(*)::int AS n
    FROM jsonb_array_elements(p_movimentos) m
    GROUP BY 1
  ) x;
  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_mult_cod
  FROM (
    SELECT fn__conciliacao_codigo_banco(m->>'id_externo') || '|' || COALESCE(((m->>'data_transacao')::date)::text, '∅')
           || '|' || COALESCE(round((m->>'valor')::numeric, 2)::text, '∅')
           || '|' || COALESCE(COALESCE(NULLIF(m->>'natureza',''), fn_normalizar_natureza_ofx(btrim(m->>'descricao'))), '∅') AS k,
           count(*)::int AS n
    FROM jsonb_array_elements(p_movimentos) m
    WHERE fn__conciliacao_codigo_banco(m->>'id_externo') IS NOT NULL
    GROUP BY 1
  ) x;

  -- As linhas abaixo já saem classificadas pela regra única: o gatilho não reclassifica.
  PERFORM set_config('ps.conciliacao_classificado', 'on', true);

  FOR v_movimento IN SELECT * FROM jsonb_array_elements(p_movimentos)
  LOOP
    v_recebidos := v_recebidos + 1;
    v_fitid := NULLIF(btrim(v_movimento->>'id_externo'), '');
    v_data  := (v_movimento->>'data_transacao')::date;
    v_valor := (v_movimento->>'valor')::numeric;
    v_desc  := btrim(v_movimento->>'descricao');
    v_desc_norm := fn_normalizar_texto_alerta(v_desc);
    v_nat   := COALESCE(NULLIF(v_movimento->>'natureza',''), fn_normalizar_natureza_ofx(v_desc));
    v_cod   := fn__conciliacao_codigo_banco(v_fitid);

    v_n_arq := (v_mult->>(COALESCE(v_data::text, '∅') || '|' || COALESCE(round(v_valor, 2)::text, '∅')
                          || '|' || COALESCE(v_desc_norm, '∅') || '|' || COALESCE(v_nat, '∅')))::int;
    v_n_cod := CASE WHEN v_cod IS NULL THEN 1 ELSE
               (v_mult_cod->>(v_cod || '|' || COALESCE(v_data::text, '∅') || '|' || COALESCE(round(v_valor, 2)::text, '∅')
                              || '|' || COALESCE(v_nat, '∅')))::int END;

    SELECT c.status_entrada, c.motivo INTO v_status, v_motivo
      FROM fn__conciliacao_classificar_entrada(
        p_company_id, p_conta_bancaria_id, p_cartao_id, v_data, v_valor, v_nat, v_desc, v_fitid,
        p_origem, COALESCE(v_n_arq, 1), COALESCE(v_n_cod, 1), v_fim, v_ids, NULL, NULL) c;

    IF v_lote_id IS NULL THEN
      INSERT INTO conciliacao_lote (company_id, tipo, origem, nome, arquivo_nome, arquivo_hash,
        importado_por, periodo_inicio, periodo_fim, conta_bancaria_id, cartao_id, operadora, status)
      VALUES (p_company_id, v_tipo_norm, p_origem, p_nome, p_arquivo_nome, p_arquivo_hash,
        v_user_id, COALESCE(p_periodo_inicio, v_min_data), COALESCE(p_periodo_fim, v_max_data),
        p_conta_bancaria_id, p_cartao_id, p_operadora, 'em_andamento')
      RETURNING id INTO v_lote_id;
    END IF;

    INSERT INTO conciliacao_movimento (lote_id, company_id, data_transacao, valor, descricao,
      natureza, id_externo, documento, parcela, adq_bandeira, adq_modalidade, status,
      motivo_status)
    VALUES (v_lote_id, p_company_id, v_data, v_valor, v_desc,
      v_nat, v_fitid,
      v_movimento->>'documento', v_movimento->>'parcela',
      v_movimento->>'adq_bandeira', v_movimento->>'adq_modalidade',
      CASE WHEN v_status = 'duplicado' THEN 'ignorado' ELSE v_status END,
      v_motivo)
    RETURNING id INTO v_novo_id;
    v_ids := v_ids || v_novo_id;

    IF v_status = 'duplicado' AND v_motivo = 'duplicado_exato' THEN
      v_ignorados := v_ignorados + 1; CONTINUE;
    ELSIF v_status = 'duplicado' THEN
      v_dup_codigo := v_dup_codigo + 1; CONTINUE;
    ELSIF v_status = 'agendado' THEN
      v_agendados := v_agendados + 1;
    ELSIF v_status = 'possivel_duplicado' THEN
      v_possiveis := v_possiveis + 1;
    ELSE
      v_novos := v_novos + 1;
      v_total_valor := v_total_valor + v_valor;
    END IF;

    -- (fix 3) AGENDADO QUE LIQUIDOU: o movimento real entrou; fecha o 'agendado' correspondente.
    IF v_status <> 'agendado' THEN
      v_agendados_liquidados := v_agendados_liquidados
        + fn__conciliacao_fechar_agendado(p_company_id, p_conta_bancaria_id, p_cartao_id, v_data, v_valor, v_desc, v_fitid);
    END IF;
  END LOOP;

  PERFORM set_config('ps.conciliacao_classificado', 'off', true);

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

  UPDATE conciliacao_lote SET total_movimentos = v_novos + v_possiveis,
    total_valor = v_total_valor, total_pendentes = v_novos, total_ignorados = v_ignorados + v_dup_codigo
   WHERE id = v_lote_id;

  RETURN jsonb_build_object('sucesso', true, 'lote_id', v_lote_id, 'tipo', v_tipo_norm,
    'total_recebidos', v_recebidos, 'importados_novos', v_novos, 'ignorados_duplicados', v_ignorados,
    'possiveis_duplicados', v_possiveis, 'agendados', v_agendados,
    'agendados_liquidados', v_agendados_liquidados,
    'duplicados_codigo_banco', v_dup_codigo,
    'total_valor', v_total_valor,
    'periodo_inicio', COALESCE(p_periodo_inicio, v_min_data), 'periodo_fim', COALESCE(p_periodo_fim, v_max_data),
    'saldo', v_saldo_res,
    'mensagem', CASE WHEN v_novos = 0 AND v_possiveis = 0 AND v_agendados = 0 THEN
        format('Nenhum lançamento novo. Os %s já existiam no sistema — ficaram em Ignorados, sem duplicar.', v_recebidos)
      ELSE trim(both ' ·' from concat_ws(' · ',
        CASE WHEN v_novos > 0 THEN format('%s novos importados', v_novos) ELSE NULL END,
        CASE WHEN v_ignorados > 0 THEN format('%s já existiam (em Ignorados)', v_ignorados) ELSE NULL END,
        CASE WHEN v_dup_codigo > 0 THEN format('%s repetidos pelo código do banco (em Ignorados)', v_dup_codigo) ELSE NULL END,
        CASE WHEN v_possiveis > 0 THEN format('%s parecem repetidos — confira', v_possiveis) ELSE NULL END,
        CASE WHEN v_agendados > 0 THEN format('%s agendados (entram quando liquidarem)', v_agendados) ELSE NULL END)) END);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('sucesso', false, 'erro', SQLERRM, 'detalhe', SQLSTATE);
END; $function$;

REVOKE ALL ON FUNCTION public.fn_conciliacao_criar_lote(uuid, text, text, text, text, text, text, jsonb, date, date, uuid, uuid, text, numeric, timestamptz, jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_criar_lote(uuid, text, text, text, text, text, text, jsonb, date, date, uuid, uuid, text, numeric, timestamptz, jsonb) TO authenticated, service_role;

-- ── 5) PORTA 2 · API DO BANCO (fn_extrato_importar_sistema): mesma assinatura, guarda, lote, lock e retorno ────
-- Sincronização automática: o duplicado exato NÃO é regravado (cada sync re-busca a janela; regravar criaria cópias a
-- cada execução). Repetido pelo código, possível duplicado e agendado são gravados com o motivo.
CREATE OR REPLACE FUNCTION public.fn_extrato_importar_sistema(p_company_id uuid, p_conta_bancaria_id uuid, p_provider text, p_movimentos jsonb, p_periodo_inicio date, p_periodo_fim date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lote_id uuid; v_mov jsonb; v_id_ext text; v_valor numeric; v_data date; v_desc text; v_dnorm text; v_nat text;
  v_inseridos integer := 0; v_ignorados integer := 0; v_avisos integer := 0; v_erros integer := 0;
  v_agendados integer := 0; v_dup_codigo integer := 0; v_liquidados integer := 0;
  v_primeiro_erro text := NULL; v_soma numeric := 0; v_n_arq int; v_n_cod int; v_cod text;
  v_mult jsonb; v_mult_cod jsonb; v_futuro boolean;
  v_ids uuid[] := ARRAY[]::uuid[]; v_novo_id uuid;
  v_status text; v_motivo text;
  v_origem text := 'api_' || COALESCE(p_provider, 'desconhecido');
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('sucesso', false, 'erro', 'company_id_ausente');
  END IF;
  IF NOT (v_interno OR auth.role()='service_role' OR p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode='42501';
  END IF;
  IF p_movimentos IS NULL OR jsonb_typeof(p_movimentos) <> 'array' THEN
    p_movimentos := '[]'::jsonb;
  END IF;

  -- Mesma chave de serialização de fn_conciliacao_criar_lote (empresa + conta, sem cartão).
  PERFORM pg_advisory_xact_lock(hashtextextended('conc:' || p_company_id::text || ':' || COALESCE(p_conta_bancaria_id::text,'') || ':', 0));

  SELECT id INTO v_lote_id
  FROM conciliacao_lote
  WHERE company_id = p_company_id
    AND tipo = 'bancario'
    AND origem = 'api_' || COALESCE(p_provider, 'desconhecido')
    AND conta_bancaria_id = p_conta_bancaria_id
    AND status = 'em_andamento'
    AND periodo_inicio = p_periodo_inicio
    AND periodo_fim = p_periodo_fim
  ORDER BY created_at DESC LIMIT 1;

  IF v_lote_id IS NULL THEN
    INSERT INTO conciliacao_lote
      (company_id, tipo, origem, nome, periodo_inicio, periodo_fim,
       conta_bancaria_id, total_movimentos, total_valor, total_pendentes,
       status, importado_por)
    VALUES
      (p_company_id, 'bancario', 'api_' || p_provider,
       format('%s · Extrato %s–%s', UPPER(p_provider),
              to_char(p_periodo_inicio, 'DD/MM'),
              to_char(p_periodo_fim, 'DD/MM')),
       p_periodo_inicio, p_periodo_fim,
       p_conta_bancaria_id, 0, 0, 0, 'em_andamento', NULL)
    RETURNING id INTO v_lote_id;
  END IF;

  -- Repetições NESTE pacote (linhas de data inválida ficam de fora; elas caem em erro no loop).
  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_mult
  FROM (
    SELECT COALESCE(d::text, '∅') || '|' || COALESCE(v::text, '∅') || '|' || COALESCE(dn, '∅') || '|' || COALESCE(nat, '∅') AS k,
           count(*)::int AS n
    FROM (
      SELECT CASE WHEN (m->>'data_transacao') ~ '^\d{4}-\d{2}-\d{2}' THEN (m->>'data_transacao')::date END AS d,
             round(COALESCE((m->>'valor')::numeric, 0), 2) AS v,
             CASE lower(COALESCE(m->>'natureza','')) WHEN 'debito' THEN 'debito' ELSE 'credito' END AS nat,
             fn_normalizar_texto_alerta(btrim(COALESCE(m->>'descricao',''))) AS dn
      FROM jsonb_array_elements(p_movimentos) m
    ) x
    WHERE d IS NOT NULL
    GROUP BY 1
  ) y;
  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_mult_cod
  FROM (
    SELECT cod || '|' || COALESCE(d::text, '∅') || '|' || COALESCE(v::text, '∅') || '|' || COALESCE(nat, '∅') AS k,
           count(*)::int AS n
    FROM (
      SELECT fn__conciliacao_codigo_banco(m->>'id_externo') AS cod,
             CASE WHEN (m->>'data_transacao') ~ '^\d{4}-\d{2}-\d{2}' THEN (m->>'data_transacao')::date END AS d,
             round(COALESCE((m->>'valor')::numeric, 0), 2) AS v,
             CASE lower(COALESCE(m->>'natureza','')) WHEN 'debito' THEN 'debito' ELSE 'credito' END AS nat
      FROM jsonb_array_elements(p_movimentos) m
    ) x
    WHERE d IS NOT NULL AND cod IS NOT NULL
    GROUP BY 1
  ) y;

  PERFORM set_config('ps.conciliacao_classificado', 'on', true);

  FOR v_mov IN SELECT * FROM jsonb_array_elements(p_movimentos)
  LOOP
    v_id_ext := NULLIF(v_mov->>'id_externo', '');
    v_valor  := COALESCE((v_mov->>'valor')::numeric, 0);
    v_desc   := COALESCE(v_mov->>'descricao', '');
    v_dnorm  := fn_normalizar_texto_alerta(btrim(v_desc));
    v_nat    := CASE lower(COALESCE(v_mov->>'natureza','')) WHEN 'debito' THEN 'debito' ELSE 'credito' END;
    BEGIN
      v_data := (v_mov->>'data_transacao')::date;
    EXCEPTION WHEN OTHERS THEN
      v_erros := v_erros + 1;
      IF v_primeiro_erro IS NULL THEN v_primeiro_erro := 'data_transacao inválida'; END IF;
      CONTINUE;
    END;
    v_futuro := v_data > CURRENT_DATE OR (p_periodo_fim IS NOT NULL AND v_data > p_periodo_fim);

    -- id estável do provedor, na mesma conta, em lote de API. I4: um 'agendado' com o mesmo id não segura a linha
    -- que já liquidou (ela entra e fecha o agendado); só segura outra linha ainda futura.
    IF v_id_ext IS NOT NULL AND EXISTS(
         SELECT 1 FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
         WHERE cm.company_id = p_company_id AND cm.id_externo = v_id_ext
           AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
           AND l.origem LIKE 'api\_%' AND l.status <> 'cancelado'
           AND (cm.status <> 'agendado' OR v_futuro)) THEN
      v_ignorados := v_ignorados + 1;
      CONTINUE;
    END IF;

    v_cod := fn__conciliacao_codigo_banco(v_id_ext);
    v_n_arq := (v_mult->>(COALESCE(v_data::text, '∅') || '|' || COALESCE(round(v_valor, 2)::text, '∅')
                          || '|' || COALESCE(v_dnorm, '∅') || '|' || COALESCE(v_nat, '∅')))::int;
    v_n_cod := CASE WHEN v_cod IS NULL THEN 1 ELSE
               (v_mult_cod->>(v_cod || '|' || COALESCE(v_data::text, '∅') || '|' || COALESCE(round(v_valor, 2)::text, '∅')
                              || '|' || COALESCE(v_nat, '∅')))::int END;

    -- Regra única: duplicado exato (também contra arquivo OFX da mesma conta), código do banco, agendado, possível.
    SELECT c.status_entrada, c.motivo INTO v_status, v_motivo
      FROM fn__conciliacao_classificar_entrada(
        p_company_id, p_conta_bancaria_id, NULL, v_data, v_valor, v_nat, v_desc, v_id_ext,
        v_origem, COALESCE(v_n_arq, 1), COALESCE(v_n_cod, 1), p_periodo_fim, v_ids, NULL, NULL) c;

    IF v_status = 'duplicado' AND v_motivo = 'duplicado_exato' THEN
      v_ignorados := v_ignorados + 1;
      CONTINUE;
    END IF;

    BEGIN
      INSERT INTO conciliacao_movimento
        (lote_id, company_id, data_transacao, valor, descricao,
         natureza, id_externo, documento, status, motivo_status)
      VALUES
        (v_lote_id, p_company_id, v_data, v_valor, v_desc,
         v_nat, v_id_ext, NULLIF(v_mov->>'documento', ''),
         CASE WHEN v_status = 'duplicado' THEN 'ignorado' ELSE v_status END, v_motivo)
      RETURNING id INTO v_novo_id;
      v_ids := v_ids || v_novo_id;
      IF v_status = 'duplicado' THEN
        v_dup_codigo := v_dup_codigo + 1;
      ELSIF v_status = 'agendado' THEN
        v_agendados := v_agendados + 1;
      ELSIF v_status = 'possivel_duplicado' THEN
        v_avisos := v_avisos + 1;
      ELSE
        v_inseridos := v_inseridos + 1;
        v_soma := v_soma + v_valor;
      END IF;
      IF v_status IN ('pendente', 'possivel_duplicado') THEN
        v_liquidados := v_liquidados
          + fn__conciliacao_fechar_agendado(p_company_id, p_conta_bancaria_id, NULL, v_data, v_valor, v_desc, v_id_ext);
      END IF;
    EXCEPTION
      WHEN OTHERS THEN
        v_erros := v_erros + 1;
        IF v_primeiro_erro IS NULL THEN v_primeiro_erro := SQLERRM; END IF;
    END;
  END LOOP;

  PERFORM set_config('ps.conciliacao_classificado', 'off', true);

  UPDATE conciliacao_lote
     SET total_movimentos = total_movimentos + v_inseridos,
         total_valor      = total_valor + v_soma,
         total_pendentes  = total_pendentes + v_inseridos,
         updated_at       = now()
   WHERE id = v_lote_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'lote_id', v_lote_id,
    'inseridos', v_inseridos,
    'ignorados_duplicados', v_ignorados,
    'possiveis_duplicados', v_avisos,
    'agendados', v_agendados,
    'agendados_liquidados', v_liquidados,
    'duplicados_codigo_banco', v_dup_codigo,
    'erros', v_erros,
    'primeiro_erro', v_primeiro_erro
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_extrato_importar_sistema(uuid, uuid, text, jsonb, date, date) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_extrato_importar_sistema(uuid, uuid, text, jsonb, date, date) TO authenticated, service_role;

-- ── 6) PORTA 3 · PLUGGY (sp_pluggy_promover_para_conciliacao): mesma assinatura, guarda, contas, lote e retorno ─
-- qtd_movimentos_inseridos conta só os 'pendente' (como antes); os demais vêm em campos próprios.
CREATE OR REPLACE FUNCTION public.sp_pluggy_promover_para_conciliacao(p_item_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item record;
  v_accounts_raw jsonb;
  v_transactions_raw jsonb;
  v_account jsonb;
  v_tx jsonb;
  v_conta_id uuid;
  v_lote_id uuid;
  v_acc_id text;
  v_acc_nome text;
  v_banco text;
  v_subtype text;
  v_qtd_contas int := 0;
  v_qtd_inseridas int := 0;
  v_qtd_ja_existiam int := 0;
  v_qtd_repetidos_conteudo int := 0;
  v_qtd_possiveis int := 0;
  v_qtd_agendados int := 0;
  v_qtd_dup_codigo int := 0;
  v_id_ext text;
  v_valor numeric;
  v_natureza text;
  v_data date;
  v_desc text;
  v_n_arq int;
  v_ids_arq text[];
  v_mult jsonb;
  v_k text;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_novo_id uuid;
  v_status text;
  v_motivo text;
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
BEGIN
  SELECT id, company_id, metadata, pluggy_item_id INTO v_item
  FROM wealth_pluggy_items WHERE id = p_item_id;
  IF v_item IS NULL OR COALESCE(v_item.metadata->>'contexto','') <> 'financeiro' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Item nao e contexto financeiro');
  END IF;
  IF NOT (v_interno OR auth.role()='service_role' OR v_item.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode='42501';
  END IF;

  SELECT payload INTO v_accounts_raw
  FROM wealth_pluggy_raw
  WHERE item_id = p_item_id AND tipo_payload = 'accounts'
  ORDER BY recebido_em DESC LIMIT 1;

  SELECT payload INTO v_transactions_raw
  FROM wealth_pluggy_raw
  WHERE item_id = p_item_id AND tipo_payload = 'transactions'
  ORDER BY recebido_em DESC LIMIT 1;

  IF v_accounts_raw IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem raw accounts ainda; aguarde sync');
  END IF;

  -- Repetições no pacote, por conta da Pluggy, + os ids que vêm com cada chave.
  SELECT COALESCE(jsonb_object_agg(k, jsonb_build_object('n', n_arq, 'ids', to_jsonb(ids))), '{}'::jsonb) INTO v_mult
  FROM (
    SELECT COALESCE(acc, '∅') || '|' || COALESCE(d::text, '∅') || '|' || COALESCE(v::text, '∅') || '|' || COALESCE(nat, '∅')
           || '|' || COALESCE(dn, '∅') AS k,
           count(*)::int AS n_arq, array_agg(idx) AS ids
    FROM (
      SELECT t->>'accountId' AS acc,
             COALESCE((t->>'date')::date, CURRENT_DATE) AS d,
             round(abs(COALESCE(NULLIF(t->>'amount','')::numeric, 0)), 2) AS v,
             CASE WHEN COALESCE(NULLIF(t->>'amount','')::numeric, 0) >= 0 THEN 'credito' ELSE 'debito' END AS nat,
             fn_normalizar_texto_alerta(btrim(COALESCE(t->>'description', t->>'descriptionRaw', '—'))) AS dn,
             'pluggy:' || (t->>'id') AS idx
      FROM jsonb_array_elements(COALESCE(v_transactions_raw->'results', '[]'::jsonb)) t
    ) x
    GROUP BY 1
  ) y;

  FOR v_account IN
    SELECT * FROM jsonb_array_elements(COALESCE(v_accounts_raw->'results', '[]'::jsonb))
    WHERE (value->>'type') = 'BANK'
  LOOP
    v_acc_id   := v_account->>'id';
    v_acc_nome := COALESCE(v_account->>'name', v_account->>'marketingName', 'Conta bancaria');
    v_subtype  := v_account->>'subtype';
    v_banco    := COALESCE(v_account->'bankData'->>'transferNumber', v_account->>'number', '');
    v_qtd_contas := v_qtd_contas + 1;

    SELECT id INTO v_conta_id
    FROM erp_banco_contas
    WHERE company_id = v_item.company_id AND pluggy_account_id = v_acc_id;

    IF v_conta_id IS NULL THEN
      INSERT INTO erp_banco_contas (
        company_id, nome, banco, conta, tipo_conta,
        saldo_inicial, saldo_atual, ativo,
        incluir_no_fluxo, soma_no_saldo, incluir_no_resumo,
        pluggy_item_id, pluggy_account_id
      ) VALUES (
        v_item.company_id,
        v_acc_nome,
        COALESCE(v_account->>'marketingName', ''),
        v_banco,
        LOWER(COALESCE(v_subtype, 'corrente')),
        COALESCE(NULLIF(v_account->>'balance','')::numeric, 0),
        COALESCE(NULLIF(v_account->>'balance','')::numeric, 0),
        true, true, true, true,
        v_item.pluggy_item_id,
        v_acc_id
      ) RETURNING id INTO v_conta_id;
    ELSE
      UPDATE erp_banco_contas SET
        saldo_atual = COALESCE(NULLIF(v_account->>'balance','')::numeric, saldo_atual),
        updated_at  = now()
      WHERE id = v_conta_id;
    END IF;

    -- Serializa por empresa+conta (mesma chave de fn_extrato_importar_sistema, fn_conciliacao_criar_lote e do gatilho).
    PERFORM pg_advisory_xact_lock(hashtextextended('conc:' || v_item.company_id::text || ':' || v_conta_id::text || ':', 0));

    SELECT id INTO v_lote_id
    FROM conciliacao_lote
    WHERE company_id = v_item.company_id
      AND conta_bancaria_id = v_conta_id
      AND origem = 'api_pluggy'
      AND status = 'aberto'
    LIMIT 1;
    IF v_lote_id IS NULL THEN
      INSERT INTO conciliacao_lote (
        company_id, tipo, origem, nome, conta_bancaria_id, status
      ) VALUES (
        v_item.company_id, 'bancario', 'api_pluggy',
        'Pluggy · ' || v_acc_nome,
        v_conta_id, 'aberto'
      ) RETURNING id INTO v_lote_id;
    END IF;

    IF v_transactions_raw IS NOT NULL THEN
      PERFORM set_config('ps.conciliacao_classificado', 'on', true);
      FOR v_tx IN
        SELECT * FROM jsonb_array_elements(COALESCE(v_transactions_raw->'results', '[]'::jsonb))
        WHERE (value->>'accountId') = v_acc_id
      LOOP
        v_id_ext   := 'pluggy:' || (v_tx->>'id');
        v_valor    := COALESCE(NULLIF(v_tx->>'amount','')::numeric, 0);
        v_natureza := CASE WHEN v_valor >= 0 THEN 'credito' ELSE 'debito' END;
        v_valor    := ABS(v_valor);
        v_data     := COALESCE((v_tx->>'date')::date, CURRENT_DATE);
        v_desc     := COALESCE(v_tx->>'description', v_tx->>'descriptionRaw', '—');

        -- id 'pluggy:<id>' é único de verdade na Pluggy: já existe na empresa = já promovido. I4: um 'agendado' com o
        -- mesmo id não segura a linha que já liquidou (ela entra e fecha o agendado).
        IF EXISTS (SELECT 1 FROM conciliacao_movimento cm
                    WHERE cm.company_id = v_item.company_id AND cm.id_externo = v_id_ext
                      AND (cm.status <> 'agendado' OR v_data > CURRENT_DATE)) THEN
          v_qtd_ja_existiam := v_qtd_ja_existiam + 1;
          CONTINUE;
        END IF;

        v_k := COALESCE(v_acc_id, '∅') || '|' || COALESCE(v_data::text, '∅') || '|' || COALESCE(round(v_valor, 2)::text, '∅')
               || '|' || COALESCE(v_natureza, '∅') || '|' || COALESCE(fn_normalizar_texto_alerta(btrim(v_desc)), '∅');
        v_n_arq := (v_mult->v_k->>'n')::int;
        v_ids_arq := ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_mult->v_k->'ids', '[]'::jsonb)));

        -- Regra única: a mesma transação já entrou por arquivo OFX ou pela API do banco = não duplica.
        SELECT c.status_entrada, c.motivo INTO v_status, v_motivo
          FROM fn__conciliacao_classificar_entrada(
            v_item.company_id, v_conta_id, NULL, v_data, v_valor, v_natureza, v_desc, v_id_ext,
            'api_pluggy', COALESCE(v_n_arq, 1), 1, NULL, v_ids, NULL, v_ids_arq) c;

        IF v_status = 'duplicado' AND v_motivo = 'duplicado_exato' THEN
          v_qtd_ja_existiam := v_qtd_ja_existiam + 1;
          v_qtd_repetidos_conteudo := v_qtd_repetidos_conteudo + 1;
          CONTINUE;
        END IF;

        INSERT INTO conciliacao_movimento (
          lote_id, company_id,
          data_transacao, valor, natureza, descricao, id_externo, status, motivo_status
        ) VALUES (
          v_lote_id, v_item.company_id,
          v_data, v_valor, v_natureza,
          v_desc,
          v_id_ext,
          CASE WHEN v_status = 'duplicado' THEN 'ignorado' ELSE v_status END,
          v_motivo
        ) RETURNING id INTO v_novo_id;
        v_ids := v_ids || v_novo_id;
        IF v_status = 'duplicado' THEN
          v_qtd_dup_codigo := v_qtd_dup_codigo + 1;
        ELSIF v_status = 'possivel_duplicado' THEN
          v_qtd_possiveis := v_qtd_possiveis + 1;
        ELSIF v_status = 'agendado' THEN
          v_qtd_agendados := v_qtd_agendados + 1;
        ELSE
          v_qtd_inseridas := v_qtd_inseridas + 1;
        END IF;
        IF v_status IN ('pendente', 'possivel_duplicado') THEN
          PERFORM fn__conciliacao_fechar_agendado(v_item.company_id, v_conta_id, NULL, v_data, v_valor, v_desc, v_id_ext);
        END IF;
      END LOOP;
      PERFORM set_config('ps.conciliacao_classificado', 'off', true);
    END IF;
  END LOOP;

  UPDATE wealth_pluggy_items
  SET metadata = COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('last_conciliacao_em', now())
  WHERE id = p_item_id;

  RETURN jsonb_build_object(
    'ok', true,
    'qtd_contas_bank', v_qtd_contas,
    'qtd_movimentos_inseridos', v_qtd_inseridas,
    'qtd_movimentos_ja_existiam', v_qtd_ja_existiam,
    'qtd_repetidos_por_conteudo', v_qtd_repetidos_conteudo,
    'qtd_possiveis_duplicados', v_qtd_possiveis,
    'qtd_agendados', v_qtd_agendados,
    'qtd_duplicados_codigo_banco', v_qtd_dup_codigo,
    'tabela_alvo', 'erp_banco_contas'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.sp_pluggy_promover_para_conciliacao(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.sp_pluggy_promover_para_conciliacao(uuid) TO authenticated, service_role;

-- ── 7) AJUDA "?" (RD-95) dos avisos novos ─────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('conciliacao.motivo_repetido_codigo_banco','/dashboard/financeiro/conciliacao','Ignorados','Repetido pelo código do banco',
  'Nada — confira e, só se for outra operação, use “Reincluir”.',
  'O banco manda em cada lançamento um código próprio. Quando chega de novo o MESMO código, na mesma conta, data, valor e tipo (entrada/saída), é o mesmo lançamento — mesmo que o texto tenha mudado. Ele fica aqui, fora da conciliação, para o dinheiro não ser baixado duas vezes.',
  'Extrato de 01 a 15 e outro de 10 a 31 do mesmo mês: o PIX do dia 12 vem nos dois, com o mesmo código e o texto “PIX RECEBIDO” num e “TRANSF PIX” no outro.',
  'Reincluir sem conferir e conciliar o mesmo PIX com dois títulos.','todas',16,'publicado'),
 ('conciliacao.motivo_repetido_exato','/dashboard/financeiro/conciliacao','Ignorados','Repetido (já estava no extrato)',
  'Nada — confira e, só se for outra operação, use “Reincluir”.',
  'Ao importar um arquivo do banco, o lançamento que já existia na mesma conta (mesma data, valor, tipo e descrição) é guardado aqui em vez de entrar em dobro — você vê e pode reincluir. Se o arquivo traz dois lançamentos iguais de verdade (ex.: dois PIX iguais no mesmo dia), os dois entram. Na sincronização automática com o banco, o que já existe não é gravado de novo a cada sincronização; aparece só na contagem do resumo.',
  'Extrato de 01 a 15 importado de novo junto com o de 10 a 31: os lançamentos de 10 a 15 vêm para cá.',
  'Achar que sumiu: o do arquivo fica aqui, com o motivo, e pode voltar com “Reincluir”.','todas',17,'publicado'),
 ('conciliacao.possivel_duplicado_natureza','/dashboard/financeiro/conciliacao','Lançamentos','Entrada e saída trocadas',
  'Nada — decida “É o mesmo (ignorar)” ou “É outro (manter)”.',
  'Já existe um lançamento com a mesma conta, data, valor e descrição, mas registrado como entrada num e saída no outro. Pode ser o mesmo lançamento gravado com o tipo errado, ou uma devolução. Fica fora da conciliação automática até você decidir.',
  'Tarifa de R$ 12,90 de 05/12 que aparece como saída no extrato novo e como entrada num registro antigo.',
  'Manter os dois sem conferir e o saldo da conta ficar diferente do banco.','todas',18,'publicado'),
 ('conciliacao.possivel_duplicado_codigo','/dashboard/financeiro/conciliacao','Lançamentos','Mesmo lançamento, código do banco diferente',
  'Nada — decida “É o mesmo (ignorar)” ou “É outro (manter)”.',
  'Já existe um lançamento igual (mesma conta, data, valor, tipo e descrição), mas o banco mandou um código diferente para cada um. Pode ser o mesmo lançamento que o banco renumerou numa nova exportação, ou duas operações iguais. Não descartamos sozinhos: fica fora da conciliação automática até você decidir.',
  'Duas tarifas de R$ 2,50 no mesmo dia, com códigos 4471 e 4472, em extratos de semanas diferentes.',
  'Ignorar sem olhar e deixar de lançar uma tarifa que foi cobrada duas vezes.','todas',19,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, status = EXCLUDED.status;
