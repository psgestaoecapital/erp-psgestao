-- req 4b09117a · EHS / GRO · inventário de riscos (NR-1/NR-9): fonte geradora e medidas de controle por risco de setor.
-- Aditiva: 2 colunas texto em prod_setor_risco + CREATE OR REPLACE (apenas APPEND de parâmetros com DEFAULT, sem DROP)
-- das RPCs guardadas de incluir/alterar. RLS já ligada na tabela; funções SECURITY DEFINER com guarda por empresa.

ALTER TABLE public.prod_setor_risco
  ADD COLUMN IF NOT EXISTS fonte text,
  ADD COLUMN IF NOT EXISTS medidas text;

COMMENT ON COLUMN public.prod_setor_risco.fonte IS 'Fonte geradora do risco (equipamento/processo/condição que origina o perigo) — inventário de riscos GRO/NR-1';
COMMENT ON COLUMN public.prod_setor_risco.medidas IS 'Medidas de controle existentes/propostas (EPC/administrativas/EPI, na ordem da NR-1) — base do plano de ação do PGR';

CREATE OR REPLACE FUNCTION public.fn_ehs_setor_risco_incluir(
  p_company_id uuid, p_setor_id uuid, p_tipo text, p_descricao text,
  p_grau text DEFAULT NULL::text, p_fonte text DEFAULT NULL::text, p_medidas text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_id uuid;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso'); END IF;
  IF NOT EXISTS (SELECT 1 FROM prod_setor WHERE id = p_setor_id AND company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'setor de outra empresa'); END IF;
  IF coalesce(btrim(p_tipo), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo obrigatório'); END IF;
  IF coalesce(btrim(p_descricao), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'descrição obrigatória'); END IF;

  INSERT INTO prod_setor_risco (company_id, setor_id, tipo, descricao, grau, fonte, medidas)
  VALUES (p_company_id, p_setor_id, lower(btrim(p_tipo)), btrim(p_descricao), nullif(lower(btrim(p_grau)), ''),
          nullif(btrim(p_fonte), ''), nullif(btrim(p_medidas), ''))
  RETURNING id INTO v_id;

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES (p_company_id, v_uid, (SELECT email FROM users WHERE id = v_uid), 'prod_setor_risco', v_id, 'setor_risco_incluir',
          jsonb_build_object('setor_id', p_setor_id, 'tipo', lower(btrim(p_tipo)), 'descricao', btrim(p_descricao),
                             'grau', nullif(lower(btrim(p_grau)), ''), 'fonte', nullif(btrim(p_fonte), ''), 'medidas', nullif(btrim(p_medidas), '')));
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;

-- Nova assinatura (parâmetros fonte/medidas acrescentados) → reaplicar grants por assinatura.
REVOKE ALL ON FUNCTION public.fn_ehs_setor_risco_incluir(uuid, uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_setor_risco_incluir(uuid, uuid, text, text, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_ehs_setor_risco_alterar(
  p_id uuid, p_setor_id uuid, p_tipo text, p_descricao text,
  p_grau text DEFAULT NULL::text, p_fonte text DEFAULT NULL::text, p_medidas text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_r prod_setor_risco%ROWTYPE;
BEGIN
  SELECT * INTO v_r FROM prod_setor_risco WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'risco não encontrado'); END IF;
  IF NOT (v_r.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso'); END IF;
  IF v_r.excluido_em IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'risco excluído'); END IF;
  IF NOT EXISTS (SELECT 1 FROM prod_setor WHERE id = p_setor_id AND company_id = v_r.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'setor de outra empresa'); END IF;
  IF coalesce(btrim(p_tipo), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo obrigatório'); END IF;
  IF coalesce(btrim(p_descricao), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'descrição obrigatória'); END IF;

  UPDATE prod_setor_risco
     SET setor_id = p_setor_id, tipo = lower(btrim(p_tipo)), descricao = btrim(p_descricao),
         grau = nullif(lower(btrim(p_grau)), ''), fonte = nullif(btrim(p_fonte), ''), medidas = nullif(btrim(p_medidas), '')
   WHERE id = p_id;

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_r.company_id, v_uid, (SELECT email FROM users WHERE id = v_uid), 'prod_setor_risco', p_id, 'setor_risco_alterar',
          jsonb_build_object('setor_id', v_r.setor_id, 'tipo', v_r.tipo, 'descricao', v_r.descricao, 'grau', v_r.grau, 'fonte', v_r.fonte, 'medidas', v_r.medidas),
          jsonb_build_object('setor_id', p_setor_id, 'tipo', lower(btrim(p_tipo)), 'descricao', btrim(p_descricao),
                             'grau', nullif(lower(btrim(p_grau)), ''), 'fonte', nullif(btrim(p_fonte), ''), 'medidas', nullif(btrim(p_medidas), '')));
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $function$;

-- Nova assinatura (parâmetros fonte/medidas acrescentados) → reaplicar grants por assinatura.
REVOKE ALL ON FUNCTION public.fn_ehs_setor_risco_alterar(uuid, uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_setor_risco_alterar(uuid, uuid, text, text, text, text, text) TO authenticated, service_role;

-- Ajuda de campo (RD-95) das novas colunas
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
 ('ehs.risco_setor.fonte', '/dashboard/ehs/matriz/risco-setor', 'Matriz de Risco por Setor', 'Fonte geradora',
  'De onde vem o risco neste setor: o equipamento, processo ou condição que origina o perigo.',
  'Direciona a medida de controle certa e compõe o inventário de riscos do GRO (NR-1).',
  'Compressor; câmara fria; linha de abate; posto de solda.',
  'Repetir aqui a descrição do risco em vez de apontar o que o gera.',
  'compliance', 90),
 ('ehs.risco_setor.medidas', '/dashboard/ehs/matriz/risco-setor', 'Matriz de Risco por Setor', 'Medidas de controle',
  'O que já é feito ou será feito para controlar o risco, na ordem da NR-1: eliminar/substituir, engenharia (EPC), administrativas e, por fim, EPI.',
  'Mostra o controle atual e alimenta o plano de ação do PGR.',
  'Enclausurar o compressor (EPC); rodízio de função; protetor auditivo (EPI).',
  'Informar só o EPI, pulando os controles coletivos que vêm antes na hierarquia.',
  'compliance', 100)
ON CONFLICT (chave) DO NOTHING;
