-- Fiscal · NF-e(55)/NFC-e(65) · INUTILIZAÇÃO de faixa de numeração (Ajuste SINIEF 07/2005, cláusula décima quarta)
-- RD-107 · dossiê NF-e/NFC-e SC-PR (CEO 08/12), item 1 — FATIA DE ENVIO + TELA (a fatia de banco é a #8176).
--
-- O QUE MUDA:
--  0) SEGURANÇA DA TABELA (B1 do 2º revisor — vivo desde a #8176): authenticated tinha INSERT/UPDATE/DELETE em
--     erp_fiscal_inutilizacao (ACL padrão + política FOR ALL) e podia, direto pela API, marcar faixa "inutilizada" com
--     protocolo falso, voltar de enviada para rascunho ou apagar histórico. Agora: só SELECT (política FOR SELECT por
--     empresa); criar/excluir rascunho só pelas RPCs com guarda de empresa + papel de gerência; transições só servidor.
--  1) erp_fiscal_inutilizacao ganha o retorno COMPLETO do emissor (resposta_provider jsonb), quem enviou e a marca
--     "conferir no emissor" (o emissor respondeu sem protocolo, ou a resposta não chegou: NUNCA se presume sucesso).
--  2) Bloqueios da faixa (prévia e de novo no envio, sob trava por empresa+modelo+série+ambiente):
--     - número com nota registrada (autorizada/cancelada/denegada/em processamento; série não registrada também bloqueia);
--     - nota EM PROCESSAMENTO ainda sem número na mesma série/ambiente (o número dela pode cair na faixa);
--     - número FUTURO: acima do maior número já emitido na série (o emissor ainda vai usá-lo; inutilizar agora faz a
--       próxima nota ser rejeitada);
--     - faixa GRANDE: acima do teto por pedido (fn__fiscal_inutilizacao_teto_faixa — proteção contra erro de digitação);
--     - faixa já enviada/inutilizada.
--  3) Transições rascunho → enviada → inutilizada | rejeitada (ou enviada + conferir no emissor) e REENVIO de pedido
--     "enviada" (só quando a consulta ao emissor confirma que ele não tem registro da faixa): SÓ o servidor
--     (service_role), depois da guarda da rota /api/fiscal/nfe/inutilizar. "inutilizada" exige protocolo.
--  4) fn_fiscal_inutilizacao_permissao: a tela sabe se o usuário pode inutilizar (gerência) e o ambiente configurado.
--  5) Ajuda "?" (RD-95) de cada campo/ação da tela.
--  6) Trilha RD-107: item do Ajuste SINIEF 07/2005 em erp_conformidade_legal (os eventos das PRs o Eng. Chefe registra).
--
-- Nenhum dado de cliente é alterado; só estrutura, permissões, catálogo de ajuda e trilha.
-- RD-52: arquivo em supabase/migrations + PR; faixa de versão do agente dev A (…45).

BEGIN;

-- 0) Tabela: só leitura para o usuário; escrita só pelas funções ------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.erp_fiscal_inutilizacao FROM authenticated, anon, PUBLIC;
DROP POLICY IF EXISTS p_erp_fiscal_inutilizacao_tenant ON public.erp_fiscal_inutilizacao;
DROP POLICY IF EXISTS p_erp_fiscal_inutilizacao_select ON public.erp_fiscal_inutilizacao;
CREATE POLICY p_erp_fiscal_inutilizacao_select ON public.erp_fiscal_inutilizacao
  FOR SELECT
  USING ((company_id IN (SELECT public.get_user_company_ids())) OR public.is_admin());

-- 1) Retorno do emissor e marca de conferência ------------------------------------------------------------------------
ALTER TABLE public.erp_fiscal_inutilizacao ADD COLUMN IF NOT EXISTS resposta_provider   jsonb;
ALTER TABLE public.erp_fiscal_inutilizacao ADD COLUMN IF NOT EXISTS conferir_no_emissor boolean NOT NULL DEFAULT false;
ALTER TABLE public.erp_fiscal_inutilizacao ADD COLUMN IF NOT EXISTS enviado_por         uuid;

-- 2a) Papel: quem pode inutilizar = gerência da empresa (mesma régua de src/lib/auth/assertAcessoEmpresa.ts, papelMinimo
--     'gerente': owner/socio/adm/admin/acesso_total/diretor/diretor_area/gerente; ou PS admin global).
CREATE OR REPLACE FUNCTION public.fn__fiscal_inutilizacao_pode_gerir(p_company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL AND p_company_id IS NOT NULL AND (
       EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND u.role IN ('adm', 'acesso_total'))
    OR EXISTS (SELECT 1 FROM user_companies uc
               WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id
                 AND uc.role IN ('owner', 'socio', 'adm', 'admin', 'acesso_total', 'diretor', 'diretor_area', 'gerente')));
$function$;

-- 2b) Teto de números por pedido. MOTIVO: a inutilização aceita pela SEFAZ não se desfaz; um erro de digitação
--     (ex.: 203 a 999.999.999) queimaria a série inteira. 50 cobre os buracos reais de sequência (rejeições em lote) com
--     folga; faixa maior é dividida em pedidos conferidos um a um. Mudar o teto = nova migration (decisão do Eng. Chefe).
CREATE OR REPLACE FUNCTION public.fn__fiscal_inutilizacao_teto_faixa()
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $function$ SELECT 50 $function$;

-- 2c) Bloqueios da faixa (interna: sem guarda própria; só chamada pelas funções com guarda abaixo) ------------------
CREATE OR REPLACE FUNCTION public.fn__fiscal_inutilizacao_bloqueios(
  p_company_id     uuid,
  p_modelo         smallint,
  p_serie          integer,
  p_numero_inicial bigint,
  p_numero_final   bigint,
  p_ambiente       smallint,
  p_ignorar_id     uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $function$
DECLARE
  v_amb      text := CASE WHEN p_ambiente = 1 THEN 'producao' ELSE 'homologacao' END;
  v_teto     integer := fn__fiscal_inutilizacao_teto_faixa();
  v_qtd      bigint := p_numero_final - p_numero_inicial + 1;
  v_usados   jsonb;
  v_total    bigint;
  v_lista    text;
  v_maior    bigint;
  v_proc     bigint;
  v_sobrep   boolean;
  v_motivos  text[] := ARRAY[]::text[];
BEGIN
  -- números com nota registrada (série exata ou série não registrada — na dúvida, bloqueia)
  WITH notas AS (
    SELECT nullif(regexp_replace(coalesce(e.numero, ''), '\D', '', 'g'), '')::bigint AS num, e.serie, e.status
    FROM erp_nfe_emitidas e
    WHERE e.company_id = p_company_id
      AND coalesce(e.modelo, '55') = p_modelo::text
      AND coalesce(e.ambiente, 'producao') = v_amb
      AND e.status IN ('autorizada', 'cancelada', 'denegada', 'processando')
      AND (e.serie IS NULL OR coalesce(nullif(ltrim(e.serie, '0'), ''), '0') = p_serie::text)
  ), na_faixa AS (
    SELECT num, status, (serie IS NULL) AS serie_desconhecida FROM notas WHERE num BETWEEN p_numero_inicial AND p_numero_final
  )
  SELECT count(*),
         coalesce((SELECT jsonb_agg(jsonb_build_object('numero', x.num, 'status', x.status, 'serie_desconhecida', x.serie_desconhecida) ORDER BY x.num)
                   FROM (SELECT * FROM na_faixa ORDER BY num LIMIT 20) x), '[]'::jsonb),
         (SELECT string_agg('nº ' || x.num || ' (' || CASE WHEN x.serie_desconhecida THEN 'nota sem série registrada' ELSE x.status END || ')', ', ' ORDER BY x.num)
            FROM (SELECT * FROM na_faixa ORDER BY num LIMIT 10) x)
  INTO v_total, v_usados, v_lista
  FROM na_faixa;
  IF v_total > 0 THEN
    v_motivos := v_motivos || ('Já há nota registrada com ' || v_lista || '. Só números sem nota podem ser inutilizados — ajuste a faixa.');
  END IF;

  -- nota em processamento SEM número na mesma série/ambiente: o número dela pode cair na faixa
  SELECT count(*) INTO v_proc
  FROM erp_nfe_emitidas e
  WHERE e.company_id = p_company_id
    AND coalesce(e.modelo, '55') = p_modelo::text
    AND coalesce(e.ambiente, 'producao') = v_amb
    AND e.status = 'processando'
    AND nullif(regexp_replace(coalesce(e.numero, ''), '\D', '', 'g'), '') IS NULL
    AND (e.serie IS NULL OR coalesce(nullif(ltrim(e.serie, '0'), ''), '0') = p_serie::text);
  IF v_proc > 0 THEN
    v_motivos := v_motivos || ('Há ' || v_proc || ' nota(s) desta série em processamento ainda sem número: o número dela pode cair nesta faixa. Consulte a nota (botão Consultar na lista) até ela terminar e confira de novo.');
  END IF;

  -- número FUTURO: acima do maior número já emitido (autorizado/cancelado/denegado) na série exata
  SELECT max(nullif(regexp_replace(coalesce(e.numero, ''), '\D', '', 'g'), '')::bigint) INTO v_maior
  FROM erp_nfe_emitidas e
  WHERE e.company_id = p_company_id
    AND coalesce(e.modelo, '55') = p_modelo::text
    AND coalesce(e.ambiente, 'producao') = v_amb
    AND e.status IN ('autorizada', 'cancelada', 'denegada')
    AND coalesce(nullif(ltrim(e.serie, '0'), ''), '0') = p_serie::text;
  IF v_maior IS NULL THEN
    -- N1 (RD-107): o sistema não sabe o que aconteceu fora dele — não afirma, explica o limite e o caminho.
    v_motivos := v_motivos || ('Este sistema não tem nota emitida nesta série e ambiente, então não consegue conferir se estes números já foram usados em outro sistema ou se ainda serão. Se foram pulados fora daqui, inutilize pelo painel do emissor ou com o contador.'::text);
  ELSIF p_numero_final > v_maior THEN
    v_motivos := v_motivos || ('O número final (' || p_numero_final || ') passa do último número emitido nesta série (' || v_maior || '): o emissor ainda vai usar este número; inutilizar agora faz a próxima nota ser rejeitada.');
  END IF;

  -- faixa GRANDE
  IF v_qtd > v_teto THEN
    v_motivos := v_motivos || ('A faixa tem ' || v_qtd || ' números; o limite por pedido é ' || v_teto || ', porque a inutilização não se desfaz e um erro de digitação queimaria a série. Confira os números ou divida em pedidos menores.');
  END IF;

  -- faixa já enviada/inutilizada (outro pedido)
  SELECT EXISTS (
    SELECT 1 FROM erp_fiscal_inutilizacao i
    WHERE i.company_id = p_company_id AND i.modelo = p_modelo AND i.serie = p_serie AND i.ambiente = p_ambiente
      AND i.status IN ('enviada', 'inutilizada')
      AND (p_ignorar_id IS NULL OR i.id <> p_ignorar_id)
      AND int8range(i.numero_inicial, i.numero_final, '[]') && int8range(p_numero_inicial, p_numero_final, '[]')
  ) INTO v_sobrep;
  IF v_sobrep THEN
    v_motivos := v_motivos || ('Esta faixa (ou parte dela) já tem pedido de inutilização enviado ou concluído. Confira a lista de pedidos.'::text);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'livre', coalesce(array_length(v_motivos, 1), 0) = 0,
    'motivos', to_jsonb(v_motivos),
    'quantidade', v_qtd,
    'teto_faixa', v_teto,
    'maior_numero_emitido', v_maior,
    'processando_sem_numero', v_proc,
    'total_usados', v_total,
    'usados', v_usados,
    'faixa_ja_enviada', v_sobrep
  );
END;
$function$;

-- 2d) PRÉVIA (tela, como o usuário; ou servidor) -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_previa(
  p_company_id     uuid,
  p_modelo         smallint,
  p_serie          integer,
  p_numero_inicial bigint,
  p_numero_final   bigint,
  p_ambiente       smallint
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF p_company_id IS NULL OR NOT (
       coalesce(auth.role(), '') = 'service_role'
       OR p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  IF p_modelo IS NULL OR p_modelo NOT IN (55, 65) OR p_serie IS NULL OR p_serie < 0 OR p_serie > 999
     OR p_numero_inicial IS NULL OR p_numero_final IS NULL OR p_numero_inicial < 1
     OR p_numero_final < p_numero_inicial OR p_numero_final > 999999999
     OR p_ambiente IS NULL OR p_ambiente NOT IN (1, 2) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'dados da faixa invalidos (modelo 55/65, serie 0-999, inicial >= 1, final >= inicial, ambiente 1/2)');
  END IF;
  RETURN fn__fiscal_inutilizacao_bloqueios(p_company_id, p_modelo, p_serie, p_numero_inicial, p_numero_final, p_ambiente, NULL);
END;
$function$;

-- 2e) Permissão + ambiente configurado (para a tela mostrar o botão só à gerência e já vir no ambiente certo) --------
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_permissao(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_amb    text;
  v_ambnfe text;
BEGIN
  IF p_company_id IS NULL OR NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  SELECT c.ambiente, c.ambiente_nfe INTO v_amb, v_ambnfe
  FROM erp_fiscal_provider_config c
  WHERE c.company_id = p_company_id AND c.provider = 'focusnfe' AND c.ativo
  LIMIT 1;
  RETURN jsonb_build_object(
    'ok', true,
    'pode', fn__fiscal_inutilizacao_pode_gerir(p_company_id),
    'motivo', CASE WHEN fn__fiscal_inutilizacao_pode_gerir(p_company_id) THEN NULL
                   ELSE 'Só a gerência da empresa (dono, sócio, diretor ou gerente) pode inutilizar numeração, porque o pedido aceito pela SEFAZ não se desfaz. Peça a essa pessoa.' END,
    'ambiente_nfe',  CASE coalesce(v_ambnfe, v_amb) WHEN 'producao' THEN 1 WHEN 'homologacao' THEN 2 ELSE NULL END,
    'ambiente_nfce', CASE v_amb WHEN 'producao' THEN 1 WHEN 'homologacao' THEN 2 ELSE NULL END
  );
END;
$function$;

-- 2f) REGISTRAR rascunho (substitui a da #8176, mesma assinatura): + papel de gerência --------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_registrar(
  p_company_id    uuid,
  p_modelo        smallint,
  p_serie         integer,
  p_ano           smallint,
  p_numero_inicial bigint,
  p_numero_final  bigint,
  p_ambiente      smallint,
  p_justificativa text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_just text := btrim(coalesce(p_justificativa, ''));
  v_id   uuid;
BEGIN
  IF p_company_id IS NULL OR NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  IF NOT fn__fiscal_inutilizacao_pode_gerir(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao: so a gerencia da empresa inutiliza numeracao');
  END IF;
  IF p_modelo IS NULL OR p_modelo NOT IN (55, 65) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'modelo deve ser 55 (NF-e) ou 65 (NFC-e)');
  END IF;
  IF p_serie IS NULL OR p_serie < 0 OR p_serie > 999 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'serie deve estar entre 0 e 999');
  END IF;
  IF p_ano IS NULL OR p_ano < 2006 OR p_ano > 2099 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ano invalido');
  END IF;
  IF p_numero_inicial IS NULL OR p_numero_final IS NULL
     OR p_numero_inicial < 1 OR p_numero_final < p_numero_inicial
     OR p_numero_final > 999999999 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'faixa de numeracao invalida (inicial >= 1 e final >= inicial)');
  END IF;
  IF p_ambiente IS NULL OR p_ambiente NOT IN (1, 2) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ambiente deve ser 1 (producao) ou 2 (homologacao)');
  END IF;
  IF char_length(v_just) < 15 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'justificativa precisa de ao menos 15 caracteres (regra da SEFAZ)');
  END IF;
  IF char_length(v_just) > 255 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'justificativa nao pode passar de 255 caracteres');
  END IF;
  IF EXISTS (
    SELECT 1 FROM erp_fiscal_inutilizacao i
    WHERE i.company_id = p_company_id
      AND i.modelo = p_modelo AND i.serie = p_serie AND i.ano = p_ano
      AND i.status IN ('enviada', 'inutilizada')
      AND int8range(i.numero_inicial, i.numero_final, '[]') && int8range(p_numero_inicial, p_numero_final, '[]')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ja existe inutilizacao enviada/concluida sobrepondo esta faixa');
  END IF;

  INSERT INTO erp_fiscal_inutilizacao
    (company_id, modelo, serie, ano, numero_inicial, numero_final, ambiente, justificativa, criado_por)
  VALUES
    (p_company_id, p_modelo, p_serie, p_ano, p_numero_inicial, p_numero_final, p_ambiente, v_just, v_uid)
  RETURNING id INTO v_id;

  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES
    (p_company_id, v_uid, (SELECT email FROM public.users WHERE id = v_uid),
     'erp_fiscal_inutilizacao', v_id::text, 'inutilizacao_registrada',
     jsonb_build_object('modelo', p_modelo, 'serie', p_serie, 'ano', p_ano,
                        'numero_inicial', p_numero_inicial, 'numero_final', p_numero_final,
                        'ambiente', p_ambiente));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'status', 'rascunho');
END;
$function$;

-- 2g) EXCLUIR rascunho (substitui a da #8176, mesma assinatura): + papel de gerência ---------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_remover_rascunho(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_comp   uuid;
  v_status text;
  v_uid    uuid := auth.uid();
BEGIN
  SELECT company_id, status INTO v_comp, v_status FROM erp_fiscal_inutilizacao WHERE id = p_id;
  IF v_comp IS NULL OR NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  IF NOT fn__fiscal_inutilizacao_pode_gerir(v_comp) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao: so a gerencia da empresa inutiliza numeracao');
  END IF;
  IF v_status <> 'rascunho' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so rascunho pode ser removido');
  END IF;

  DELETE FROM erp_fiscal_inutilizacao WHERE id = p_id;

  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES
    (v_comp, v_uid, (SELECT email FROM public.users WHERE id = v_uid),
     'erp_fiscal_inutilizacao', p_id::text, 'inutilizacao_rascunho_removido', '{}'::jsonb);

  RETURN jsonb_build_object('ok', true, 'removido', true);
END;
$function$;

-- 3a) Transição rascunho → enviada (SÓ servidor, antes de chamar o emissor) ------------------------------------------
-- ci-sem-guarda: fn_fiscal_inutilizacao_marcar_enviada — só service_role; a rota /api/fiscal/nfe/inutilizar confere usuário, papel de gerência e a empresa do registro antes de chamar
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_marcar_enviada(p_id uuid, p_usuario uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r       erp_fiscal_inutilizacao%ROWTYPE;
  v_prev  jsonb;
  v_ano   smallint := extract(year FROM (now() AT TIME ZONE 'America/Sao_Paulo'))::smallint;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  SELECT * INTO r FROM erp_fiscal_inutilizacao WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'pedido de inutilizacao nao encontrado');
  END IF;
  -- I3: uma inutilização por vez por empresa+modelo+série+ambiente (dois envios simultâneos não passam juntos na prévia)
  PERFORM pg_advisory_xact_lock(hashtext('inutilizacao:' || r.company_id::text || ':' || r.modelo || ':' || r.serie || ':' || r.ambiente));
  SELECT * INTO r FROM erp_fiscal_inutilizacao WHERE id = p_id FOR UPDATE;
  IF r.status <> 'rascunho' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so rascunho pode ser enviado (situacao atual: ' || r.status || ')');
  END IF;
  IF r.ano <> v_ano THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'o emissor inutiliza numeros do ano corrente (' || v_ano || '); este rascunho e de ' || r.ano);
  END IF;
  v_prev := fn__fiscal_inutilizacao_bloqueios(r.company_id, r.modelo, r.serie, r.numero_inicial, r.numero_final, r.ambiente, p_id);
  IF NOT coalesce((v_prev->>'livre')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'faixa bloqueada', 'previa', v_prev);
  END IF;

  UPDATE erp_fiscal_inutilizacao
     SET status = 'enviada', enviado_em = now(), enviado_por = COALESCE(auth.uid(), p_usuario), atualizado_em = now()
   WHERE id = p_id;

  INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES (r.company_id, COALESCE(auth.uid(), p_usuario), (SELECT email FROM public.users WHERE id = COALESCE(auth.uid(), p_usuario)),
          'erp_fiscal_inutilizacao', p_id::text, 'inutilizacao_enviada',
          jsonb_build_object('modelo', r.modelo, 'serie', r.serie, 'ano', r.ano,
                             'numero_inicial', r.numero_inicial, 'numero_final', r.numero_final, 'ambiente', r.ambiente));

  RETURN jsonb_build_object('ok', true, 'id', p_id, 'status', 'enviada');
END;
$function$;

-- 3b) REENVIO de pedido "enviada" (I4, decisão do Eng. Chefe): SÓ quando a consulta ao emissor confirmou que ele não tem
--     registro da faixa (a rota consulta antes). Reenviar é inofensivo (a SEFAZ devolve 256/563 se já houver). Re-confere
--     os bloqueios sob a mesma trava e grava a consulta + o retorno anterior na trilha do pedido.
-- ci-sem-guarda: fn_fiscal_inutilizacao_registrar_reenvio — só service_role; a rota /api/fiscal/nfe/inutilizar confere usuário, papel de gerência e a empresa do registro antes de chamar
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_registrar_reenvio(p_id uuid, p_usuario uuid, p_consulta jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r      erp_fiscal_inutilizacao%ROWTYPE;
  v_prev jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  SELECT * INTO r FROM erp_fiscal_inutilizacao WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'pedido de inutilizacao nao encontrado');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('inutilizacao:' || r.company_id::text || ':' || r.modelo || ':' || r.serie || ':' || r.ambiente));
  SELECT * INTO r FROM erp_fiscal_inutilizacao WHERE id = p_id FOR UPDATE;
  IF r.status <> 'enviada' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so pedido enviado pode ser reenviado (situacao atual: ' || r.status || ')');
  END IF;
  -- N2: dois reenvios simultâneos do mesmo pedido — o segundo espera a trava acima, relê a linha (FOR UPDATE) e encontra
  -- o marcador do primeiro: recusa enquanto o reenvio anterior pode estar em curso no emissor (2 minutos).
  IF r.resposta_provider ? 'reenvio_em'
     AND (r.resposta_provider->>'reenvio_em')::timestamptz > now() - interval '2 minutes' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'reenvio recente: este pedido foi reenviado ha menos de 2 minutos e o retorno pode ainda estar a caminho');
  END IF;
  v_prev := fn__fiscal_inutilizacao_bloqueios(r.company_id, r.modelo, r.serie, r.numero_inicial, r.numero_final, r.ambiente, p_id);
  IF NOT coalesce((v_prev->>'livre')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'faixa bloqueada', 'previa', v_prev);
  END IF;

  UPDATE erp_fiscal_inutilizacao
     SET resposta_provider   = jsonb_build_object('reenvio_em', now(), 'consulta_sem_registro', p_consulta, 'resposta_anterior', r.resposta_provider),
         conferir_no_emissor = false,
         enviado_em          = now(),
         enviado_por         = COALESCE(auth.uid(), p_usuario),
         atualizado_em       = now()
   WHERE id = p_id;

  INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (r.company_id, COALESCE(auth.uid(), p_usuario), (SELECT email FROM public.users WHERE id = COALESCE(auth.uid(), p_usuario)),
          'erp_fiscal_inutilizacao', p_id::text, 'inutilizacao_reenvio',
          jsonb_build_object('motivo_anterior', r.motivo_status, 'enviado_em_anterior', r.enviado_em),
          jsonb_build_object('consulta_sem_registro', true));

  RETURN jsonb_build_object('ok', true, 'id', p_id, 'status', 'enviada');
END;
$function$;

-- 3c) Retorno do emissor: enviada → inutilizada (com protocolo) | rejeitada | enviada + conferir no emissor ---------
-- ci-sem-guarda: fn_fiscal_inutilizacao_registrar_retorno — só service_role; a rota /api/fiscal/nfe/inutilizar confere usuário, papel de gerência e a empresa do registro antes de chamar
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_registrar_retorno(
  p_id            uuid,
  p_status        text,
  p_protocolo     text,
  p_codigo_status integer,
  p_motivo        text,
  p_resposta      jsonb,
  p_conferir      boolean,
  p_usuario       uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r erp_fiscal_inutilizacao%ROWTYPE;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('inutilizada', 'rejeitada', 'enviada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'situacao de retorno invalida');
  END IF;
  -- nunca presumir sucesso: "inutilizada" só com protocolo da SEFAZ
  IF p_status = 'inutilizada' AND nullif(btrim(coalesce(p_protocolo, '')), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'inutilizada exige protocolo da SEFAZ');
  END IF;
  SELECT * INTO r FROM erp_fiscal_inutilizacao WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'pedido de inutilizacao nao encontrado');
  END IF;
  IF r.status <> 'enviada' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so pedido enviado recebe retorno (situacao atual: ' || r.status || ')');
  END IF;

  UPDATE erp_fiscal_inutilizacao
     SET status              = p_status,
         protocolo           = nullif(btrim(coalesce(p_protocolo, '')), ''),
         codigo_status       = p_codigo_status,
         motivo_status       = left(p_motivo, 1000),
         resposta_provider   = CASE WHEN r.resposta_provider ? 'reenvio_em'
                                    THEN r.resposta_provider || jsonb_build_object('resposta', p_resposta)
                                    ELSE p_resposta END,
         conferir_no_emissor = (p_status = 'enviada' AND coalesce(p_conferir, true)),
         atualizado_em       = now()
   WHERE id = p_id;

  INSERT INTO public.audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES (r.company_id, COALESCE(auth.uid(), p_usuario), (SELECT email FROM public.users WHERE id = COALESCE(auth.uid(), p_usuario)),
          'erp_fiscal_inutilizacao', p_id::text, 'inutilizacao_retorno_' || p_status,
          jsonb_build_object('protocolo', p_protocolo, 'codigo_status', p_codigo_status, 'motivo', left(p_motivo, 300)));

  RETURN jsonb_build_object('ok', true, 'id', p_id, 'status', p_status);
END;
$function$;

-- 4) LISTAR (mesma assinatura da #8176) + conferir_no_emissor e atualizado_em --------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_inutilizacao_listar(
  p_company_id uuid,
  p_modelo     smallint DEFAULT NULL,
  p_ano        smallint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  IF p_company_id IS NULL OR NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', i.id,
      'modelo', i.modelo,
      'serie', i.serie,
      'ano', i.ano,
      'numero_inicial', i.numero_inicial,
      'numero_final', i.numero_final,
      'ambiente', i.ambiente,
      'justificativa', i.justificativa,
      'status', i.status,
      'protocolo', i.protocolo,
      'codigo_status', i.codigo_status,
      'motivo_status', i.motivo_status,
      'conferir_no_emissor', i.conferir_no_emissor,
      'criado_em', i.criado_em,
      'enviado_em', i.enviado_em,
      'atualizado_em', i.atualizado_em
    ) ORDER BY i.criado_em DESC), '[]'::jsonb)
  INTO v_out
  FROM erp_fiscal_inutilizacao i
  WHERE i.company_id = p_company_id
    AND (p_modelo IS NULL OR i.modelo = p_modelo)
    AND (p_ano    IS NULL OR i.ano    = p_ano);

  RETURN jsonb_build_object('ok', true, 'itens', v_out);
END;
$function$;

-- Permissões das funções ---------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fn__fiscal_inutilizacao_pode_gerir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__fiscal_inutilizacao_pode_gerir(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn__fiscal_inutilizacao_teto_faixa() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__fiscal_inutilizacao_teto_faixa() TO authenticated, service_role;
-- interna: só as funções com guarda a chamam
REVOKE ALL ON FUNCTION public.fn__fiscal_inutilizacao_bloqueios(uuid, smallint, integer, bigint, bigint, smallint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__fiscal_inutilizacao_bloqueios(uuid, smallint, integer, bigint, bigint, smallint, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_previa(uuid, smallint, integer, bigint, bigint, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_previa(uuid, smallint, integer, bigint, bigint, smallint) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_permissao(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_permissao(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_registrar(uuid, smallint, integer, smallint, bigint, bigint, smallint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_registrar(uuid, smallint, integer, smallint, bigint, bigint, smallint, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_remover_rascunho(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_remover_rascunho(uuid) TO authenticated, service_role;
-- transições: só o servidor (a rota já passou pela guarda de empresa/papel)
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_marcar_enviada(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_marcar_enviada(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_registrar_reenvio(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_registrar_reenvio(uuid, uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_registrar_retorno(uuid, text, text, integer, text, jsonb, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_registrar_retorno(uuid, text, text, integer, text, jsonb, boolean, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_listar(uuid, smallint, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_listar(uuid, smallint, smallint) TO authenticated, service_role;

-- 5) Ajuda "?" (RD-95) -------------------------------------------------------------------------------------------------
INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('fiscal.nfe.inutilizar_acao', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Inutilizar numeração',
   'Abra quando um ou mais números da série foram pulados e NUNCA viraram nota autorizada (ex.: nota recusada e o emissor passou para o número seguinte).',
   'Avisa a SEFAZ que esses números não serão usados (Ajuste SINIEF 07/2005). Sem isso o buraco na sequência pode ser cobrado numa fiscalização.',
   'Série 1, números 120 a 122, que ficaram sem nota.',
   'Inutilizar número de nota autorizada ou cancelada — não pode: a tela confere e bloqueia.',
   'fiscal', 30),
  ('fiscal.nfe.inutilizar_modelo', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Modelo',
   'Escolha NF-e (55) para nota fiscal comum ou NFC-e (65) para cupom de consumidor.',
   'Cada modelo tem a própria numeração; a inutilização vale só para o modelo escolhido.',
   'NF-e (55).',
   'Escolher o modelo errado e inutilizar a numeração do outro documento.',
   'fiscal', 31),
  ('fiscal.nfe.inutilizar_serie', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Série',
   'A série dos números pulados (de 0 a 999), a mesma que aparece nas notas daquela sequência.',
   'A SEFAZ controla a numeração por série: o pedido só vale para a série informada.',
   '1.',
   'Informar a série de outra sequência (ex.: a da NFC-e no lugar da NF-e).',
   'fiscal', 32),
  ('fiscal.nfe.inutilizar_ano', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Ano',
   'Não preenche: é sempre o ano corrente.',
   'O emissor envia o pedido de inutilização com o ano em curso. Números pulados de ano anterior precisam ser tratados com o contador.',
   '2026.',
   'Tentar inutilizar número pulado do ano passado por aqui.',
   'fiscal', 33),
  ('fiscal.nfe.inutilizar_numero_inicial', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Número inicial',
   'O primeiro número da faixa que ficou sem nota.',
   'Junto com o número final, define a faixa que será inutilizada. Para um número só, repita o mesmo valor nos dois campos.',
   '120.',
   'Começar a faixa num número que tem nota autorizada.',
   'fiscal', 34),
  ('fiscal.nfe.inutilizar_numero_final', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Número final',
   'O último número da faixa que ficou sem nota (igual ou maior que o inicial).',
   'Fecha a faixa. Todos os números entre o inicial e o final são inutilizados juntos.',
   '122.',
   'Número acima do último já emitido (o emissor ainda vai usá-lo e a próxima nota seria rejeitada) ou faixa com mais números que o limite por pedido — a prévia explica e bloqueia.',
   'fiscal', 35),
  ('fiscal.nfe.inutilizar_ambiente', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Ambiente',
   'Produção para a numeração real da empresa; Homologação só para teste.',
   'A inutilização em produção é definitiva perante a SEFAZ. Homologação não tem efeito fiscal.',
   'Produção.',
   'Testar em produção. Se a empresa estiver configurada só para homologação, o envio em produção é recusado.',
   'fiscal', 36),
  ('fiscal.nfe.inutilizar_justificativa', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Justificativa',
   'Explique por que os números ficaram sem nota, com 15 a 255 caracteres.',
   'A SEFAZ exige o motivo no pedido de inutilização; ele fica registrado no protocolo.',
   'Números pulados por rejeição da SEFAZ na emissão; nenhuma nota foi autorizada com eles.',
   'Texto curto demais (menos de 15 caracteres) — a SEFAZ recusa.',
   'fiscal', 37),
  ('fiscal.nfe.inutilizar_previa', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Conferir faixa',
   'Toque para o sistema conferir a faixa antes de enviar.',
   'Confere no banco: número com nota registrada (autorizada, cancelada, denegada ou em processamento), nota em processamento ainda sem número, número acima do último emitido (o emissor ainda vai usá-lo) e faixa acima do limite por pedido.',
   '"Nenhuma nota registrada neste sistema usa estes números" ou o motivo do bloqueio.',
   'Enviar sem conferir: o envio confere de novo e bloqueia se houver número usado.',
   'fiscal', 38),
  ('fiscal.nfe.inutilizar_enviar', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Enviar à SEFAZ',
   'Só fica disponível com a faixa conferida e liberada; antes de sair, a tela mostra o resumo (quantidade, faixa, série, modelo e ambiente) para você confirmar.',
   'Envia o pedido de inutilização pelo emissor e guarda o protocolo de retorno. Inutilização aceita pela SEFAZ não se desfaz.',
   'Pedido enviado e protocolo 342260000123456 recebido.',
   'Enviar a faixa errada: confira modelo, série e números antes.',
   'fiscal', 39),
  ('fiscal.nfe.inutilizar_historico', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Pedidos de inutilização',
   'Não preenche: é a lista dos pedidos da empresa, do mais recente para o mais antigo.',
   'Mostra a situação de cada pedido (rascunho, enviado, inutilizado, rejeitado), o protocolo e o motivo devolvido.',
   'NF-e série 1, 120 a 122 — inutilizada — protocolo 342260000123456.',
   'Achar que "enviada" é concluída: só "inutilizada" com protocolo vale.',
   'fiscal', 40),
  ('fiscal.nfe.inutilizar_situacao', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Situação',
   'Não preenche: mostra em que ponto o pedido está.',
   'Rascunho = ainda não enviado; Enviada = aguardando ou a conferir no emissor; Inutilizada = SEFAZ confirmou com protocolo; Rejeitada = SEFAZ ou emissor recusou (o motivo aparece embaixo).',
   'Inutilizada.',
   'Ignorar "conferir no emissor": o emissor não confirmou e é preciso conferir antes de considerar feito.',
   'fiscal', 41),
  ('fiscal.nfe.inutilizar_conferir', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Conferir no emissor',
   'Toque quando o pedido ficou "enviada — conferir no emissor".',
   'Consulta no emissor as inutilizações da faixa (NF-e) e, se houver protocolo da SEFAZ, marca o pedido como inutilizado. Na NFC-e, confira no painel do emissor.',
   'Pedido enviado sem resposta por falta de conexão.',
   'Criar outro pedido para a mesma faixa antes de conferir — o sistema bloqueia faixa já enviada.',
   'fiscal', 42),
  ('fiscal.nfe.inutilizar_remover', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Excluir rascunho',
   'Toque para excluir um pedido que ainda não foi enviado.',
   'Remove o rascunho (fica registrado no histórico de auditoria). Pedido enviado não pode ser excluído.',
   'Rascunho criado com a série errada.',
   'Procurar excluir pedido já enviado ou inutilizado — é histórico fiscal e fica para sempre.',
   'fiscal', 43),
  ('fiscal.nfe.inutilizar_reenviar', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Reenviar',
   'Toque quando o pedido ficou "enviada — conferir no emissor" e a conferência disse que o emissor não tem registro da faixa.',
   'O sistema consulta o emissor de novo e só reenvia se ele confirmar que não recebeu o pedido. Reenviar é seguro: se a faixa já estiver inutilizada, a SEFAZ apenas avisa. Fica registrado no histórico do pedido.',
   'Conexão caiu no envio e o emissor não tem a faixa.',
   'Criar outro pedido para a mesma faixa em vez de reenviar.',
   'fiscal', 44),
  ('fiscal.nfe.inutilizar_confirmar', '/dashboard/fiscal/nfe', 'Inutilizar numeração',
   'Confirmar envio',
   'Leia o resumo (quantos números, de qual a qual, série, modelo e ambiente) e toque em Confirmar só se estiver tudo certo.',
   'Última conferência antes de enviar, porque a inutilização aceita pela SEFAZ não se desfaz.',
   '3 números, 120 a 122, série 1, NF-e (55), PRODUÇÃO.',
   'Confirmar sem ler o ambiente: produção vale perante a SEFAZ.',
   'fiscal', 45)
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem;

-- 6) Trilha RD-107: item da norma (mesmo formato das linhas existentes; idempotente) ---------------------------------
INSERT INTO public.erp_conformidade_legal
  (codigo, titulo, orgao, tipo, tema, publicado_em, vigencia, prazo_erp, fonte_url, resumo, o_que_o_erp_faz,
   verticais, modulos, prioridade, situacao)
SELECT
  'AJUSTE-SINIEF-07/2005-INUTILIZACAO',
  'Ajuste SINIEF 07/2005 — inutilização de numeração de NF-e/NFC-e (dossiê NF-e/NFC-e SC-PR)',
  'CONFAZ', 'outro', 'fiscal',
  DATE '2005-10-05', DATE '2005-10-05', DATE '2026-12-12',
  'https://www.confaz.fazenda.gov.br/legislacao/ajustes/2005/AJ007_05',
  'Ajuste SINIEF 07/2005 (30/09/2005, DOU 05/10/2005), cláusula décima quarta (texto oficial no CONFAZ, fonte_url): o contribuinte informa à SEFAZ, por pedido de inutilização, os números de NF-e não utilizados em caso de quebra de sequência (prazo de envio na redação vigente — conferir na fonte). Dossiê do jurídico 08/12/2026: o ERP não tinha inutilização; auditoria em produção (SC) com rejeições por IE do destinatário, DV da chave, duplicidade e município.',
  'Inutilização de faixa (modelo 55 e 65) pela tela de notas emitidas: série, faixa, ambiente e justificativa de 15 a 255 caracteres; só números sem nota registrada neste sistema, sem nota em processamento sem número, nunca acima do último número emitido e até 50 por pedido (conferência no banco, sob trava); envio pelo emissor; protocolo, retorno completo e trilha gravados; nunca presume sucesso sem protocolo. Junto: bloqueio antes do envio (IE do contribuinte, município IBGE), rejeições por motivo e causa de 539/253.',
  ARRAY['comercio','oficina','revenda','frigorifico','agro','industria','ge'],
  ARRAY['fiscal/nfe','fiscal/nfce'],
  'critica', 'em_desenvolvimento'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_conformidade_legal
  WHERE codigo = 'AJUSTE-SINIEF-07/2005-INUTILIZACAO' AND coalesce(orgao, '') = 'CONFAZ'
);

COMMIT;
