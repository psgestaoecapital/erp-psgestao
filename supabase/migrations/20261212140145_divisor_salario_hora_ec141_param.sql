-- RD-107 · Divisor do salário-hora por vigência (EC 141) — FUNDAÇÃO (aditiva, nada é recalculado ainda)
-- Norma: Decreto 13.173/2026 (DOU 19/11/2026 ed. 218-A extra) e Portaria MTE 2.041/2026 (DOU 23/11/2026 ed. 219-A extra).
-- Link oficial Decreto 13.173: https://legis.senado.leg.br/norma/44456556/publicacao/44457388
-- O Decreto regulamenta a EC 141 e troca o DIVISOR do salário-hora:
--   • 220 até 15/12/2026 (praxe CLT, 44h semanais)
--   • 210 de 16/12/2026 a 15/12/2027 (jornada máxima 42h — art. 5º, I)
--   • 200 a partir de 16/12/2027 (jornada 40h — art. 5º, II)
--   • "prevalece, em qualquer hipótese, o divisor mais favorável ao empregado" (parágrafo único) = o MENOR.
-- Esta PR só CRIA o parâmetro legal com base citada e a função de leitura (RD-107 §2: regra legal é parâmetro
-- com base legal, nunca número cravado no código). O 220 fixo em custoMaoObra.ts / fn_mao_obra_custo_calcular
-- e demais telas de folha será substituído por este parâmetro em PRs seguintes (com prova por período e pró-rata
-- dez/2026). Nenhum cálculo existente muda aqui: nada lê estas tabelas ainda.

-- 1) Tabela legal global por vigência (referência, igual para todas as empresas)
CREATE TABLE IF NOT EXISTS public.erp_param_divisor_salario_hora (
  id                     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  vigencia_inicio        date        NOT NULL,
  vigencia_fim           date,
  divisor                numeric     NOT NULL CHECK (divisor > 0),
  jornada_semanal_horas  numeric     CHECK (jornada_semanal_horas IS NULL OR jornada_semanal_horas > 0),
  base_legal             text        NOT NULL,
  link_oficial           text,
  observacao             text,
  criado_em              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT erp_param_divisor_salario_hora_vigencia_uk UNIQUE (vigencia_inicio),
  CONSTRAINT erp_param_divisor_salario_hora_periodo_chk CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio)
);
COMMENT ON TABLE public.erp_param_divisor_salario_hora IS
  'Divisor legal do salário-hora por vigência (Decreto 13.173/2026 / EC 141). Referência global, sem dono.';

INSERT INTO public.erp_param_divisor_salario_hora
  (vigencia_inicio, vigencia_fim, divisor, jornada_semanal_horas, base_legal, link_oficial)
VALUES
  ('1900-01-01', '2026-12-15', 220, 44, 'Praxe CLT — jornada 44h semanais (220h/mês)', NULL),
  ('2026-12-16', '2027-12-15', 210, 42, 'Decreto 13.173/2026, art. 5º, I (EC 141) — jornada máxima 42h',
     'https://legis.senado.leg.br/norma/44456556/publicacao/44457388'),
  ('2027-12-16', NULL,         200, 40, 'Decreto 13.173/2026, art. 5º, II (EC 141) — jornada 40h',
     'https://legis.senado.leg.br/norma/44456556/publicacao/44457388')
ON CONFLICT (vigencia_inicio) DO NOTHING;

-- 2) Override por empresa/contrato (divisor MENOR de CCT/ACT — mais favorável). Só vale quando CONFIRMADO.
CREATE TABLE IF NOT EXISTS public.erp_param_divisor_salario_hora_empresa (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  vigencia_inicio  date        NOT NULL,
  divisor          numeric     NOT NULL CHECK (divisor > 0),
  base_legal       text        NOT NULL,
  confirmado       boolean     NOT NULL DEFAULT false,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  criado_por       uuid        DEFAULT auth.uid(),
  CONSTRAINT erp_param_divisor_sh_emp_uk UNIQUE (company_id, vigencia_inicio)
);
COMMENT ON TABLE public.erp_param_divisor_salario_hora_empresa IS
  'Divisor menor por CCT/ACT, por empresa e vigência. RD-107: só aplicado quando confirmado=true.';
COMMENT ON COLUMN public.erp_param_divisor_salario_hora_empresa.confirmado IS
  'RD-107 §2: divisor de CCT não confirmado = "a confirmar", NÃO é aplicado no cálculo.';

CREATE INDEX IF NOT EXISTS ix_param_divisor_sh_emp_company
  ON public.erp_param_divisor_salario_hora_empresa (company_id, vigencia_inicio);

-- RLS: tabela legal global = leitura para autenticado; override = por company_id
ALTER TABLE public.erp_param_divisor_salario_hora        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_param_divisor_salario_hora_empresa ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS param_divisor_sh_select ON public.erp_param_divisor_salario_hora;
CREATE POLICY param_divisor_sh_select ON public.erp_param_divisor_salario_hora
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS param_divisor_sh_emp_select ON public.erp_param_divisor_salario_hora_empresa;
CREATE POLICY param_divisor_sh_emp_select ON public.erp_param_divisor_salario_hora_empresa
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS param_divisor_sh_emp_ins ON public.erp_param_divisor_salario_hora_empresa;
CREATE POLICY param_divisor_sh_emp_ins ON public.erp_param_divisor_salario_hora_empresa
  FOR INSERT TO authenticated
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS param_divisor_sh_emp_upd ON public.erp_param_divisor_salario_hora_empresa;
CREATE POLICY param_divisor_sh_emp_upd ON public.erp_param_divisor_salario_hora_empresa
  FOR UPDATE TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin())
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS param_divisor_sh_emp_del ON public.erp_param_divisor_salario_hora_empresa;
CREATE POLICY param_divisor_sh_emp_del ON public.erp_param_divisor_salario_hora_empresa
  FOR DELETE TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

REVOKE ALL ON public.erp_param_divisor_salario_hora        FROM anon, PUBLIC;
REVOKE ALL ON public.erp_param_divisor_salario_hora_empresa FROM anon, PUBLIC;
GRANT SELECT ON public.erp_param_divisor_salario_hora        TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.erp_param_divisor_salario_hora_empresa TO authenticated;

-- 3) Função de leitura: divisor efetivo = o MENOR entre o legal vigente e o override CONFIRMADO da empresa.
CREATE OR REPLACE FUNCTION public.fn_divisor_salario_hora(p_company_id uuid, p_data date DEFAULT current_date)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_legal numeric;
  v_emp   numeric;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'empresa obrigatória';
  END IF;
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'sem acesso à empresa %', p_company_id;
  END IF;

  SELECT divisor INTO v_legal
    FROM public.erp_param_divisor_salario_hora
   WHERE p_data >= vigencia_inicio
     AND (vigencia_fim IS NULL OR p_data <= vigencia_fim)
   ORDER BY vigencia_inicio DESC
   LIMIT 1;

  IF v_legal IS NULL THEN
    v_legal := 220;  -- fallback de segurança: praxe atual, nunca nulo
  END IF;

  SELECT min(divisor) INTO v_emp
    FROM public.erp_param_divisor_salario_hora_empresa
   WHERE company_id = p_company_id
     AND confirmado = true
     AND p_data >= vigencia_inicio;

  RETURN LEAST(v_legal, COALESCE(v_emp, v_legal));  -- mais favorável ao empregado = o MENOR
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_divisor_salario_hora(uuid, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_divisor_salario_hora(uuid, date) TO authenticated;
