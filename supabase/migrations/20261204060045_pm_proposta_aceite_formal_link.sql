-- P&M · tela 4 (/dashboard/pm/propostas) · ACEITE FORMAL do cliente por link (quem · quando · IP).
-- Requisito da trilha 1 (META P&M-100): "Tela 4 (propostas): link com aceite formal (quem, quando e IP)".
-- Hoje a proposta só é aprovada POR DENTRO (fn_agency_proposta_aprovar, que exige login e gera contrato+comissão).
-- Faltava o cliente REGISTRAR o aceite dele, com valor legal (quem aceitou, quando, de qual IP, com consentimento
-- LGPD e um hash de integridade). Análogo ao aceite do job (/p/aprovacao/[token]) e ao /p/orcamento/[token].
--
-- Esta migration é a FATIA DE BANCO (a tela/rota pública vem em PR separada). É ADITIVA e idempotente:
--   1) colunas de link + trilha LGPD na agency_propostas (todas NULL por padrão — zero impacto no que já existe);
--   2) RPC interna (gera o link, guarda por empresa) + 2 RPCs por token (ler e aceitar).
-- Diferença de segurança frente ao aceite do job: o IP só é confiável quando lido NO SERVIDOR; por isso as RPCs
-- por token NÃO são abertas ao anon — a rota pública chama via API route (service_role) que lê o x-forwarded-for e
-- passa o IP real. Assim o aceite formal grava o IP de verdade e nenhuma função nova fica aberta a quem não loga.
--
-- IMPORTANTE (CEO 29/11, REGRA PDOIS): o aceite do cliente NÃO altera status, valores, contrato nem comissão da
-- proposta; só GRAVA a trilha do aceite (metadados aditivos). A geração do contrato/título continua no fluxo interno,
-- por evento, na GE. Nada retroativo: só proposta "enviada" (criada/enviada depois) recebe aceite.

BEGIN;

-- 1) Colunas aditivas (link + trilha LGPD do aceite). Sem default destrutivo, sem backfill, sem tocar linha existente.
ALTER TABLE public.agency_propostas
  ADD COLUMN IF NOT EXISTS aceite_token       text,
  ADD COLUMN IF NOT EXISTS aceite_token_em    timestamptz,
  ADD COLUMN IF NOT EXISTS aceite_origem      text,   -- 'cliente' (aceite pelo link)
  ADD COLUMN IF NOT EXISTS aceite_por         text,   -- nome que o cliente informou ao aceitar
  ADD COLUMN IF NOT EXISTS aceite_em          timestamptz,
  ADD COLUMN IF NOT EXISTS aceite_ip          text,   -- IP lido NO SERVIDOR (x-forwarded-for) — valor legal
  ADD COLUMN IF NOT EXISTS aceite_user_agent  text,
  ADD COLUMN IF NOT EXISTS aceite_hash        text,   -- sha256(token|id|quando|ip|user_agent) — integridade
  ADD COLUMN IF NOT EXISTS aceite_consent     boolean; -- consentimento LGPD do próprio titular

-- Token é único quando presente (o link é a chave de acesso; colisão nunca expõe outra proposta).
CREATE UNIQUE INDEX IF NOT EXISTS uq_agency_propostas_aceite_token
  ON public.agency_propostas (aceite_token) WHERE aceite_token IS NOT NULL;

-- 2a) INTERNO: gera (ou reaproveita) o token de aceite da proposta e devolve. Guarda por empresa (RD-45). Idempotente.
CREATE OR REPLACE FUNCTION public.fn_pm_proposta_gerar_link_aceite(p_proposta_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_comp   uuid;
  v_status text;
  v_token  text;
  v_uid    uuid := auth.uid();
BEGIN
  SELECT company_id, status, aceite_token
    INTO v_comp, v_status, v_token
    FROM agency_propostas WHERE id = p_proposta_id AND deleted_at IS NULL;
  IF v_comp IS NULL OR NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;
  IF v_status = 'rascunho' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'envie a proposta antes de gerar o link de aceite');
  END IF;

  IF v_token IS NULL THEN
    v_token := encode(extensions.digest(gen_random_uuid()::text || clock_timestamp()::text || random()::text, 'sha256'), 'hex');
    UPDATE agency_propostas
       SET aceite_token = v_token, aceite_token_em = now(), updated_at = now()
     WHERE id = p_proposta_id;
    INSERT INTO public.audit_log_global
      (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
    VALUES
      (v_comp, v_uid, (SELECT email FROM public.users WHERE id = v_uid),
       'agency_propostas', p_proposta_id::text, 'proposta_link_aceite_gerado',
       jsonb_build_object('origem', 'link_cliente'));
  END IF;

  RETURN jsonb_build_object('ok', true, 'token', v_token, 'status', v_status);
END;
$function$;

-- 2b) POR TOKEN (lê SÓ a proposta do token, o mínimo para o cliente decidir). Chamada no servidor (service_role),
-- nunca aberta ao anon (o IP real só se lê no servidor). Nunca varre a tabela.
CREATE OR REPLACE FUNCTION public.fn_pm_proposta_aceite_por_token(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id      uuid;
  v_comp    uuid;
  v_cli     uuid;
  v_ecli    uuid;
  v_titulo  text;
  v_numero  text;
  v_descr   text;
  v_valor   numeric;
  v_valid   date;
  v_status  text;
  v_ac_por  text;
  v_ac_em   timestamptz;
  v_agencia text;
  v_cliente text;
BEGIN
  IF p_token IS NULL OR length(btrim(p_token)) < 20 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'não encontrado');
  END IF;
  SELECT id, company_id, cliente_id, erp_cliente_id, titulo, numero, descricao,
         COALESCE(valor_final, valor_total, 0), validade_proposta, status, aceite_por, aceite_em
    INTO v_id, v_comp, v_cli, v_ecli, v_titulo, v_numero, v_descr,
         v_valor, v_valid, v_status, v_ac_por, v_ac_em
    FROM agency_propostas WHERE aceite_token = p_token AND deleted_at IS NULL;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'não encontrado');
  END IF;

  SELECT COALESCE(nome_fantasia, razao_social, 'Agência') INTO v_agencia FROM companies WHERE id = v_comp;
  v_cliente := COALESCE(
    (SELECT COALESCE(nome_fantasia, razao_social) FROM erp_clientes WHERE id = v_ecli),
    (SELECT COALESCE(nome_fantasia, nome) FROM agency_clientes WHERE id = v_cli), '');

  RETURN jsonb_build_object('ok', true,
    'agencia', v_agencia, 'cliente', v_cliente,
    'titulo', v_titulo, 'numero', v_numero, 'descricao', v_descr,
    'valor', v_valor, 'validade', v_valid, 'status', v_status,
    'aceite_por', v_ac_por, 'aceite_em', v_ac_em,
    'disponivel', (v_status = 'enviada' AND v_ac_em IS NULL
                   AND (v_valid IS NULL OR v_valid >= current_date)),
    'vencida', (v_valid IS NOT NULL AND v_valid < current_date AND v_ac_em IS NULL),
    'ja_aceito', (v_ac_em IS NOT NULL));
END;
$function$;

-- 2c) POR TOKEN (grava o ACEITE formal do cliente). NÃO muda status/valores/contrato/comissão: só a trilha do aceite.
CREATE OR REPLACE FUNCTION public.fn_pm_proposta_aceitar_publico(
  p_token text, p_nome text DEFAULT NULL, p_ip text DEFAULT NULL,
  p_user_agent text DEFAULT NULL, p_consent boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id     uuid;
  v_comp   uuid;
  v_status text;
  v_titulo text;
  v_valid  date;
  v_ac_em  timestamptz;
  v_now    timestamptz := now();
  v_nome   text;
  v_hash   text;
BEGIN
  -- ci-sem-guarda: fn_pm_proposta_aceitar_publico — a guarda é o TOKEN da proposta (o cliente não está logado e não
  -- tem empresa); a empresa vem da PRÓPRIA proposta casada pelo token, nunca de parâmetro. A função não é aberta ao
  -- anon (só service_role/authenticated): a rota pública chama no servidor para ler o IP real.
  IF p_token IS NULL OR length(btrim(p_token)) < 20 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'não encontrado');
  END IF;
  IF COALESCE(p_consent, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'marque o aceite dos termos para confirmar');
  END IF;

  SELECT id, company_id, status, titulo, validade_proposta, aceite_em
    INTO v_id, v_comp, v_status, v_titulo, v_valid, v_ac_em
    FROM agency_propostas WHERE aceite_token = p_token AND deleted_at IS NULL FOR UPDATE;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'não encontrado');
  END IF;
  IF v_ac_em IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'ja', 'aceito', 'aceite_em', v_ac_em);
  END IF;
  IF v_status <> 'enviada' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'esta proposta não está disponível para aceite');
  END IF;
  IF v_valid IS NOT NULL AND v_valid < current_date THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'esta proposta está vencida; peça uma nova à agência');
  END IF;

  v_nome := coalesce(nullif(btrim(p_nome), ''), 'Cliente (link)');
  v_hash := encode(extensions.digest(
    p_token || '|' || v_id::text || '|' || v_now::text || '|' || coalesce(p_ip,'') || '|' || coalesce(p_user_agent,''),
    'sha256'), 'hex');

  UPDATE agency_propostas
     SET aceite_origem='cliente', aceite_por=v_nome, aceite_em=v_now,
         aceite_ip=p_ip, aceite_user_agent=left(coalesce(p_user_agent,''),400),
         aceite_hash=v_hash, aceite_consent=true, updated_at=v_now
   WHERE id = v_id;

  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES
    (v_comp, NULL, NULL, 'agency_propostas', v_id::text, 'proposta_aceite_cliente',
     jsonb_build_object('status', v_status, 'titulo', v_titulo),
     jsonb_build_object('origem','cliente','por', v_nome, 'assinatura_hash', v_hash,
                        'user_agent', left(coalesce(p_user_agent,''),400)));

  RETURN jsonb_build_object('ok', true, 'aceito', true, 'aceite_em', v_now, 'assinatura_hash', v_hash);
END;
$function$;

-- 3) Grants. Interno só para authenticated; as RPCs por token NÃO vão para anon (o IP real só no servidor): a rota
-- pública chama via API route com service_role. Nenhuma função nova aberta a quem não está logado (ANON_APROVADAS
-- fica intacta).
REVOKE ALL ON FUNCTION public.fn_pm_proposta_gerar_link_aceite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_proposta_gerar_link_aceite(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_pm_proposta_aceite_por_token(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_proposta_aceite_por_token(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_pm_proposta_aceitar_publico(text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_proposta_aceitar_publico(text, text, text, text, boolean) TO authenticated, service_role;

-- 4) RD-95 "?" da ação nova na tela interna de propostas.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES (
  'pm.propostas.link_aceite_cliente',
  '/dashboard/pm/propostas',
  'Aceite do cliente',
  'Link de aceite do cliente',
  'Nada a preencher: é a ação de gerar um link para o CLIENTE aceitar formalmente esta proposta pelo celular, sem precisar de login.',
  'Gera um link seguro (uma chave por proposta) que você envia ao cliente. No link, o cliente vê a proposta e confirma o aceite; fica registrado QUEM aceitou, QUANDO e de qual IP, com o consentimento (LGPD) e um hash de integridade — valor legal do "de acordo". O aceite NÃO gera contrato nem cobrança sozinho: o contrato continua sendo gerado por dentro, no fluxo da agência.',
  'Mande o link por WhatsApp; quando o cliente confirma, a proposta mostra "aceita pelo cliente em 02/12 às 14h, IP 200.x.x.x".',
  'O link só vale enquanto a proposta está "enviada" e dentro da validade. Proposta vencida não aceita pelo link — gere uma nova. Nunca compartilhe o link em local público: quem tem o link registra o aceite.',
  'pm_comercial',
  545,
  1,
  'publicado'
)
ON CONFLICT (chave) DO NOTHING;

COMMIT;
