-- Fiscal · NF-e(55)/NFC-e(65) · INUTILIZAÇÃO de faixa de numeração (Ajuste SINIEF 07/2005) — FATIA DE BANCO
-- RD-107 · dossiê NF-e/NFC-e SC-PR (CEO 08/12), item 1.
--
-- O QUE MUDA: hoje o módulo de NF-e tem carta de correção e cancelamento, mas NÃO tem inutilização de numeração
-- (prova RD-38 na própria cobertura do blueprint 344: migration 20261207151345, "nao ha rota/feature para inutilizar
-- numeracao de NF-e nao autorizada"). A inutilização formaliza perante a SEFAZ uma faixa de números NUNCA AUTORIZADOS
-- (pulos/erros de sequência), com justificativa, série, faixa, ano e ambiente, e guarda o protocolo de retorno.
--
-- ESTA FATIA é só o BANCO (ciclo de vida do pedido: registrar rascunho · listar · remover rascunho), guardado por
-- empresa. O ENVIO REAL ao provedor/SEFAZ (transição de status + protocolo) e a TELA vêm em PRs SEPARADAS — nada aqui
-- transmite nota nem toca o emissor. Só números NUNCA autorizados podem ser inutilizados; a validação de "nunca
-- autorizado" contra o espelho de emissão fica na fatia de envio (aqui o pedido nasce como 'rascunho').
--
-- SEGURANÇA: tabela nova erp_fiscal_inutilizacao com RLS por empresa (get_user_company_ids/is_admin), REVOKE
-- anon/PUBLIC, GRANT SELECT só a authenticated. As RPCs (SECURITY DEFINER, search_path public) validam a empresa
-- recebida contra get_user_company_ids()/is_admin() (nunca confiam no parâmetro), exigem justificativa >= 15 caracteres
-- (regra SINIEF), rejeitam faixa inválida e sobreposição com faixa já inutilizada/enviada, e só são executáveis por
-- authenticated/service_role. Trilha em audit_log_global. Nenhum dado de cliente é alterado.
-- RD-52: arquivo em supabase/migrations + PR; versão acima da main e no máximo agora + 2 dias (faixa de segundos :45).

BEGIN;

-- 1) Tabela do ciclo de vida do pedido de inutilização (um por linha).
CREATE TABLE IF NOT EXISTS public.erp_fiscal_inutilizacao (
  id              uuid        NOT NULL DEFAULT gen_random_uuid(),
  company_id      uuid        NOT NULL,
  modelo          smallint    NOT NULL,                    -- 55 NF-e, 65 NFC-e
  serie           integer     NOT NULL,                    -- 0..999
  ano             smallint    NOT NULL,                    -- ano da numeração inutilizada
  numero_inicial  bigint      NOT NULL,                    -- 1..999999999
  numero_final    bigint      NOT NULL,                    -- >= numero_inicial
  ambiente        smallint    NOT NULL,                    -- 1 produção, 2 homologação
  justificativa   text        NOT NULL,                    -- SINIEF: 15..255 caracteres
  status          text        NOT NULL DEFAULT 'rascunho', -- rascunho · enviada · inutilizada · rejeitada
  protocolo       text,                                    -- protocolo SEFAZ (fatia de envio)
  codigo_status   integer,                                 -- cStat de retorno (fatia de envio)
  motivo_status   text,                                    -- xMotivo de retorno (fatia de envio)
  criado_por      uuid,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  enviado_em      timestamptz,
  CONSTRAINT pk_erp_fiscal_inutilizacao PRIMARY KEY (id),
  CONSTRAINT ck_fiscal_inut_modelo   CHECK (modelo IN (55, 65)),
  CONSTRAINT ck_fiscal_inut_serie    CHECK (serie BETWEEN 0 AND 999),
  CONSTRAINT ck_fiscal_inut_ano      CHECK (ano BETWEEN 2006 AND 2099),
  CONSTRAINT ck_fiscal_inut_ini      CHECK (numero_inicial BETWEEN 1 AND 999999999),
  CONSTRAINT ck_fiscal_inut_fim      CHECK (numero_final   BETWEEN 1 AND 999999999),
  CONSTRAINT ck_fiscal_inut_faixa    CHECK (numero_final >= numero_inicial),
  CONSTRAINT ck_fiscal_inut_ambiente CHECK (ambiente IN (1, 2)),
  CONSTRAINT ck_fiscal_inut_justif   CHECK (char_length(btrim(justificativa)) BETWEEN 15 AND 255),
  CONSTRAINT ck_fiscal_inut_status   CHECK (status IN ('rascunho', 'enviada', 'inutilizada', 'rejeitada'))
);

CREATE INDEX IF NOT EXISTS ix_erp_fiscal_inutilizacao_empresa
  ON public.erp_fiscal_inutilizacao (company_id, modelo, serie, ano, criado_em DESC);

ALTER TABLE public.erp_fiscal_inutilizacao ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='erp_fiscal_inutilizacao'
      AND policyname='p_erp_fiscal_inutilizacao_tenant'
  ) THEN
    CREATE POLICY p_erp_fiscal_inutilizacao_tenant ON public.erp_fiscal_inutilizacao
      FOR ALL
      USING  ((company_id IN (SELECT public.get_user_company_ids())) OR public.is_admin())
      WITH CHECK ((company_id IN (SELECT public.get_user_company_ids())) OR public.is_admin());
  END IF;
END $$;

REVOKE ALL ON public.erp_fiscal_inutilizacao FROM anon, PUBLIC;
GRANT SELECT ON public.erp_fiscal_inutilizacao TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) REGISTRAR um pedido de inutilização (nasce 'rascunho'). Guarda por empresa (empresa recebida é VALIDADA contra
--    get_user_company_ids()/is_admin(), nunca confiada). Rejeita faixa inválida, justificativa curta e sobreposição
--    com faixa já 'enviada'/'inutilizada' (mesma empresa/modelo/série/ano). Trilha em audit_log_global.
-- ─────────────────────────────────────────────────────────────────────────────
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

  -- sobreposição com faixa já finalizada (enviada/inutilizada) da mesma empresa/modelo/série/ano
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) LISTAR os pedidos de inutilização da empresa (mais recente primeiro). Filtros opcionais por modelo e ano.
-- ─────────────────────────────────────────────────────────────────────────────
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
      'criado_em', i.criado_em,
      'enviado_em', i.enviado_em
    ) ORDER BY i.criado_em DESC), '[]'::jsonb)
  INTO v_out
  FROM erp_fiscal_inutilizacao i
  WHERE i.company_id = p_company_id
    AND (p_modelo IS NULL OR i.modelo = p_modelo)
    AND (p_ano    IS NULL OR i.ano    = p_ano);

  RETURN jsonb_build_object('ok', true, 'itens', v_out);
END;
$function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) REMOVER um pedido ainda em RASCUNHO (RD-98 p4 — excluir rastreável). Só rascunho pode ser removido; enviada/
--    concluída fica para sempre (histórico fiscal). Trilha em audit_log_global.
-- ─────────────────────────────────────────────────────────────────────────────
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

-- 5) Grants das RPCs: só authenticated/service_role. Nenhuma função aberta ao anon.
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_registrar(uuid, smallint, integer, smallint, bigint, bigint, smallint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_registrar(uuid, smallint, integer, smallint, bigint, bigint, smallint, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_listar(uuid, smallint, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_listar(uuid, smallint, smallint) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_fiscal_inutilizacao_remover_rascunho(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_inutilizacao_remover_rascunho(uuid) TO authenticated, service_role;

COMMIT;
