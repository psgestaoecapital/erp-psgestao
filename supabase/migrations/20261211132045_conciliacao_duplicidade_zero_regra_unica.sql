-- fix(conciliacao · P0 duplicidade zero): regra única em todas as entradas + código do banco (FITID) + trava no banco
-- Ordem do CEO 09/12 (erp_contexto_projeto 0125ab98): nunca mais, em nenhuma empresa, entra PIX/recebimento/pagamento
-- duplicado no extrato. GENÉRICO: toda empresa, todo banco, toda origem (arquivo OFX/CSV, API de banco, Pluggy).
-- Base: #8194 (fn_conciliacao_criar_lote com duplicado exato / possível duplicado / agendado / trava ao conciliar),
-- renumerada pelo conserto #8277 para 20261211120345 — esta migration roda DEPOIS dela e não refaz nada dela além
-- do que está abaixo.
--
-- B1) REGRA ÚNICA (RD-52): a classificação de cada linha que entra no extrato sai de UM lugar só,
--     fn__conciliacao_classificar_entrada, usada pelas três portas de entrada:
--       · fn_conciliacao_criar_lote          (arquivo OFX/CSV/fatura — tela)
--       · fn_extrato_importar_sistema        (API do banco — sync)
--       · sp_pluggy_promover_para_conciliacao (Pluggy)
--     As duas últimas NÃO aplicavam a regra (a API contava até 'agendado' e não marcava possível duplicado; a Pluggy só
--     olhava o id dela). Assinaturas, permissões, retorno e o resto do comportamento ficam iguais; o retorno só GANHA
--     chaves novas (agendados, possíveis, repetidos pelo código do banco).
-- B2) CÓDIGO DO BANCO (FITID): mesmo código + mesma conta + mesma data + mesmo valor + mesma natureza = DUPLICADO,
--     independente da descrição. Por que não "só o código": no banco há 82 códigos de OFX que o banco REAPROVEITA entre
--     exportações para lançamentos DIFERENTES (outra data e outro valor) — só o código derrubaria lançamento real.
--     O código só vale quando é estável: vazio, UUID (formato 8-4-4-4-12) e o "data-valor-aleatório" do importador
--     antigo NÃO contam como código do banco. Conferido no importador: o nosso código NÃO gera id (ofx-parser.ts,
--     UploadOfxArea.tsx e inbox/page.tsx usam FITID > CHECKNUM > REFNUM ou vazio); os 565 UUIDs v4 gravados vêm do
--     PRÓPRIO ARQUIVO (o banco gera um UUID novo a cada exportação: 0 repetidos entre lotes, 78 chaves iguais com UUIDs
--     diferentes) — por isso não servem para reconhecer a mesma transação.
--     O duplicado pelo código entra como 'ignorado' (motivo 'duplicado_fitid'), visível na aba Ignorados e reversível
--     ("Reincluir"), em vez de sumir — protege o caso raro de o banco reaproveitar o código no mesmo dia e valor.
-- B3) DEFESA NO BANCO: o gatilho BEFORE INSERT de conciliacao_movimento aplica a MESMA classificação a qualquer caminho
--     futuro que grave direto na tabela (o lote faz o papel do arquivo para contar repetições legítimas). As três portas
--     oficiais já classificam linha a linha e marcam a transação ('ps.conciliacao_classificado'); o gatilho respeita a
--     classificação delas (não reclassifica), então nada muda para elas. Só linha 'pendente' é reclassificada: linha que
--     já chega com status (seed, conciliado, ignorado) é respeitada. Duplicado vira 'ignorado' com o motivo (nunca some).
-- B4) Ajuda "?" (RD-95) para os avisos novos.
--
-- Sem DML em dado de cliente. Sem DROP. Idempotente (CREATE OR REPLACE / ON CONFLICT).

-- ── 1) CLASSIFICADOR ÚNICO ─────────────────────────────────────────────────────────────────────────────────────
-- Devolve (status_entrada, motivo):
--   ('duplicado','duplicado_exato')          mesma conta+data+valor+natureza+descrição e o banco já tem tantas quantas o
--                                            arquivo traz (multiplicidade: 2 PIX iguais no mesmo arquivo entram os 2)
--   ('duplicado','duplicado_fitid')          mesmo código do banco + conta + data + valor + natureza (descrição livre)
--   ('agendado','lancamento_futuro')         data depois do fim do extrato ou de hoje
--   ('possivel_duplicado','descricao_divergente')  mesma conta+data+valor+natureza, descrição diferente, de OUTRA importação
--   ('possivel_duplicado','natureza_divergente')   mesma conta+data+valor+descrição, entrada/saída trocada, de OUTRA importação
--   ('pendente', NULL)                       novo
-- Parâmetros de contagem:
--   p_n_no_arquivo  quantas vezes a chave aparece no arquivo/pacote (modo das portas oficiais: conta TODAS as
--                   importações, inclusive o que esta mesma importação já gravou — regra da #8194).
--                   NULL + p_lote_atual = modo gatilho: o próprio lote é o "arquivo" (repetições dentro dele) e a
--                   comparação é com os OUTROS lotes.
--   p_lote_atual    lote que está sendo preenchido: o possível duplicado nunca compara o arquivo com ele mesmo.
--   p_ids_no_arquivo  (API) ids do provedor que vêm no pacote com a mesma chave. Linha da MESMA origem de API com id
--                   diferente e FORA do pacote é outra transação (id estável do provedor) e não conta na repetição.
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
  p_fim_extrato date DEFAULT NULL,
  p_lote_atual uuid DEFAULT NULL,
  p_movimento_excluir uuid DEFAULT NULL,
  p_ids_no_arquivo text[] DEFAULT NULL)
 RETURNS TABLE(status_entrada text, motivo text)
 LANGUAGE plpgsql
 -- VOLATILE de propósito: precisa enxergar o que a mesma importação acabou de gravar (linha a linha).
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_dn text := fn_normalizar_texto_alerta(btrim(COALESCE(p_descricao, '')));
  v_val numeric := round(p_valor, 2);
  v_nat text := NULLIF(btrim(COALESCE(p_natureza, '')), '');
  v_fitid text := NULLIF(btrim(COALESCE(p_id_externo, '')), '');
  v_api boolean := COALESCE(p_origem, '') LIKE 'api\_%';
  v_modo_lote boolean := p_n_no_arquivo IS NULL AND p_lote_atual IS NOT NULL;
  v_n_arq int;
  v_n int;
BEGIN
  -- Guarda: com usuário logado, só a empresa dele (as portas oficiais já checaram; aqui é defesa em profundidade).
  IF v_uid IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM user_companies uc WHERE uc.user_id = v_uid AND uc.company_id = p_company_id)
     AND NOT (p_company_id IN (SELECT get_user_company_ids()))
     AND NOT is_admin() THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode = '42501';
  END IF;
  IF p_company_id IS NULL OR p_data IS NULL OR p_valor IS NULL THEN
    RETURN QUERY SELECT 'pendente'::text, NULL::text; RETURN;
  END IF;

  -- Multiplicidade: quantas vezes a chave vem no "arquivo".
  IF v_modo_lote THEN
    SELECT count(*) + 1 INTO v_n_arq
    FROM conciliacao_movimento cm
    WHERE cm.lote_id = p_lote_atual
      AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir)
      AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
      AND cm.data_transacao = p_data AND round(cm.valor, 2) = v_val
      AND cm.descricao_normalizada = v_dn AND cm.natureza IS NOT DISTINCT FROM v_nat;
  ELSE
    v_n_arq := GREATEST(COALESCE(p_n_no_arquivo, 1), 1);
  END IF;

  -- (a) DUPLICADO EXATO: conta TODOS os status menos 'agendado' (e o futuro antigo), inclusive 'ignorado' = já visto.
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
    AND cm.natureza IS NOT DISTINCT FROM v_nat
    AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir)
    AND (NOT v_modo_lote OR cm.lote_id <> p_lote_atual)
    AND NOT (v_api AND p_ids_no_arquivo IS NOT NULL AND l.origem = p_origem
             AND NULLIF(cm.id_externo, '') IS NOT NULL AND NOT (cm.id_externo = ANY (p_ids_no_arquivo)));
  IF v_n >= v_n_arq THEN
    RETURN QUERY SELECT 'duplicado'::text, 'duplicado_exato'::text; RETURN;
  END IF;

  -- (b) CÓDIGO DO BANCO (FITID estável) repetido na mesma conta, mesma data/valor/natureza = duplicado.
  IF v_fitid IS NOT NULL
     AND v_fitid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND v_fitid !~ '^\d{4}-\d{2}-\d{2}-' THEN
    SELECT count(*) INTO v_n
    FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
    WHERE cm.company_id = p_company_id
      AND cm.id_externo = v_fitid
      AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
      AND l.cartao_id IS NOT DISTINCT FROM p_cartao_id
      AND l.status <> 'cancelado'
      AND NOT (cm.status = 'agendado' OR (cm.status = 'ignorado' AND cm.motivo_status = 'lancamento_futuro'))
      AND cm.data_transacao = p_data
      AND round(cm.valor, 2) = v_val
      AND cm.natureza IS NOT DISTINCT FROM v_nat
      AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir);
    IF v_n > 0 THEN
      RETURN QUERY SELECT 'duplicado'::text, 'duplicado_fitid'::text; RETURN;
    END IF;
  END IF;

  -- (c) AGENDADO: data depois do fim do extrato ou depois de hoje.
  IF p_data > CURRENT_DATE OR (p_fim_extrato IS NOT NULL AND p_data > p_fim_extrato) THEN
    RETURN QUERY SELECT 'agendado'::text, 'lancamento_futuro'::text; RETURN;
  END IF;

  -- (d) POSSÍVEL DUPLICADO: outra importação tem a mesma conta+data+valor+natureza com descrição diferente.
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
    AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir)
    AND (p_lote_atual IS NULL OR cm.lote_id <> p_lote_atual)
    AND NOT (v_api AND p_ids_no_arquivo IS NOT NULL AND l.origem = p_origem
             AND NULLIF(cm.id_externo, '') IS NOT NULL AND NOT (cm.id_externo = ANY (p_ids_no_arquivo)));
  IF v_n > 0 THEN
    RETURN QUERY SELECT 'possivel_duplicado'::text, 'descricao_divergente'::text; RETURN;
  END IF;

  -- (e) POSSÍVEL DUPLICADO: mesma conta+data+valor+descrição, mas entrada/saída trocada (lançamento antigo gravado
  --     com a natureza errada). Não some e não duplica: fica para a pessoa decidir.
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
    AND (p_movimento_excluir IS NULL OR cm.id <> p_movimento_excluir)
    AND (p_lote_atual IS NULL OR cm.lote_id <> p_lote_atual);
  IF v_n > 0 THEN
    RETURN QUERY SELECT 'possivel_duplicado'::text, 'natureza_divergente'::text; RETURN;
  END IF;

  RETURN QUERY SELECT 'pendente'::text, NULL::text;
END; $function$;

COMMENT ON FUNCTION public.fn__conciliacao_classificar_entrada(uuid, uuid, uuid, date, numeric, text, text, text, text, integer, date, uuid, uuid, text[]) IS
  'P0 duplicidade zero (CEO 09/12): regra ÚNICA (RD-52) de classificação de linha de extrato — duplicado exato, duplicado pelo código do banco, agendado, possível duplicado, pendente. Usada por fn_conciliacao_criar_lote, fn_extrato_importar_sistema, sp_pluggy_promover_para_conciliacao e pelo gatilho de conciliacao_movimento.';

REVOKE ALL ON FUNCTION public.fn__conciliacao_classificar_entrada(uuid, uuid, uuid, date, numeric, text, text, text, text, integer, date, uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__conciliacao_classificar_entrada(uuid, uuid, uuid, date, numeric, text, text, text, text, integer, date, uuid, uuid, text[]) TO service_role;

-- ── 2) AGENDADO QUE LIQUIDOU (fix 3 da #8194), num lugar só para as três portas ───────────────────────────────
CREATE OR REPLACE FUNCTION public.fn__conciliacao_fechar_agendado(
  p_company_id uuid, p_conta_bancaria_id uuid, p_cartao_id uuid, p_data date, p_valor numeric, p_descricao text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_n int := 0;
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
     AND cm.data_transacao = p_data
     AND round(cm.valor, 2) = round(p_valor, 2)
     AND cm.descricao_normalizada = fn_normalizar_texto_alerta(btrim(COALESCE(p_descricao, '')));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END; $function$;

REVOKE ALL ON FUNCTION public.fn__conciliacao_fechar_agendado(uuid, uuid, uuid, date, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__conciliacao_fechar_agendado(uuid, uuid, uuid, date, numeric, text) TO service_role;

-- ── 3) GATILHO (B3): mesma regra para qualquer caminho futuro ──────────────────────────────────────────────────
-- SECURITY DEFINER: o gatilho chama o classificador (fechado a authenticated) com a visão da empresa inteira, não só
-- das linhas que a RLS do usuário mostra. Comportamento antigo preservado: limpa descrição, normaliza, natureza pela
-- descrição quando vazia, saldo informativo -> 'ignorado', futuro -> 'agendado'.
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
      -- Caminho que NÃO passou pelas portas oficiais: classifica aqui, com o lote no papel do arquivo.
      SELECT l.conta_bancaria_id, l.cartao_id, l.origem, l.periodo_fim
        INTO v_conta, v_cartao, v_origem, v_fim
        FROM conciliacao_lote l WHERE l.id = NEW.lote_id;
      SELECT c.status_entrada, c.motivo INTO v_status, v_motivo
        FROM fn__conciliacao_classificar_entrada(
          NEW.company_id, v_conta, v_cartao, NEW.data_transacao, NEW.valor, NEW.natureza, NEW.descricao,
          NEW.id_externo, v_origem, NULL, v_fim, NEW.lote_id, NEW.id, NULL) c;
      IF v_status = 'duplicado' THEN
        NEW.status := 'ignorado';           -- nunca some: fica em Ignorados com o motivo, reversível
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

-- ── 4) PORTA 1 · ARQUIVO (fn_conciliacao_criar_lote): mesma assinatura e retorno da #8194, classificação pela regra única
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
  v_n_arq int; v_mult jsonb;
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

  -- Serializa imports da mesma empresa+conta/cartao (mesma chave da API e da Pluggy).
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

  -- O lote nasce só quando a 1ª linha útil vai ser gravada (antes nascia sempre e era apagado se nada entrasse;
  -- o resultado para quem chama é o mesmo: arquivo todo repetido = nenhum lote).

  -- Quantas vezes cada chave (data + valor + descricao normalizada + natureza) vem NESTE arquivo.
  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_mult
  FROM (
    SELECT concat_ws('|', (m->>'data_transacao')::date, round((m->>'valor')::numeric, 2),
                     fn_normalizar_texto_alerta(btrim(m->>'descricao')),
                     COALESCE(NULLIF(m->>'natureza',''), fn_normalizar_natureza_ofx(btrim(m->>'descricao')))) AS k,
           count(*)::int AS n
    FROM jsonb_array_elements(p_movimentos) m
    GROUP BY 1
  ) x;

  -- As linhas abaixo já saem classificadas pela regra única: o gatilho não reclassifica (B3).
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

    v_n_arq := (v_mult->>concat_ws('|', v_data, round(v_valor, 2), v_desc_norm, v_nat))::int;

    SELECT c.status_entrada, c.motivo INTO v_status, v_motivo
      FROM fn__conciliacao_classificar_entrada(
        p_company_id, p_conta_bancaria_id, p_cartao_id, v_data, v_valor, v_nat, v_desc, v_fitid,
        p_origem, COALESCE(v_n_arq, 1), v_fim, v_lote_id, NULL, NULL) c;

    IF v_status = 'duplicado' AND v_motivo = 'duplicado_exato' THEN
      v_ignorados := v_ignorados + 1; CONTINUE;
    END IF;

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
      v_motivo);

    IF v_status = 'duplicado' THEN          -- mesmo código do banco: fica em Ignorados, reversível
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
        + fn__conciliacao_fechar_agendado(p_company_id, p_conta_bancaria_id, p_cartao_id, v_data, v_valor, v_desc);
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

  -- Nenhuma linha util (nem novo, nem possivel, nem agendado, nem repetido pelo código): nenhum lote foi criado.
  IF v_lote_id IS NULL THEN
    RETURN jsonb_build_object('sucesso', true, 'lote_id', NULL,
      'total_recebidos', v_recebidos, 'importados_novos', 0, 'ignorados_duplicados', v_ignorados,
      'possiveis_duplicados', 0, 'agendados', 0, 'duplicados_codigo_banco', 0,
      'total_valor', 0, 'saldo', v_saldo_res,
      'mensagem', format('Nenhum lançamento novo. Todos os %s já existiam no sistema (ignorados, sem duplicar).', v_recebidos));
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
    'mensagem', trim(both ' ·' from concat_ws(' · ',
      CASE WHEN v_novos > 0 THEN format('%s novos importados', v_novos) ELSE NULL END,
      CASE WHEN v_ignorados > 0 THEN format('%s já existiam (ignorados)', v_ignorados) ELSE NULL END,
      CASE WHEN v_dup_codigo > 0 THEN format('%s repetidos pelo código do banco (em Ignorados)', v_dup_codigo) ELSE NULL END,
      CASE WHEN v_possiveis > 0 THEN format('%s parecem repetidos — confira', v_possiveis) ELSE NULL END,
      CASE WHEN v_agendados > 0 THEN format('%s agendados (entram quando liquidarem)', v_agendados) ELSE NULL END)));
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('sucesso', false, 'erro', SQLERRM, 'detalhe', SQLSTATE);
END; $function$;

REVOKE ALL ON FUNCTION public.fn_conciliacao_criar_lote(uuid, text, text, text, text, text, text, jsonb, date, date, uuid, uuid, text, numeric, timestamptz, jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_criar_lote(uuid, text, text, text, text, text, text, jsonb, date, date, uuid, uuid, text, numeric, timestamptz, jsonb) TO authenticated, service_role;

-- ── 5) PORTA 2 · API DO BANCO (fn_extrato_importar_sistema): mesma assinatura, guarda, lote, lock e retorno ────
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
  v_primeiro_erro text := NULL; v_soma numeric := 0; v_n_arq int; v_ids text[]; v_mult jsonb; v_k text;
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

  -- Ocorrências de cada chave de conteúdo NESTE pacote + os ids do provedor que vêm com ela
  -- (ignora linhas de data inválida; elas caem em erro no loop).
  SELECT COALESCE(jsonb_object_agg(concat_ws('|', d, v, nat, dn),
           jsonb_build_object('n', n_arq, 'ids', to_jsonb(ids))), '{}'::jsonb) INTO v_mult
  FROM (
    SELECT d, v, nat, dn, count(*)::int AS n_arq,
           array_remove(array_agg(idx), NULL) AS ids
    FROM (
      SELECT CASE WHEN (m->>'data_transacao') ~ '^\d{4}-\d{2}-\d{2}' THEN (m->>'data_transacao')::date END AS d,
             round(COALESCE((m->>'valor')::numeric, 0), 2) AS v,
             CASE lower(COALESCE(m->>'natureza','')) WHEN 'debito' THEN 'debito' ELSE 'credito' END AS nat,
             fn_normalizar_texto_alerta(btrim(COALESCE(m->>'descricao',''))) AS dn,
             NULLIF(m->>'id_externo', '') AS idx
      FROM jsonb_array_elements(p_movimentos) m
    ) x
    WHERE d IS NOT NULL
    GROUP BY d, v, nat, dn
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

    -- id estável do provedor de API, na mesma conta, em lote de API (inalterado).
    IF v_id_ext IS NOT NULL AND EXISTS(
         SELECT 1 FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
         WHERE cm.company_id = p_company_id AND cm.id_externo = v_id_ext
           AND l.conta_bancaria_id IS NOT DISTINCT FROM p_conta_bancaria_id
           AND l.origem LIKE 'api\_%' AND l.status <> 'cancelado') THEN
      v_ignorados := v_ignorados + 1;
      CONTINUE;
    END IF;

    v_k := concat_ws('|', v_data, round(v_valor, 2), v_nat, v_dnorm);
    v_n_arq := (v_mult->v_k->>'n')::int;
    v_ids := ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_mult->v_k->'ids', '[]'::jsonb)));

    -- Regra única (B1): duplicado exato (também contra arquivo OFX da mesma conta), código do banco, agendado, possível.
    SELECT c.status_entrada, c.motivo INTO v_status, v_motivo
      FROM fn__conciliacao_classificar_entrada(
        p_company_id, p_conta_bancaria_id, NULL, v_data, v_valor, v_nat, v_desc, v_id_ext,
        v_origem, COALESCE(v_n_arq, 1), p_periodo_fim, v_lote_id, NULL,
        COALESCE(v_ids, ARRAY[]::text[])) c;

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
         CASE WHEN v_status = 'duplicado' THEN 'ignorado' ELSE v_status END, v_motivo);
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
          + fn__conciliacao_fechar_agendado(p_company_id, p_conta_bancaria_id, NULL, v_data, v_valor, v_desc);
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
  v_ids text[];
  v_mult jsonb;
  v_k text;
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

  -- Ocorrências de cada chave de conteúdo no pacote, por conta da Pluggy, + os ids que vêm com ela.
  SELECT COALESCE(jsonb_object_agg(concat_ws('|', acc, d, v, nat, dn),
           jsonb_build_object('n', n_arq, 'ids', to_jsonb(ids))), '{}'::jsonb) INTO v_mult
  FROM (
    SELECT acc, d, v, nat, dn, count(*)::int AS n_arq, array_agg(idx) AS ids
    FROM (
      SELECT t->>'accountId' AS acc,
             COALESCE((t->>'date')::date, CURRENT_DATE) AS d,
             round(abs(COALESCE(NULLIF(t->>'amount','')::numeric, 0)), 2) AS v,
             CASE WHEN COALESCE(NULLIF(t->>'amount','')::numeric, 0) >= 0 THEN 'credito' ELSE 'debito' END AS nat,
             fn_normalizar_texto_alerta(btrim(COALESCE(t->>'description', t->>'descriptionRaw', '—'))) AS dn,
             'pluggy:' || (t->>'id') AS idx
      FROM jsonb_array_elements(COALESCE(v_transactions_raw->'results', '[]'::jsonb)) t
    ) x
    GROUP BY acc, d, v, nat, dn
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

    -- Serializa por empresa+conta (mesma chave de fn_extrato_importar_sistema e fn_conciliacao_criar_lote).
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

        -- id 'pluggy:<id>' é único de verdade na Pluggy: já existe na empresa = já promovido (inalterado).
        IF EXISTS (SELECT 1 FROM conciliacao_movimento cm WHERE cm.company_id = v_item.company_id AND cm.id_externo = v_id_ext) THEN
          v_qtd_ja_existiam := v_qtd_ja_existiam + 1;
          CONTINUE;
        END IF;

        v_k := concat_ws('|', v_acc_id, v_data, round(v_valor, 2), v_natureza, fn_normalizar_texto_alerta(btrim(v_desc)));
        v_n_arq := (v_mult->v_k->>'n')::int;
        v_ids := ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_mult->v_k->'ids', '[]'::jsonb)));

        -- Regra única (B1): a mesma transação já entrou por arquivo OFX ou pela API do banco = não duplica.
        SELECT c.status_entrada, c.motivo INTO v_status, v_motivo
          FROM fn__conciliacao_classificar_entrada(
            v_item.company_id, v_conta_id, NULL, v_data, v_valor, v_natureza, v_desc, v_id_ext,
            'api_pluggy', COALESCE(v_n_arq, 1), NULL, v_lote_id, NULL,
            COALESCE(v_ids, ARRAY[]::text[])) c;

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
        );
        v_qtd_inseridas := v_qtd_inseridas + 1;
        IF v_status = 'duplicado' THEN
          v_qtd_dup_codigo := v_qtd_dup_codigo + 1;
        ELSIF v_status = 'possivel_duplicado' THEN
          v_qtd_possiveis := v_qtd_possiveis + 1;
        ELSIF v_status = 'agendado' THEN
          v_qtd_agendados := v_qtd_agendados + 1;
        END IF;
        IF v_status IN ('pendente', 'possivel_duplicado') THEN
          PERFORM fn__conciliacao_fechar_agendado(v_item.company_id, v_conta_id, NULL, v_data, v_valor, v_desc);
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
  'Já existia na mesma conta um lançamento com a mesma data, valor, tipo e descrição. Ele foi separado aqui para não entrar em dobro. Quando o mesmo arquivo traz dois lançamentos iguais de verdade (ex.: dois PIX iguais no mesmo dia), os dois entram.',
  'Lançamento que veio por uma integração e já tinha entrado pelo arquivo do banco.',
  'Achar que sumiu: ele está aqui, com o motivo, e pode voltar com “Reincluir”.','todas',17,'publicado'),
 ('conciliacao.possivel_duplicado_natureza','/dashboard/financeiro/conciliacao','Lançamentos','Entrada e saída trocadas',
  'Nada — decida “É o mesmo (ignorar)” ou “É outro (manter)”.',
  'Já existe um lançamento com a mesma conta, data, valor e descrição, mas registrado como entrada num e saída no outro. Pode ser o mesmo lançamento gravado com o tipo errado, ou uma devolução. Fica fora da conciliação automática até você decidir.',
  'Tarifa de R$ 12,90 de 05/12 que aparece como saída no extrato novo e como entrada num registro antigo.',
  'Manter os dois sem conferir e o saldo da conta ficar diferente do banco.','todas',18,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, status = EXCLUDED.status;
