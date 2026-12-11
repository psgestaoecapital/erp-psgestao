-- IA de CLIENTE com teto próprio e medida por empresa para cobrança (CEO 11/12, chamado Tryo · leitura de contrato).
-- Causa do chamado: a leitura de contrato de permuta disputava o teto diário dos ROBÔS da PS (US$ 0,30/dia): o contrato
-- longo precisa de 2 chamadas (~US$ 0,42 a 1ª) e a 2ª era sempre barrada. A rota passa a usar o teto da EMPRESA + o teto
-- global das features de cliente (aiGuardedCall tetoProprio). Esta migration:
--  1) dá a cada feature de cliente um TETO DIÁRIO PADRÃO POR EMPRESA no catálogo (vale quando a empresa não tem um
--     próprio em ia_config_empresa); leitura de contrato de permuta = US$ 3,00/dia por empresa;
--  2) fn_ia_empresa_pode_gastar passa a usar esse padrão (antes: sem linha = sem limite nenhum);
--  3) fn_ia_consumo_cliente_mes: consumo de IA por empresa e feature no mês — a base para cobrar na assinatura
--     (só administrador PS lê). A medição já existia (ia_consumo_empresa, gravada a cada chamada); faltava a leitura.
-- Aditiva no catálogo; CREATE OR REPLACE mantém assinatura, guarda e tudo o mais da função viva (lida em 11/12).

ALTER TABLE public.ia_feature_catalogo ADD COLUMN IF NOT EXISTS limite_diario_usd_padrao numeric;
COMMENT ON COLUMN public.ia_feature_catalogo.limite_diario_usd_padrao IS
  'Teto diário padrão POR EMPRESA (US$) quando a empresa não tem limite próprio em ia_config_empresa. NULL = sem teto.';
UPDATE public.ia_feature_catalogo SET limite_diario_usd_padrao = 3.00
 WHERE feature = 'ia_permuta_contrato' AND limite_diario_usd_padrao IS NULL;

CREATE OR REPLACE FUNCTION public.fn_ia_empresa_pode_gastar(p_company_id uuid, p_feature text, p_custo_estimado numeric DEFAULT 0.01)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_hab boolean; v_lim numeric; v_cons numeric;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('habilitado', false, 'pode', false, 'motivo', 'sem acesso'); END IF;
  -- CEO 26/11: empresa de demonstração não gasta crédito de IA.
  IF EXISTS (SELECT 1 FROM companies WHERE id = p_company_id AND is_demo IS TRUE) THEN
    RETURN jsonb_build_object('habilitado', false, 'pode', false, 'motivo', 'empresa_demo'); END IF;
  SELECT habilitado, limite_diario_usd INTO v_hab, v_lim
    FROM ia_config_empresa WHERE company_id = p_company_id AND feature = p_feature;
  v_hab := coalesce(v_hab, (SELECT default_habilitado FROM ia_feature_catalogo WHERE feature = p_feature), true);
  IF NOT v_hab THEN
    RETURN jsonb_build_object('habilitado', false, 'pode', false, 'motivo', 'IA desativada para esta clínica'); END IF;
  -- CEO 11/12: sem limite próprio da empresa, vale o teto padrão da feature (antes: sem limite nenhum)
  v_lim := coalesce(v_lim, (SELECT limite_diario_usd_padrao FROM ia_feature_catalogo WHERE feature = p_feature));
  v_cons := coalesce((SELECT custo_usd FROM ia_consumo_empresa WHERE company_id = p_company_id AND feature = p_feature AND data_referencia = current_date), 0);
  IF v_lim IS NOT NULL AND (v_cons + coalesce(p_custo_estimado,0)) > v_lim THEN
    RETURN jsonb_build_object('habilitado', true, 'pode', false, 'motivo', 'limite diário da clínica atingido', 'consumo_hoje', v_cons, 'limite', v_lim); END IF;
  RETURN jsonb_build_object('habilitado', true, 'pode', true, 'consumo_hoje', v_cons, 'limite', v_lim);
END $function$;
REVOKE ALL ON FUNCTION public.fn_ia_empresa_pode_gastar(uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ia_empresa_pode_gastar(uuid, text, numeric) TO authenticated, service_role;

-- Consumo de IA por empresa e feature no mês (base da cobrança na assinatura). Só administrador PS.
CREATE OR REPLACE FUNCTION public.fn_ia_consumo_cliente_mes(p_mes date DEFAULT date_trunc('month', current_date)::date)
 RETURNS TABLE(company_id uuid, empresa text, feature text, chamadas bigint, custo_usd numeric, dias_com_uso bigint)
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (auth.role() = 'service_role' OR public.is_admin()) THEN
    RAISE EXCEPTION 'Só o administrador PS vê o consumo de IA de todas as empresas.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT c.company_id, coalesce(co.nome_fantasia, co.razao_social)::text, c.feature,
         sum(c.chamadas)::bigint, round(sum(c.custo_usd), 4), count(DISTINCT c.data_referencia)::bigint
    FROM ia_consumo_empresa c
    JOIN companies co ON co.id = c.company_id
   WHERE c.data_referencia >= date_trunc('month', p_mes)::date
     AND c.data_referencia <  (date_trunc('month', p_mes) + interval '1 month')::date
   GROUP BY c.company_id, coalesce(co.nome_fantasia, co.razao_social), c.feature
   ORDER BY 5 DESC;
END $function$;
REVOKE ALL ON FUNCTION public.fn_ia_consumo_cliente_mes(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ia_consumo_cliente_mes(date) TO authenticated, service_role;
