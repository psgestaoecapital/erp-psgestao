-- PAF-NFC-e SC · F0 — trava de produção (P0 · LGPD/fiscal · CEO 01/12). Ato DIAT 54/2026 (Anexo II v03.00.00).
-- Em SC, o software que emite NFC-e (PAF-NFC-e) só pode ser fornecido por desenvolvedora CREDENCIADA na SEF/SC
-- (art. 1º; o uso de mensageria — Focus — não afasta a obrigação, art. 2º §2º). Enquanto a PS não se credencia,
-- a NFC-e em PRODUÇÃO em empresa de SC fica travada (só homologação). Migration ADITIVA; não toca NF-e(55)/NFS-e.

-- 1) Singleton da desenvolvedora do PAF (editável só pela equipe PS).
CREATE TABLE IF NOT EXISTS public.paf_desenvolvedora (
  id                    int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  cnpj                  text,
  razao_social          text,
  endereco              text,
  telefone              text,
  responsavel_tecnico   text,
  nome_paf              text NOT NULL DEFAULT 'PS Gestão ERP',
  versao                text NOT NULL DEFAULT '0.1.0',          -- semver do PAF
  atualizado_em_paf     date,                                  -- data da última atualização do PAF
  arquitetura_banco     text NOT NULL DEFAULT 'Nuvem',
  arquitetura_execucao  text NOT NULL DEFAULT 'PAF Nuvem',
  provedor_hospedagem   text,
  numero_credenciamento text,                                  -- NULO até credenciar na SEF/SC
  data_credenciamento   date,
  atualizado_em         timestamptz DEFAULT now(),
  atualizado_por        uuid
);
INSERT INTO public.paf_desenvolvedora (id, nome_paf, versao, arquitetura_banco, arquitetura_execucao)
VALUES (1, 'PS Gestão ERP', '0.1.0', 'Nuvem', 'PAF Nuvem')
ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.paf_desenvolvedora ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS paf_desenvolvedora_sel ON public.paf_desenvolvedora;
CREATE POLICY paf_desenvolvedora_sel ON public.paf_desenvolvedora FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.paf_desenvolvedora FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.paf_desenvolvedora FROM authenticated;
GRANT SELECT ON public.paf_desenvolvedora TO authenticated;
GRANT ALL ON public.paf_desenvolvedora TO service_role;

-- 2) Vínculo do estabelecimento no SAT (por empresa; preenchido pela equipe PS).
ALTER TABLE public.erp_fiscal_provider_config ADD COLUMN IF NOT EXISTS sc_vinculada_sat     boolean NOT NULL DEFAULT false;
ALTER TABLE public.erp_fiscal_provider_config ADD COLUMN IF NOT EXISTS sc_vinculada_sat_em  timestamptz;
ALTER TABLE public.erp_fiscal_provider_config ADD COLUMN IF NOT EXISTS sc_vinculada_sat_por uuid;

-- 3) Trava: produção de NFC-e em empresa de SC só com credenciamento + vínculo. Retorna TRUE = BLOQUEIA.
--    Empresa fora de SC nunca é bloqueada por aqui (o Ato é de SC). Read-only.
CREATE OR REPLACE FUNCTION public.fn_paf_nfce_producao_bloqueada(p_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $fn$
  SELECT CASE
    WHEN upper(COALESCE((SELECT c.uf_fiscal FROM public.companies c WHERE c.id = p_company_id), '')) <> 'SC' THEN false
    WHEN (SELECT numero_credenciamento FROM public.paf_desenvolvedora WHERE id = 1) IS NOT NULL
         AND COALESCE((SELECT sc_vinculada_sat FROM public.erp_fiscal_provider_config
                       WHERE company_id = p_company_id AND provider = 'focusnfe' AND ativo
                       ORDER BY atualizado_em DESC NULLS LAST LIMIT 1), false) THEN false
    ELSE true
  END
$fn$;
REVOKE ALL ON FUNCTION public.fn_paf_nfce_producao_bloqueada(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_paf_nfce_producao_bloqueada(uuid) TO authenticated, service_role;

-- 4) Edição do singleton — só equipe PS.
-- ci-sem-guarda: fn_paf_desenvolvedora_salvar — singleton GLOBAL do PAF, sem empresa; guardado por system_role PS.
CREATE OR REPLACE FUNCTION public.fn_paf_desenvolvedora_salvar(p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $fn$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.system_role IN ('PS_ADMIN','PS_ADMIN_CVM')) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so_ps');
  END IF;
  UPDATE public.paf_desenvolvedora SET
    cnpj                  = COALESCE(p_patch->>'cnpj', cnpj),
    razao_social          = COALESCE(p_patch->>'razao_social', razao_social),
    endereco              = COALESCE(p_patch->>'endereco', endereco),
    telefone              = COALESCE(p_patch->>'telefone', telefone),
    responsavel_tecnico   = COALESCE(p_patch->>'responsavel_tecnico', responsavel_tecnico),
    nome_paf              = COALESCE(p_patch->>'nome_paf', nome_paf),
    versao                = COALESCE(p_patch->>'versao', versao),
    atualizado_em_paf     = COALESCE((p_patch->>'atualizado_em_paf')::date, atualizado_em_paf),
    provedor_hospedagem   = COALESCE(p_patch->>'provedor_hospedagem', provedor_hospedagem),
    numero_credenciamento = COALESCE(p_patch->>'numero_credenciamento', numero_credenciamento),
    data_credenciamento   = COALESCE((p_patch->>'data_credenciamento')::date, data_credenciamento),
    atualizado_em = now(), atualizado_por = auth.uid()
  WHERE id = 1;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_paf_desenvolvedora_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_paf_desenvolvedora_salvar(jsonb) TO authenticated, service_role;

-- 5) Vínculo SAT por empresa — só equipe PS (cross-empresa por design).
-- ci-sem-guarda: fn_paf_sc_vincular_sat — só equipe PS (system_role), vínculo fiscal cross-empresa por design.
CREATE OR REPLACE FUNCTION public.fn_paf_sc_vincular_sat(p_company_id uuid, p_vinculada boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $fn$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.system_role IN ('PS_ADMIN','PS_ADMIN_CVM')) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'so_ps');
  END IF;
  UPDATE public.erp_fiscal_provider_config
     SET sc_vinculada_sat = p_vinculada, sc_vinculada_sat_em = now(), sc_vinculada_sat_por = auth.uid()
   WHERE company_id = p_company_id AND provider = 'focusnfe';
  RETURN jsonb_build_object('ok', true, 'vinculada', p_vinculada);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_paf_sc_vincular_sat(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_paf_sc_vincular_sat(uuid, boolean) TO authenticated, service_role;
