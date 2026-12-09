-- Fiscal/RTC · item 7 da fila fiscal P0 (CEO 04/12): registro da INTERPRETAÇÃO
-- adotada por empresa/regra fiscal, conforme o Ato Conjunto RFB/CGIBS nº 9/2026.
--
-- CONTEXTO: o Ato Conjunto RFB/CGIBS 9/2026 pede que a empresa registre a
-- interpretação que adotou para cada tema fiscal da reforma (IBS/CBS), com a
-- DATA de adoção, o FUNDAMENTO (base legal/normativa) e o CONTADOR responsável.
-- É um registro de governança/auditoria — serve de trilha caso a posição seja
-- questionada. Não move dinheiro, não altera nota, não toca dado de cliente.
--
-- ADITIVA e idempotente: cria UMA tabela nova + funções de leitura/escrita da
-- PRÓPRIA tabela. RLS por empresa (is_admin() OR company_id IN get_user_company_ids());
-- REVOKE anon/PUBLIC; funções SECURITY DEFINER com guarda de empresa. Exclusão é
-- lógica (RD-98: incluir/editar/excluir, com rastro). RD-100: nenhum nome de terceiro.

-- ── 1) Tabela de registro da interpretação fiscal, por empresa ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.erp_fiscal_interpretacao (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  assunto        text NOT NULL CHECK (length(btrim(assunto)) > 0),   -- o tema/regra fiscal
  interpretacao  text NOT NULL CHECK (length(btrim(interpretacao)) > 0), -- a posição adotada
  fundamento     text NOT NULL CHECK (length(btrim(fundamento)) > 0),    -- base legal/normativa
  contador       text,                                               -- responsável (texto livre; informado pela empresa)
  ato_referencia text NOT NULL DEFAULT 'Ato Conjunto RFB/CGIBS nº 9/2026',
  data_adocao    date NOT NULL DEFAULT current_date,
  vigente_de     date,
  vigente_ate    date,
  ativo          boolean NOT NULL DEFAULT true,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  criado_por     uuid DEFAULT auth.uid(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  excluido_em    timestamptz,
  excluido_por   uuid,
  CHECK (vigente_ate IS NULL OR vigente_de IS NULL OR vigente_ate >= vigente_de)
);
COMMENT ON TABLE public.erp_fiscal_interpretacao IS
  'Ato Conjunto RFB/CGIBS 9/2026: registro da interpretação fiscal (IBS/CBS) adotada por empresa, com data, fundamento e contador responsável. Governança/auditoria.';
COMMENT ON COLUMN public.erp_fiscal_interpretacao.contador IS 'Nome/registro do contador responsável, informado pela empresa (texto livre).';
CREATE INDEX IF NOT EXISTS erp_fiscal_interpretacao_empresa_idx
  ON public.erp_fiscal_interpretacao (company_id, data_adocao DESC) WHERE ativo;

-- ── 2) RLS por empresa + grants (nada para anônimo) ─────────────────────────────────────────────────────────────
ALTER TABLE public.erp_fiscal_interpretacao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp_fiscal_interpretacao FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS erp_fiscal_interpretacao_empresa ON public.erp_fiscal_interpretacao;
CREATE POLICY erp_fiscal_interpretacao_empresa ON public.erp_fiscal_interpretacao FOR ALL TO authenticated
  USING (is_admin() OR company_id IN (SELECT get_user_company_ids()))
  WITH CHECK (is_admin() OR company_id IN (SELECT get_user_company_ids()));

GRANT SELECT, INSERT, UPDATE ON public.erp_fiscal_interpretacao TO authenticated;  -- exclusão é lógica (ativo=false)
GRANT ALL ON public.erp_fiscal_interpretacao TO service_role;

-- ── 3) Funções (SECURITY DEFINER, guarda de empresa) ────────────────────────────────────────────────────────────

-- Lista os registros da empresa (ativos por padrão), do mais recente ao mais antigo.
CREATE OR REPLACE FUNCTION public.fn_fiscal_interpretacao_listar(
  p_company_id uuid, p_incluir_inativos boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE v_itens jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe a empresa para listar os registros.');
  END IF;
  IF NOT is_admin() AND p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta empresa.');
  END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.data_adocao DESC, i.criado_em DESC), '[]'::jsonb)
    INTO v_itens
  FROM public.erp_fiscal_interpretacao i
  WHERE i.company_id = p_company_id AND (p_incluir_inativos OR i.ativo);
  RETURN jsonb_build_object('ok', true, 'itens', v_itens);
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_interpretacao_listar(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_interpretacao_listar(uuid, boolean) TO authenticated, service_role;

-- Cria (p_id nulo) ou edita (p_id informado) um registro de interpretação.
CREATE OR REPLACE FUNCTION public.fn_fiscal_interpretacao_salvar(
  p_company_id uuid,
  p_id uuid,
  p_assunto text,
  p_interpretacao text,
  p_fundamento text,
  p_data_adocao date DEFAULT NULL,
  p_contador text DEFAULT NULL,
  p_ato_referencia text DEFAULT NULL,
  p_vigente_de date DEFAULT NULL,
  p_vigente_ate date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_assunto text := NULLIF(btrim(p_assunto), '');
  v_interp  text := NULLIF(btrim(p_interpretacao), '');
  v_fund    text := NULLIF(btrim(p_fundamento), '');
  v_id uuid;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe a empresa.');
  END IF;
  IF NOT is_admin() AND p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta empresa.');
  END IF;
  IF v_assunto IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe o assunto/regra fiscal.'); END IF;
  IF v_interp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe a interpretação adotada.'); END IF;
  IF v_fund IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe o fundamento (base legal).'); END IF;
  IF p_vigente_de IS NOT NULL AND p_vigente_ate IS NOT NULL AND p_vigente_ate < p_vigente_de THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'A data final de vigência não pode ser anterior à inicial.');
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.erp_fiscal_interpretacao
      (company_id, assunto, interpretacao, fundamento, contador, ato_referencia, data_adocao, vigente_de, vigente_ate)
    VALUES
      (p_company_id, v_assunto, v_interp, v_fund, NULLIF(btrim(p_contador),''),
       COALESCE(NULLIF(btrim(p_ato_referencia),''), 'Ato Conjunto RFB/CGIBS nº 9/2026'),
       COALESCE(p_data_adocao, current_date), p_vigente_de, p_vigente_ate)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.erp_fiscal_interpretacao SET
      assunto = v_assunto,
      interpretacao = v_interp,
      fundamento = v_fund,
      contador = NULLIF(btrim(p_contador),''),
      ato_referencia = COALESCE(NULLIF(btrim(p_ato_referencia),''), ato_referencia),
      data_adocao = COALESCE(p_data_adocao, data_adocao),
      vigente_de = p_vigente_de,
      vigente_ate = p_vigente_ate,
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id AND ativo
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Registro não encontrado nesta empresa.');
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_interpretacao_salvar(uuid, uuid, text, text, text, date, text, text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_interpretacao_salvar(uuid, uuid, text, text, text, date, text, text, date, date) TO authenticated, service_role;

-- Exclusão lógica (com rastro), RD-98.
CREATE OR REPLACE FUNCTION public.fn_fiscal_interpretacao_excluir(p_company_id uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE v_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe a empresa e o registro.');
  END IF;
  IF NOT is_admin() AND p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta empresa.');
  END IF;
  UPDATE public.erp_fiscal_interpretacao
     SET ativo = false, excluido_em = now(), excluido_por = auth.uid(), atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id AND ativo
   RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Registro não encontrado nesta empresa.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_interpretacao_excluir(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_interpretacao_excluir(uuid, uuid) TO authenticated, service_role;
