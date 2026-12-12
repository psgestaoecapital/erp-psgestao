-- conserto-main (RD-109 · Eng. Chefe 12/12 20:32Z): o deploy-migrations falhou AQUI com
-- ERROR: relation "ehs_aso" does not exist — a tabela ehs_aso nasce na #8987 (EHS-2 fatia 1), que ainda não
-- publicou; a #9000 entrou antes dela. Este arquivo NUNCA rodou no banco (a transação do push desfez tudo), então
-- o conserto é aqui mesmo: a função é criada sem validar o corpo agora (o tipo ehs_aso%ROWTYPE só é resolvido
-- quando ela for chamada, e a #8987 publica em seguida). Nenhuma lógica da função muda.
SET check_function_bodies = off;

-- PS EHS · M15 eSocial SST — EHS-3 fatia 1: pré-validação do S-2220 (ANTES de enfileirar no motor de eventos)
--
-- O S-2220 (monitoramento da saúde do trabalhador) só é aceito com qualificação cadastral e ASO completos.
-- Esta função confere o ASO + o trabalhador e devolve os problemas em LINGUAGEM SIMPLES, cada um com "como
-- corrigir" — sem enviar nada. É independente do motor de eventos do núcleo (EHS-1): só LÊ ehs_aso e
-- compliance_funcionarios. A geração/envio do evento é outra fatia (coordenada com o Dev 3 pelo BOX).
--
-- Prazo legal do S-2220: até o dia 15 do mês seguinte ao do exame (parâmetro de leitura, não cravado em regra).
-- Aditiva: só CREATE OR REPLACE de função nova (plpgsql, ligação tardia → independente da ordem de merge).
-- STABLE/SECURITY DEFINER valida empresa e usuário; só lê dados da empresa do próprio usuário (LGPD/RLS).
-- NÃO escreve nada. Vale para: EHS (qualquer vertical com trabalhadores — genérico por empresa).
-- Code: auditor_pdca_2

CREATE OR REPLACE FUNCTION public.fn_ehs_esocial_sst_prevalidar(p_aso_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  a            ehs_aso%ROWTYPE;
  v_company    uuid;
  v_cpf        text;
  v_nasc       date;
  v_matricula  text;
  v_admissao   date;
  v_nome       text;
  v_prazo      date;
  v_problemas  jsonb := '[]'::jsonb;
  v_cpf_norm   text;
BEGIN
  SELECT * INTO a FROM ehs_aso WHERE id = p_aso_id;
  IF a.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'aso_nao_encontrado');
  END IF;
  IF NOT (a.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  v_company := a.company_id;

  -- Dados do trabalhador vinculado (se houver)
  IF a.funcionario_id IS NOT NULL THEN
    SELECT cpf, data_nascimento, matricula, data_admissao, nome_completo
      INTO v_cpf, v_nasc, v_matricula, v_admissao, v_nome
    FROM compliance_funcionarios WHERE id = a.funcionario_id AND company_id = v_company;
  END IF;
  v_cpf := COALESCE(v_cpf, a.cpf);
  v_cpf_norm := regexp_replace(COALESCE(v_cpf, ''), '[^0-9]', '', 'g');

  -- Vínculo do trabalhador (base do S-2220)
  IF a.funcionario_id IS NULL THEN
    v_problemas := v_problemas || jsonb_build_object(
      'campo','trabalhador',
      'mensagem','O ASO ainda não está vinculado a um trabalhador cadastrado.',
      'como_corrigir','Confira o CPF ou cadastre o trabalhador; o ASO casa pelo CPF.');
  END IF;

  -- Qualificação cadastral (CPF, nome, nascimento, matrícula, admissão)
  IF char_length(v_cpf_norm) <> 11 THEN
    v_problemas := v_problemas || jsonb_build_object(
      'campo','cpf','mensagem','CPF ausente ou incompleto.','como_corrigir','Informe os 11 dígitos do CPF do trabalhador.');
  END IF;
  IF a.funcionario_id IS NOT NULL THEN
    IF v_nasc IS NULL THEN
      v_problemas := v_problemas || jsonb_build_object(
        'campo','data_nascimento','mensagem','Data de nascimento do trabalhador não informada (o eSocial confere nome × CPF × nascimento).','como_corrigir','Preencha a data de nascimento no cadastro do trabalhador.');
    END IF;
    IF COALESCE(v_matricula,'') = '' THEN
      v_problemas := v_problemas || jsonb_build_object(
        'campo','matricula','mensagem','Matrícula do trabalhador não informada.','como_corrigir','Preencha a matrícula (a mesma do vínculo enviado ao eSocial).');
    END IF;
    IF v_admissao IS NULL THEN
      v_problemas := v_problemas || jsonb_build_object(
        'campo','admissao','mensagem','Admissão do trabalhador não informada — o S-2220 depende do vínculo (S-2200).','como_corrigir','Preencha a data de admissão; o S-2220 só é aceito após o vínculo.');
    END IF;
  END IF;

  -- Dados do ASO
  IF a.data_exame IS NULL THEN
    v_problemas := v_problemas || jsonb_build_object(
      'campo','data_exame','mensagem','Data do exame não informada.','como_corrigir','Informe a data em que o ASO foi feito.');
  ELSIF a.data_exame > current_date THEN
    v_problemas := v_problemas || jsonb_build_object(
      'campo','data_exame','mensagem','A data do exame está no futuro.','como_corrigir','Corrija a data do exame para a data real.');
  END IF;
  IF COALESCE(a.medico_crm,'') = '' THEN
    v_problemas := v_problemas || jsonb_build_object(
      'campo','medico_crm','mensagem','CRM do médico não informado (exigido no S-2220).','como_corrigir','Preencha o CRM do médico responsável pelo ASO.');
  END IF;
  IF a.conclusao IS NULL THEN
    v_problemas := v_problemas || jsonb_build_object(
      'campo','conclusao','mensagem','Conclusão do ASO (apto/inapto) não informada.','como_corrigir','Preencha a conclusão do exame.');
  END IF;

  -- Prazo legal: dia 15 do mês seguinte ao do exame
  IF a.data_exame IS NOT NULL THEN
    v_prazo := (date_trunc('month', a.data_exame)::date + interval '1 month')::date + 14;  -- dia 15 do mês seguinte
    IF current_date > v_prazo THEN
      v_problemas := v_problemas || jsonb_build_object(
        'campo','prazo','mensagem','O prazo de envio do S-2220 (dia 15 do mês seguinte ao exame) já venceu.','como_corrigir','Envie o quanto antes; pode haver multa por atraso.');
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'aso_id', a.id,
    'pronto', (jsonb_array_length(v_problemas) = 0),
    'prazo_s2220', v_prazo,
    'problemas', v_problemas);
END $function$;

REVOKE ALL ON FUNCTION public.fn_ehs_esocial_sst_prevalidar(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_esocial_sst_prevalidar(uuid) TO authenticated;

RESET check_function_bodies;
