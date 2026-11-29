-- P&M · Rentabilidade real (Z2 item 3) — CAMADA DE DADOS do vínculo de terceiros ao job.
-- Decisão do Eng. Chefe (29/11, msg 0ad7fc28): os custos de terceiros entram por DUAS fontes, SEM mexer
-- em erp_pagar: (1) custos de evento já vêm por agency_eventos.lancamento_id; (2) demais títulos a pagar
-- ganham uma tabela NOVA e ADITIVA que liga o título ao job, com valor rateado. Nada de coluna nova em
-- tabela financeira de domínio. Esta PR entrega SÓ a camada de dados (tabela + RPCs guardadas); a leitura
-- em fn_pm_job_custos e o botão "vincular ao job" na tela vêm na fatia seguinte.
--
-- ADITIVA: tabela/policy/funções NOVAS, RLS por company_id, REVOKE anon, rastro em audit_log_global.
-- Nada existente é alterado; nenhum título pago é tocado (só registramos o ELO job↔título).
-- RD-52: arquivo + PR, acima da main (última 20261201210045), faixa code-desenvolvedor-3 (segundos :35).

CREATE TABLE IF NOT EXISTS public.agency_job_custo_vinculo (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id        uuid NOT NULL REFERENCES public.agency_jobs(id) ON DELETE CASCADE,
  pagar_id      uuid NOT NULL REFERENCES public.erp_pagar(id) ON DELETE CASCADE,
  valor_rateado numeric NOT NULL,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agency_job_custo_vinculo_uk        UNIQUE (job_id, pagar_id),
  CONSTRAINT agency_job_custo_vinculo_valor_pos CHECK (valor_rateado > 0)
);
CREATE INDEX IF NOT EXISTS agency_job_custo_vinculo_job_idx   ON public.agency_job_custo_vinculo (job_id);
CREATE INDEX IF NOT EXISTS agency_job_custo_vinculo_pagar_idx ON public.agency_job_custo_vinculo (pagar_id);

ALTER TABLE public.agency_job_custo_vinculo ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agency_job_custo_vinculo_access ON public.agency_job_custo_vinculo;
CREATE POLICY agency_job_custo_vinculo_access ON public.agency_job_custo_vinculo FOR ALL
  USING      (company_id IN (SELECT get_user_company_ids()) OR is_admin())
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());
REVOKE ALL ON TABLE public.agency_job_custo_vinculo FROM anon;
GRANT SELECT ON TABLE public.agency_job_custo_vinculo TO authenticated;

-- Vincular um título a pagar a um job, com valor rateado. Valida empresa, título e job; impede que a soma
-- rateada de um título passe do seu valor (não se aloca mais do que o título custou). Rastro em auditoria.
CREATE OR REPLACE FUNCTION public.fn_pm_job_custo_vincular(
  p_company_id uuid, p_job_id uuid, p_pagar_id uuid, p_valor_rateado numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_id uuid; v_titulo numeric; v_ja numeric; v_valor numeric := p_valor_rateado;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF NOT EXISTS (SELECT 1 FROM agency_jobs WHERE id = p_job_id AND company_id = p_company_id AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'job_invalido'); END IF;
  SELECT valor INTO v_titulo FROM erp_pagar WHERE id = p_pagar_id AND company_id = p_company_id;
  IF v_titulo IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'titulo_invalido'); END IF;
  -- valor padrão = valor cheio do título quando não informado
  IF v_valor IS NULL THEN v_valor := v_titulo; END IF;
  IF v_valor <= 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'valor_invalido'); END IF;
  -- não alocar além do título (soma só o que está rateado para OUTROS jobs; reajustar o mesmo job não conta 2x)
  SELECT COALESCE(sum(valor_rateado), 0) INTO v_ja
    FROM agency_job_custo_vinculo WHERE pagar_id = p_pagar_id AND job_id <> p_job_id;
  IF v_ja + v_valor > v_titulo + 0.005 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'rateio_excede_titulo', 'titulo', v_titulo, 'ja_rateado', v_ja); END IF;

  INSERT INTO agency_job_custo_vinculo (company_id, job_id, pagar_id, valor_rateado, criado_por)
  VALUES (p_company_id, p_job_id, p_pagar_id, v_valor, v_uid)
  ON CONFLICT (job_id, pagar_id) DO UPDATE SET valor_rateado = EXCLUDED.valor_rateado, criado_por = EXCLUDED.criado_por
  RETURNING id INTO v_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (p_company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_job_custo_vinculo', v_id::text, 'custo_vincular', NULL,
            jsonb_build_object('job_id', p_job_id, 'pagar_id', p_pagar_id, 'valor_rateado', v_valor));
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;

-- Desfaz o elo (não apaga título nenhum — só o vínculo).
CREATE OR REPLACE FUNCTION public.fn_pm_job_custo_desvincular(p_vinculo_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_v agency_job_custo_vinculo%ROWTYPE;
BEGIN
  SELECT * INTO v_v FROM agency_job_custo_vinculo WHERE id = p_vinculo_id;
  IF v_v.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  IF NOT (v_v.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  DELETE FROM agency_job_custo_vinculo WHERE id = p_vinculo_id;
  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_v.company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_job_custo_vinculo', p_vinculo_id::text, 'custo_desvincular',
            jsonb_build_object('job_id', v_v.job_id, 'pagar_id', v_v.pagar_id, 'valor_rateado', v_v.valor_rateado), NULL);
  END IF;
  RETURN jsonb_build_object('ok', true);
END $function$;

-- Lista os vínculos de um job (título, valor rateado) para a futura tela de rentabilidade.
CREATE OR REPLACE FUNCTION public.fn_pm_job_custo_vinculos(p_company_id uuid, p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_arr jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', v.id, 'pagar_id', v.pagar_id, 'descricao', p.descricao,
           'valor_titulo', p.valor, 'valor_rateado', v.valor_rateado) ORDER BY v.criado_em), '[]'::jsonb)
    INTO v_arr
  FROM agency_job_custo_vinculo v
  JOIN erp_pagar p ON p.id = v.pagar_id
  WHERE v.company_id = p_company_id AND v.job_id = p_job_id;
  RETURN jsonb_build_object('ok', true, 'vinculos', v_arr);
END $function$;

REVOKE EXECUTE ON FUNCTION public.fn_pm_job_custo_vincular(uuid, uuid, uuid, numeric) FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_pm_job_custo_desvincular(uuid)                   FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_pm_job_custo_vinculos(uuid, uuid)                FROM anon, public;
GRANT  EXECUTE ON FUNCTION public.fn_pm_job_custo_vincular(uuid, uuid, uuid, numeric) TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_pm_job_custo_desvincular(uuid)                   TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_pm_job_custo_vinculos(uuid, uuid)                TO authenticated, service_role;
