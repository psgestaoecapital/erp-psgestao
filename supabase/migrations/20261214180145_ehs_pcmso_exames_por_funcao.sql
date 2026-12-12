-- PS EHS · M6 Saúde ocupacional — EHS-2 fatia 2: PCMSO (exames exigidos por função/GHE) · req 03896ffd (parcial)
--
-- PCMSO (NR-7): por função/GHE, quais exames são exigidos e com que periodicidade, e em quais momentos
-- (admissional, periódico, demissional). É CONFIGURAÇÃO da empresa — não é dado clínico de ninguém —,
-- então RLS comum por company_id (não é a categoria sensível 'saude').
--
-- RD-107: periodicidade é PARÂMETRO com base legal citada, nunca número cravado no código; valor ainda
-- não confirmado fica NULL ("a confirmar com o contador/médico"), não é aplicado como obrigação.
--
-- Segurança: RLS por company_id (get_user_company_ids/is_admin), REVOKE anon/PUBLIC, GRANT authenticated.
-- Aditiva: só CREATE de tabela/índice/função nova. NÃO escreve em dado de cliente.
-- Vale para: EHS (saúde ocupacional de qualquer vertical com trabalhadores — a matriz é genérica por empresa).
-- Code: auditor_pdca_2

-- 1) Matriz de exames exigidos por função/GHE ---------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_pcmso_exame (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  aplicavel_a          text NOT NULL DEFAULT 'funcao' CHECK (aplicavel_a IN ('funcao','ghe')),
  chave                text NOT NULL,            -- nome da função (compliance_funcionarios.funcao) ou código do GHE
  exame_nome           text NOT NULL,            -- ex.: Audiometria, Hemograma, Espirometria, ECG
  periodicidade_meses  integer CHECK (periodicidade_meses IS NULL OR periodicidade_meses > 0),
  base_legal           text,                     -- RD-107: norma que exige o exame/periodicidade (ex.: NR-7)
  exige_admissional    boolean NOT NULL DEFAULT true,
  exige_periodico      boolean NOT NULL DEFAULT true,
  exige_demissional    boolean NOT NULL DEFAULT false,
  ativo                boolean NOT NULL DEFAULT true,
  observacao           text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  created_by           uuid DEFAULT auth.uid(),
  UNIQUE (company_id, aplicavel_a, chave, exame_nome)
);

COMMENT ON TABLE  public.ehs_pcmso_exame IS 'PCMSO (NR-7): exames exigidos por função/GHE e periodicidade. Configuração da empresa, não é dado clínico — RLS comum por empresa.';
COMMENT ON COLUMN public.ehs_pcmso_exame.periodicidade_meses IS 'Periodicidade em meses (RD-107, parâmetro). NULL = ainda a confirmar — não aplicar como obrigação.';
COMMENT ON COLUMN public.ehs_pcmso_exame.base_legal IS 'RD-107: norma/base legal que exige este exame e sua periodicidade (nunca número cravado no código).';

CREATE INDEX IF NOT EXISTS ix_ehs_pcmso_company_chave ON public.ehs_pcmso_exame (company_id, aplicavel_a, chave);

DROP TRIGGER IF EXISTS set_updated_at_ehs_pcmso_exame ON public.ehs_pcmso_exame;
CREATE TRIGGER set_updated_at_ehs_pcmso_exame BEFORE UPDATE ON public.ehs_pcmso_exame
  FOR EACH ROW EXECUTE FUNCTION public.fn_update_updated_at();

-- 2) RLS por empresa ----------------------------------------------------------------------------
ALTER TABLE public.ehs_pcmso_exame ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_pcmso_exame FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_pcmso_exame FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ehs_pcmso_exame TO authenticated;

DROP POLICY IF EXISTS ehs_pcmso_exame_select ON public.ehs_pcmso_exame;
CREATE POLICY ehs_pcmso_exame_select ON public.ehs_pcmso_exame FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS ehs_pcmso_exame_insert ON public.ehs_pcmso_exame;
CREATE POLICY ehs_pcmso_exame_insert ON public.ehs_pcmso_exame FOR INSERT TO authenticated
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS ehs_pcmso_exame_update ON public.ehs_pcmso_exame;
CREATE POLICY ehs_pcmso_exame_update ON public.ehs_pcmso_exame FOR UPDATE TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin())
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS ehs_pcmso_exame_delete ON public.ehs_pcmso_exame;
CREATE POLICY ehs_pcmso_exame_delete ON public.ehs_pcmso_exame FOR DELETE TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 3) Leitura: matriz por função/GHE -------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_pcmso_listar(
  p_company_id  uuid,
  p_aplicavel_a text DEFAULT NULL,  -- 'funcao' | 'ghe' | NULL (todos)
  p_chave       text DEFAULT NULL   -- função/GHE específico | NULL (todos)
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_lista  jsonb;
  v_resumo jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria');
  END IF;
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  WITH base AS (
    SELECT e.* FROM ehs_pcmso_exame e
    WHERE e.company_id = p_company_id
      AND (p_aplicavel_a IS NULL OR e.aplicavel_a = p_aplicavel_a)
      AND (p_chave IS NULL OR e.chave = p_chave)
  )
  SELECT
    COALESCE(jsonb_agg(to_jsonb(b.*) ORDER BY b.aplicavel_a, b.chave, b.exame_nome), '[]'::jsonb),
    jsonb_build_object(
      'total',           (SELECT count(*) FROM base),
      'ativos',          (SELECT count(*) FROM base WHERE ativo),
      'sem_periodicidade',(SELECT count(*) FROM base WHERE periodicidade_meses IS NULL),
      'funcoes',         (SELECT count(DISTINCT chave) FROM base WHERE aplicavel_a = 'funcao')
    )
  INTO v_lista, v_resumo
  FROM base b;

  RETURN jsonb_build_object('ok', true, 'exames', v_lista, 'resumo', v_resumo);
END $function$;

REVOKE ALL ON FUNCTION public.fn_ehs_pcmso_listar(uuid, text, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pcmso_listar(uuid, text, text) TO authenticated;
