-- RH · Folha do Domínio por PDF (recibos) + planilha de encargos — FUNDAÇÃO (aditiva)
-- Spec: docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md (CEO 02/12).
-- Slice 1 (só banco): o PDF do Domínio traz o que a planilha não tem (cargo/CBO,
-- admissão, salário base, verbas com horas, totais e bases). Aqui só a estrutura:
--   1. colunas aditivas em folha_competencia (dados da pessoa + totais + bases);
--   2. colunas aditivas em folha_verba (referência em horas + origem do dado);
--   3. rh_departamento_map (código do depto no PDF -> setor da empresa);
--   4. compliance_funcionarios.cbo (o recibo traz o CBO; a ficha não tinha onde guardar).
-- O leitor do PDF, a prévia e a gravação entram em PRs seguintes.
-- LGPD: salário é dado sensível. A visibilidade por linha já é gated pela policy
--   folha_competencia_pol (company_id + fn__pode_ver_folha). Aqui fechamos o buraco
--   de GRANT a anon/PUBLIC numa tabela de folha (nunca deve existir) e mantemos a
--   leitura só para authenticated, que a RLS filtra por empresa e por papel RH/direção.

-- 1. folha_competencia: dados da pessoa (do PDF) + totais e bases do recibo ------------
ALTER TABLE public.folha_competencia
  ADD COLUMN IF NOT EXISTS cbo               text,
  ADD COLUMN IF NOT EXISTS cargo             text,
  ADD COLUMN IF NOT EXISTS departamento_cod  text,
  ADD COLUMN IF NOT EXISTS filial_cod        text,
  ADD COLUMN IF NOT EXISTS admissao          date,
  ADD COLUMN IF NOT EXISTS tipo              text,  -- Mensalista, etc.
  ADD COLUMN IF NOT EXISTS salario_base      numeric(14,2),
  ADD COLUMN IF NOT EXISTS total_vencimentos numeric(14,2),
  ADD COLUMN IF NOT EXISTS total_descontos   numeric(14,2),
  ADD COLUMN IF NOT EXISTS liquido           numeric(14,2),
  ADD COLUMN IF NOT EXISTS base_inss         numeric(14,2),
  ADD COLUMN IF NOT EXISTS base_fgts         numeric(14,2),
  ADD COLUMN IF NOT EXISTS fgts_mes          numeric(14,2),
  ADD COLUMN IF NOT EXISTS base_irrf         numeric(14,2),
  ADD COLUMN IF NOT EXISTS origem            text;  -- planilha | pdf_leitor | pdf_ia | manual

COMMENT ON COLUMN public.folha_competencia.origem IS
  'De onde o cabeçalho foi lido: planilha | pdf_leitor | pdf_ia | manual';

-- 2. folha_verba: referência (horas) e origem de cada verba ----------------------------
ALTER TABLE public.folha_verba
  ADD COLUMN IF NOT EXISTS referencia       text,          -- ex.: "227:18" (horas:min) ou "30 dias"
  ADD COLUMN IF NOT EXISTS referencia_horas numeric(10,2), -- a mesma referência em horas decimais (227:18 -> 227.30)
  ADD COLUMN IF NOT EXISTS origem           text;          -- planilha | pdf_leitor | pdf_ia | manual

COMMENT ON COLUMN public.folha_verba.referencia IS
  'Referência da verba como no recibo (ex.: horas 227:18, 30 dias)';

-- 2b. compliance_funcionarios: CBO (código brasileiro de ocupação) do recibo -----------
-- A ficha de funcionário não tinha onde guardar o CBO que vem no recibo do Domínio.
-- Aditivo; a tabela já tem RLS company-scoped (não mexe em grant).
ALTER TABLE public.compliance_funcionarios
  ADD COLUMN IF NOT EXISTS cbo text;
COMMENT ON COLUMN public.compliance_funcionarios.cbo IS
  'Código Brasileiro de Ocupação (CBO) lido do recibo do Domínio.';

-- 3. rh_departamento_map: código do departamento do PDF -> setor da empresa ------------
-- O PDF do Domínio traz só o código do depto (ex.: "2"). O RH mapeia uma vez; depois é
-- automático. A primeira sugestão vem do cargo ("...(DESOSSA)") e da planilha.
CREATE TABLE IF NOT EXISTS public.rh_departamento_map (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL,
  codigo        text NOT NULL,
  setor         text,                  -- nome do setor na empresa
  org_unidade_id uuid,                 -- ligação opcional à unidade organizacional
  sugerido_por  text,                  -- cargo | planilha | manual (como a 1ª sugestão nasceu)
  confirmado    boolean NOT NULL DEFAULT false,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rh_departamento_map_uq UNIQUE (company_id, codigo)
);
CREATE INDEX IF NOT EXISTS rh_departamento_map_comp ON public.rh_departamento_map (company_id);

ALTER TABLE public.rh_departamento_map ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rh_departamento_map_pol ON public.rh_departamento_map;
CREATE POLICY rh_departamento_map_pol ON public.rh_departamento_map
  FOR SELECT USING (company_id IN (SELECT get_user_company_ids()));

-- 4. Segurança LGPD: folha nunca é de anon/PUBLIC; leitura só authenticated (RLS filtra)
REVOKE ALL ON public.folha_competencia  FROM anon, PUBLIC;
REVOKE ALL ON public.folha_verba         FROM anon, PUBLIC;
REVOKE ALL ON public.rh_departamento_map FROM anon, PUBLIC;
GRANT SELECT ON public.folha_competencia  TO authenticated;
GRANT SELECT ON public.folha_verba         TO authenticated;
GRANT SELECT ON public.rh_departamento_map TO authenticated;
