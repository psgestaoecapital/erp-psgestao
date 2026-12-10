-- Revenda · RENAVE (Res. CONTRAN 1.026/2026, RD-107) — CONTRATO DE CONSIGNAÇÃO (fatia d).
-- A Res. 1.026 exige, para o veículo recebido em consignação, um contrato com: PARTES
-- (consignante dono × loja consignatária), VEÍCULO, CONDIÇÕES, VALOR PRETENDIDO, PRAZO,
-- REMUNERAÇÃO DA LOJA e REGRAS DE CANCELAMENTO; e o consignado fica FORA do patrimônio da loja.
-- Hoje a consignação é só nome/documento/valor/endereço em veic_veiculo (fn_veic_consignacao_salvar,
-- def viva conferida, NÃO é tocada): não há contrato com prazo, remuneração nem regras de
-- cancelamento. Esta é a FUNDAÇÃO (dado) do contrato; a tela entra em PR seguinte.
-- Aditiva/idempotente (RD-52): tabela e funções NOVAS, RLS por empresa, REVOKE anon/PUBLIC,
-- SECURITY DEFINER com guarda de empresa (fn__guarda_empresa); sem DML destrutivo.

-- (1) contrato de consignação por veículo (histórico; no máximo um ATIVO por veículo)
CREATE TABLE IF NOT EXISTS public.veic_consignacao_contrato (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  veiculo_id uuid NOT NULL REFERENCES public.veic_veiculo(id) ON DELETE CASCADE,
  company_id uuid NOT NULL,
  -- PARTES: consignante (dono do veículo). A consignatária é a própria empresa (company_id).
  consignante_nome text NOT NULL,
  consignante_documento text,              -- CPF/CNPJ, só dígitos
  consignante_endereco jsonb,              -- {logradouro,numero,bairro,cidade,uf,cep}
  consignante_contato text,
  -- CONDIÇÕES E VALOR
  valor_pretendido numeric(14,2) CHECK (valor_pretendido IS NULL OR valor_pretendido >= 0),
  condicoes text,
  -- PRAZO
  data_inicio date,
  prazo_dias integer CHECK (prazo_dias IS NULL OR prazo_dias > 0),
  data_fim date,
  -- REMUNERAÇÃO DA LOJA (percentual sobre a venda ou valor fixo)
  remuneracao_tipo text CHECK (remuneracao_tipo IS NULL OR remuneracao_tipo IN ('percentual','valor_fixo')),
  remuneracao_valor numeric(14,2) CHECK (remuneracao_valor IS NULL OR remuneracao_valor >= 0),
  -- REGRAS DE CANCELAMENTO
  regras_cancelamento text,
  -- SITUAÇÃO
  situacao text NOT NULL DEFAULT 'ativo' CHECK (situacao IN ('ativo','encerrado','cancelado')),
  motivo_encerramento text,
  numero text,                             -- identificação/numeração do contrato (opcional)
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
CREATE INDEX IF NOT EXISTS ix_veic_consig_contrato_veiculo ON public.veic_consignacao_contrato (veiculo_id, situacao);
CREATE INDEX IF NOT EXISTS ix_veic_consig_contrato_company ON public.veic_consignacao_contrato (company_id);
-- no máximo um contrato ATIVO por veículo
CREATE UNIQUE INDEX IF NOT EXISTS ux_veic_consig_contrato_ativo
  ON public.veic_consignacao_contrato (veiculo_id) WHERE situacao = 'ativo';

ALTER TABLE public.veic_consignacao_contrato ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS veic_consig_contrato_rw ON public.veic_consignacao_contrato;
CREATE POLICY veic_consig_contrato_rw ON public.veic_consignacao_contrato FOR ALL
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin())
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());
REVOKE ALL ON public.veic_consignacao_contrato FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.veic_consignacao_contrato TO authenticated, service_role;

-- (2) leitura: contratos de consignação de um veículo (ativo + histórico), para a ficha do veículo
CREATE OR REPLACE FUNCTION public.fn_veic_consignacao_contrato_listar(p_veiculo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_contratos jsonb;
BEGIN
  SELECT company_id INTO v_company FROM veic_veiculo WHERE id = p_veiculo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'veiculo_nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.created_at DESC), '[]'::jsonb)
    INTO v_contratos
    FROM veic_consignacao_contrato c
   WHERE c.veiculo_id = p_veiculo_id;

  RETURN jsonb_build_object('ok', true, 'contratos', v_contratos);
END $function$;
REVOKE ALL ON FUNCTION public.fn_veic_consignacao_contrato_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_veic_consignacao_contrato_listar(uuid) TO authenticated, service_role;

-- (3) gravação: upsert do contrato ATIVO do veículo (ou edição de um contrato por id)
CREATE OR REPLACE FUNCTION public.fn_veic_consignacao_contrato_salvar(p_veiculo_id uuid, p_dados jsonb, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_autor uuid := coalesce(auth.uid(), p_user);
  v_nome text; v_doc text; v_valor numeric; v_prazo integer;
  v_data_inicio date; v_data_fim date;
  v_rem_tipo text; v_rem_valor numeric;
  v_id uuid; v_contrato_id uuid;
BEGIN
  SELECT company_id INTO v_company FROM veic_veiculo WHERE id = p_veiculo_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'veiculo_nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  v_nome := NULLIF(btrim(coalesce(p_dados->>'consignante_nome','')), '');
  IF v_nome IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio', 'campo', 'consignante_nome'); END IF;

  v_doc := NULLIF(regexp_replace(coalesce(p_dados->>'consignante_documento',''), '\D', '', 'g'), '');
  IF v_doc IS NOT NULL AND length(v_doc) NOT IN (11, 14) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'documento_invalido', 'campo', 'consignante_documento'); END IF;

  v_valor := NULLIF(btrim(coalesce(p_dados->>'valor_pretendido','')), '')::numeric;
  IF v_valor IS NOT NULL AND v_valor < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'valor_invalido', 'campo', 'valor_pretendido'); END IF;

  v_prazo := NULLIF(btrim(coalesce(p_dados->>'prazo_dias','')), '')::integer;
  IF v_prazo IS NOT NULL AND v_prazo <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'prazo_invalido', 'campo', 'prazo_dias'); END IF;

  v_rem_tipo := NULLIF(btrim(coalesce(p_dados->>'remuneracao_tipo','')), '');
  IF v_rem_tipo IS NOT NULL AND v_rem_tipo NOT IN ('percentual','valor_fixo') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'remuneracao_tipo_invalida', 'campo', 'remuneracao_tipo'); END IF;
  v_rem_valor := NULLIF(btrim(coalesce(p_dados->>'remuneracao_valor','')), '')::numeric;
  IF v_rem_valor IS NOT NULL AND v_rem_valor < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'remuneracao_valor_invalida', 'campo', 'remuneracao_valor'); END IF;

  v_data_inicio := NULLIF(btrim(coalesce(p_dados->>'data_inicio','')), '')::date;
  v_data_fim := NULLIF(btrim(coalesce(p_dados->>'data_fim','')), '')::date;
  IF v_data_fim IS NULL AND v_data_inicio IS NOT NULL AND v_prazo IS NOT NULL THEN
    v_data_fim := v_data_inicio + v_prazo;  -- date + int = date
  END IF;

  v_contrato_id := NULLIF(btrim(coalesce(p_dados->>'id','')), '')::uuid;
  IF v_contrato_id IS NULL THEN
    -- upsert no contrato ATIVO; se não houver, cria um novo
    SELECT id INTO v_id FROM veic_consignacao_contrato
     WHERE veiculo_id = p_veiculo_id AND situacao = 'ativo' LIMIT 1;
  ELSE
    SELECT id INTO v_id FROM veic_consignacao_contrato
     WHERE id = v_contrato_id AND veiculo_id = p_veiculo_id;
    IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'contrato_nao_encontrado'); END IF;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO veic_consignacao_contrato(
      veiculo_id, company_id, consignante_nome, consignante_documento, consignante_endereco,
      consignante_contato, valor_pretendido, condicoes, data_inicio, prazo_dias, data_fim,
      remuneracao_tipo, remuneracao_valor, regras_cancelamento, numero, created_by, updated_by)
    VALUES (
      p_veiculo_id, v_company, v_nome, v_doc, p_dados->'consignante_endereco',
      NULLIF(btrim(coalesce(p_dados->>'consignante_contato','')), ''), v_valor,
      NULLIF(btrim(coalesce(p_dados->>'condicoes','')), ''), v_data_inicio, v_prazo, v_data_fim,
      v_rem_tipo, v_rem_valor, NULLIF(btrim(coalesce(p_dados->>'regras_cancelamento','')), ''),
      NULLIF(btrim(coalesce(p_dados->>'numero','')), ''), v_autor, v_autor)
    RETURNING id INTO v_id;
  ELSE
    UPDATE veic_consignacao_contrato SET
      consignante_nome      = v_nome,
      consignante_documento = v_doc,
      consignante_endereco  = p_dados->'consignante_endereco',
      consignante_contato   = NULLIF(btrim(coalesce(p_dados->>'consignante_contato','')), ''),
      valor_pretendido      = v_valor,
      condicoes             = NULLIF(btrim(coalesce(p_dados->>'condicoes','')), ''),
      data_inicio           = v_data_inicio,
      prazo_dias            = v_prazo,
      data_fim              = v_data_fim,
      remuneracao_tipo      = v_rem_tipo,
      remuneracao_valor     = v_rem_valor,
      regras_cancelamento   = NULLIF(btrim(coalesce(p_dados->>'regras_cancelamento','')), ''),
      numero                = NULLIF(btrim(coalesce(p_dados->>'numero','')), ''),
      updated_by = v_autor, updated_at = now()
    WHERE id = v_id;
  END IF;

  -- o consignado fica FORA do patrimônio da loja: espelha a marca de consignação no veículo
  UPDATE veic_veiculo SET
    consignado                  = true,
    consignante_nome            = v_nome,
    consignante_documento       = v_doc,
    consignante_valor_combinado = v_valor,
    updated_by = v_autor, updated_at = now()
  WHERE id = p_veiculo_id;

  INSERT INTO veic_veiculo_evento(company_id, veiculo_id, tipo, descricao, usuario_id, payload)
  VALUES (v_company, p_veiculo_id, 'consignacao', 'Contrato de consignação salvo', v_autor,
          jsonb_build_object('contrato_id', v_id));

  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'erro', 'falha_ao_salvar', 'sqlstate', SQLSTATE, 'mensagem', SQLERRM);
END $function$;
REVOKE ALL ON FUNCTION public.fn_veic_consignacao_contrato_salvar(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_veic_consignacao_contrato_salvar(uuid, jsonb, uuid) TO authenticated, service_role;

-- (4) encerramento/cancelamento do contrato (regra de cancelamento aplicada pelo usuário)
CREATE OR REPLACE FUNCTION public.fn_veic_consignacao_contrato_encerrar(p_contrato_id uuid, p_situacao text, p_motivo text, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_veiculo uuid; v_autor uuid := coalesce(auth.uid(), p_user);
BEGIN
  SELECT company_id, veiculo_id INTO v_company, v_veiculo
    FROM veic_consignacao_contrato WHERE id = p_contrato_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'contrato_nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  IF p_situacao NOT IN ('encerrado','cancelado') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'situacao_invalida', 'campo', 'situacao'); END IF;

  UPDATE veic_consignacao_contrato SET
    situacao = p_situacao,
    motivo_encerramento = NULLIF(btrim(coalesce(p_motivo,'')), ''),
    updated_by = v_autor, updated_at = now()
  WHERE id = p_contrato_id;

  INSERT INTO veic_veiculo_evento(company_id, veiculo_id, tipo, descricao, usuario_id, payload)
  VALUES (v_company, v_veiculo, 'consignacao', 'Contrato de consignação ' || p_situacao, v_autor,
          jsonb_build_object('contrato_id', p_contrato_id, 'situacao', p_situacao));

  RETURN jsonb_build_object('ok', true, 'id', p_contrato_id, 'situacao', p_situacao);
END $function$;
REVOKE ALL ON FUNCTION public.fn_veic_consignacao_contrato_encerrar(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_veic_consignacao_contrato_encerrar(uuid, text, text, uuid) TO authenticated, service_role;
