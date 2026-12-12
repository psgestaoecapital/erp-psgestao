-- PS EHS · M6 Saúde ocupacional — EHS-2 fatia 1: ASO (resumo) · req e61e4d46 (ASO digital, parcial)
--
-- Fato (RD-38, auditoria Eng. Chefe 12/12): NÃO existia tabela de ASO. Sem ASO não há S-2220.
-- Esta fatia cria SÓ o RESUMO do ASO (o que os papéis não clínicos podem ver: tipo, data, médico,
-- conclusão apto/inapto, vencimento, anexo). O DETALHE CLÍNICO (exames, resultados, CID, observações
-- do médico) fica numa tabela/visão PRÓPRIA numa fatia seguinte, com RLS da categoria sensível 'saude'
-- (CEO 12/12 12:01; aviso do Eng. Chefe) — depende do RBAC clínico (PRs #8981/#8982), ainda em fila.
--
-- Segurança: RLS por company_id (get_user_company_ids/is_admin), REVOKE anon/PUBLIC, GRANT authenticated.
-- Aditiva: só CREATE de tabela/índices/função nova. NÃO escreve em dado de cliente.
-- Vale para: EHS (saúde ocupacional de qualquer vertical com trabalhadores — a tabela é genérica por empresa).
-- Code: auditor_pdca_2

-- 1) Tabela de ASO (resumo, não clínico) --------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_aso (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  funcionario_id  uuid REFERENCES public.compliance_funcionarios(id) ON DELETE SET NULL,
  cpf             text,            -- guardado p/ casar ASO importado de fora pelo CPF (S-2220)
  tipo            text NOT NULL CHECK (tipo IN
                    ('admissional','periodico','retorno_ao_trabalho','mudanca_de_funcao','monitoracao_pontual','demissional')),
  data_exame      date NOT NULL,
  medico_nome     text,
  medico_crm      text,
  medico_crm_uf   text CHECK (medico_crm_uf IS NULL OR char_length(medico_crm_uf) = 2),
  conclusao       text CHECK (conclusao IN ('apto','inapto','apto_com_restricao')),
  restricoes      text,            -- preenchido quando conclusao = apto_com_restricao
  vencimento      date,            -- data do próximo exame (convocação/alerta)
  anexo_url       text,            -- PDF do ASO assinado
  origem          text NOT NULL DEFAULT 'interno' CHECK (origem IN ('interno','importado_externo')),
  observacao      text,            -- observação ADMINISTRATIVA (não clínica)
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid DEFAULT auth.uid()
);

COMMENT ON TABLE  public.ehs_aso IS 'ASO (Atestado de Saúde Ocupacional) — RESUMO não clínico. Detalhe clínico em tabela própria (categoria sensível saude).';
COMMENT ON COLUMN public.ehs_aso.conclusao IS 'apto | inapto | apto_com_restricao — visível aos papéis não clínicos (RH, supervisor, diretor, o próprio trabalhador).';
COMMENT ON COLUMN public.ehs_aso.cpf IS 'CPF do trabalhador — usado para casar ASO importado de fora (origem=importado_externo) quando funcionario_id ainda não foi vinculado.';

CREATE INDEX IF NOT EXISTS ix_ehs_aso_company_func ON public.ehs_aso (company_id, funcionario_id);
CREATE INDEX IF NOT EXISTS ix_ehs_aso_company_venc ON public.ehs_aso (company_id, vencimento);
CREATE INDEX IF NOT EXISTS ix_ehs_aso_company_cpf  ON public.ehs_aso (company_id, cpf);

-- updated_at automático (gatilho padrão do projeto: fn_update_updated_at)
DROP TRIGGER IF EXISTS set_updated_at_ehs_aso ON public.ehs_aso;
CREATE TRIGGER set_updated_at_ehs_aso BEFORE UPDATE ON public.ehs_aso
  FOR EACH ROW EXECUTE FUNCTION public.fn_update_updated_at();

-- 2) RLS por empresa ----------------------------------------------------------------------------
ALTER TABLE public.ehs_aso ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_aso FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_aso FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ehs_aso TO authenticated;

DROP POLICY IF EXISTS ehs_aso_select ON public.ehs_aso;
CREATE POLICY ehs_aso_select ON public.ehs_aso FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS ehs_aso_insert ON public.ehs_aso;
CREATE POLICY ehs_aso_insert ON public.ehs_aso FOR INSERT TO authenticated
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS ehs_aso_update ON public.ehs_aso;
CREATE POLICY ehs_aso_update ON public.ehs_aso FOR UPDATE TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin())
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS ehs_aso_delete ON public.ehs_aso;
CREATE POLICY ehs_aso_delete ON public.ehs_aso FOR DELETE TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 3) Leitura: lista + situação (apto/vencido/a_vencer) ------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_aso_listar(
  p_company_id     uuid,
  p_funcionario_id uuid DEFAULT NULL,
  p_situacao       text DEFAULT NULL   -- vigente | a_vencer | vencido | sem_validade | NULL (todos)
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_lista   jsonb;
  v_resumo  jsonb;
  k_avencer int := 30;  -- "a vencer" = vence em até 30 dias (alerta padrão de convocação)
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria');
  END IF;
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  WITH base AS (
    SELECT a.*,
      CASE
        WHEN a.vencimento IS NULL THEN 'sem_validade'
        WHEN a.vencimento < current_date THEN 'vencido'
        WHEN a.vencimento <= current_date + k_avencer THEN 'a_vencer'
        ELSE 'vigente'
      END AS situacao
    FROM ehs_aso a
    WHERE a.company_id = p_company_id
      AND (p_funcionario_id IS NULL OR a.funcionario_id = p_funcionario_id)
  ),
  filtrada AS (
    SELECT * FROM base WHERE (p_situacao IS NULL OR situacao = p_situacao)
  )
  SELECT
    COALESCE(jsonb_agg(to_jsonb(f.*) ORDER BY f.data_exame DESC, f.created_at DESC), '[]'::jsonb),
    jsonb_build_object(
      'total',       (SELECT count(*) FROM base),
      'vigente',     (SELECT count(*) FROM base WHERE situacao = 'vigente'),
      'a_vencer',    (SELECT count(*) FROM base WHERE situacao = 'a_vencer'),
      'vencido',     (SELECT count(*) FROM base WHERE situacao = 'vencido'),
      'sem_validade',(SELECT count(*) FROM base WHERE situacao = 'sem_validade'),
      'inaptos',     (SELECT count(*) FROM base WHERE conclusao = 'inapto')
    )
  INTO v_lista, v_resumo
  FROM filtrada f;

  RETURN jsonb_build_object('ok', true, 'asos', v_lista, 'resumo', v_resumo);
END $function$;

REVOKE ALL ON FUNCTION public.fn_ehs_aso_listar(uuid, uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_aso_listar(uuid, uuid, text) TO authenticated;
