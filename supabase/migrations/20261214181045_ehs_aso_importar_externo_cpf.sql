-- PS EHS · M6 Saúde ocupacional — EHS-2 fatia 3: importar ASO externo casando por CPF · req e61e4d46 (ASO digital)
--
-- Contexto (CEO/sócio de EHS): o cliente recebe ASO de exame feito FORA (clínica terceirizada) em PDF.
-- Esta fatia cria a função que registra esse ASO no ERP já CASANDO o trabalhador pelo CPF (base do S-2220,
-- que exige vínculo). Quando o CPF bate num funcionário da empresa, grava funcionario_id; quando não bate
-- (ainda sem cadastro), grava só o cpf e origem='importado_externo' — o vínculo é feito depois (reenvio do
-- eSocial na EHS-3). Nunca inventa dado; só o resumo NÃO clínico (o detalhe clínico é fatia própria com RBAC).
--
-- Fato (RD-38): tabela public.ehs_aso (EHS-2 fatia 1, #8987) já tem as colunas cpf e origem('importado_externo').
-- compliance_funcionarios(cpf text) é a base de trabalhadores por empresa.
--
-- Aditiva: só CREATE OR REPLACE de função nova (plpgsql, ligação tardia → independente da ordem de merge
-- em relação ao #8987). NÃO altera tabela, RLS nem permissão. NÃO escreve em dado de cliente real.
-- SECURITY DEFINER valida empresa e usuário; só grava na empresa do próprio usuário (LGPD/RLS por company_id).
-- Vale para: EHS (saúde ocupacional de qualquer vertical com trabalhadores — genérico por empresa).
-- Code: auditor_pdca_2

-- Importa um ASO externo (resumo não clínico) casando o trabalhador pelo CPF da própria empresa.
CREATE OR REPLACE FUNCTION public.fn_ehs_aso_importar(
  p_company_id    uuid,
  p_cpf           text,
  p_tipo          text,
  p_data_exame    date,
  p_conclusao     text        DEFAULT NULL,
  p_medico_nome   text        DEFAULT NULL,
  p_medico_crm    text        DEFAULT NULL,
  p_medico_crm_uf text        DEFAULT NULL,
  p_restricoes    text        DEFAULT NULL,
  p_vencimento    date        DEFAULT NULL,
  p_anexo_url     text        DEFAULT NULL,
  p_observacao    text        DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_cpf_norm   text;
  v_func_id    uuid;
  v_func_nome  text;
  v_aso_id     uuid;
BEGIN
  -- Guardas de acesso (empresa do próprio usuário)
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria');
  END IF;
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  -- Campos mínimos do ASO
  v_cpf_norm := regexp_replace(COALESCE(p_cpf, ''), '[^0-9]', '', 'g');
  IF char_length(v_cpf_norm) <> 11 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cpf_invalido');
  END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN
     ('admissional','periodico','retorno_ao_trabalho','mudanca_de_funcao','monitoracao_pontual','demissional') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido');
  END IF;
  IF p_data_exame IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'data_exame_obrigatoria');
  END IF;
  IF p_conclusao IS NOT NULL AND p_conclusao NOT IN ('apto','inapto','apto_com_restricao') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'conclusao_invalida');
  END IF;

  -- Casa o trabalhador pelo CPF normalizado, SÓ dentro da empresa do usuário (LGPD).
  SELECT f.id, f.nome_completo
    INTO v_func_id, v_func_nome
  FROM compliance_funcionarios f
  WHERE f.company_id = p_company_id
    AND regexp_replace(COALESCE(f.cpf, ''), '[^0-9]', '', 'g') = v_cpf_norm
  ORDER BY f.ativo DESC NULLS LAST
  LIMIT 1;

  INSERT INTO public.ehs_aso (
    company_id, funcionario_id, cpf, tipo, data_exame,
    medico_nome, medico_crm, medico_crm_uf, conclusao, restricoes,
    vencimento, anexo_url, origem, observacao
  ) VALUES (
    p_company_id, v_func_id, v_cpf_norm, p_tipo, p_data_exame,
    p_medico_nome, p_medico_crm, p_medico_crm_uf, p_conclusao, p_restricoes,
    p_vencimento, p_anexo_url, 'importado_externo', p_observacao
  )
  RETURNING id INTO v_aso_id;

  RETURN jsonb_build_object(
    'ok', true,
    'aso_id', v_aso_id,
    'casado', (v_func_id IS NOT NULL),
    'funcionario_id', v_func_id,
    'funcionario_nome', v_func_nome,
    'cpf', v_cpf_norm
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_ehs_aso_importar(uuid, text, text, date, text, text, text, text, text, date, text, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_aso_importar(uuid, text, text, date, text, text, text, text, text, date, text, text) TO authenticated;
