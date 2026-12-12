-- RD-107 (legislação vigente primeiro) · Simples Nacional / SIMEI — limite do MEI por ano.
-- Norma: Resolução CGSN nº 198, de 16/11/2026 (DOU extra 25/11/2026, Seção 1 Extra A,
--        ed. 221-A, p.7), efeitos a partir de 01/01/2027; aplica a LC nº 238/2026.
--        Link oficial: https://www.in.gov.br/web/dou/-/resolucao-cgsn-n-198-de-16-de-novembro-de-2026-746245817
-- Caixa aud8claudeps (radar RD-107) · norma de conformidade RES-CGSN-198/2026.
--
-- FATO LEGAL CONFIRMADO (RD-38, trecho oficial):
--   art. 100 caput: MEI = receita bruta no ano anterior e em curso "de até R$ 110.000,00".
--   §1º (início de atividade): "R$ 9.166,67 [...] multiplicados pelo número de meses [...]",
--     considerada a fração de mês como mês completo (proporcional mensal de 2027).
--   §1º-C, V / art. 105: o MEI pode contratar "até 2 (dois) empregados" que recebam
--     exclusivamente 1 salário mínimo (ou piso da categoria).
--   LC 238/2026 prevê R$ 140.000,00 a partir de 2028 → A CONFIRMAR, NÃO aplicado aqui.
--
-- PARÂMETRO ANTERIOR (vigente até 2026): limite anual do MEI = R$ 81.000,00
--   (proporcional R$ 6.750,00/mês), teto que segue válido para a competência 2026.
--
-- ESTA MIGRATION (ADITIVA, idempotente, sem DDL de estrutura em objeto existente,
--   sem tocar dado de cliente): cria a tabela de referência global do limite do MEI por
--   ano e a semeia com 2026 (regra atual) e 2027 (Resolução CGSN 198). Tabela de
--   REFERÊNCIA LEGAL (sem company_id, igual a fiscal_reforma_parametro): leitura liberada
--   a authenticated, escrita só is_admin(); REVOKE anon/PUBLIC. 2028 (R$ 140 mil) NÃO é
--   semeado — fica "a confirmar" e não é aplicado enquanto a Resolução não fixar o valor.

CREATE TABLE IF NOT EXISTS public.fiscal_mei_limite (
  ano                         integer      PRIMARY KEY,
  limite_anual                numeric(14,2) NOT NULL,
  limite_mensal_proporcional  numeric(14,2) NOT NULL,
  max_empregados              integer      NOT NULL DEFAULT 1,
  base_legal                  text         NOT NULL,
  observacao                  text,
  updated_at                  timestamptz  NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.fiscal_mei_limite IS
  'Referência legal do limite de receita bruta do MEI/SIMEI por ano (sem company_id). '
  'Fonte: LC Complementar do Simples e Resoluções CGSN. RD-107.';
COMMENT ON COLUMN public.fiscal_mei_limite.limite_mensal_proporcional IS
  'Limite proporcional por mês para início de atividade (fração de mês = mês completo).';
COMMENT ON COLUMN public.fiscal_mei_limite.max_empregados IS
  'Nº máximo de empregados do MEI (até 2 a partir de 2027 — art. 105 Res. CGSN 198/2026).';

ALTER TABLE public.fiscal_mei_limite ENABLE ROW LEVEL SECURITY;

-- Leitura liberada (referência legal, sem dado de cliente); escrita só admin.
DROP POLICY IF EXISTS fml_read  ON public.fiscal_mei_limite;
DROP POLICY IF EXISTS fml_write ON public.fiscal_mei_limite;
CREATE POLICY fml_read  ON public.fiscal_mei_limite FOR SELECT USING (true);
CREATE POLICY fml_write ON public.fiscal_mei_limite FOR ALL  USING (is_admin()) WITH CHECK (is_admin());

REVOKE ALL ON public.fiscal_mei_limite FROM anon, PUBLIC;
GRANT SELECT ON public.fiscal_mei_limite TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fiscal_mei_limite TO service_role;

-- Seed idempotente dos anos confirmados (2026 regra atual, 2027 Resolução CGSN 198).
INSERT INTO public.fiscal_mei_limite
  (ano, limite_anual, limite_mensal_proporcional, max_empregados, base_legal, observacao)
VALUES
  (2026,  81000.00, 6750.00, 1,
   'Resolução CGSN (regra vigente até 2026) — limite anual do MEI R$ 81.000,00',
   'Teto vigente para a competência 2026; proporcional R$ 6.750,00/mês para início de atividade.'),
  (2027, 110000.00, 9166.67, 2,
   'Resolução CGSN nº 198, de 16/11/2026 (DOU 25/11/2026), efeitos 01/01/2027; LC 238/2026',
   'Novo limite do MEI R$ 110.000,00 (art. 100); proporcional R$ 9.166,67/mês (art. 100 §1º); '
   'até 2 empregados com 1 salário mínimo/piso (arts. 100 §1º-C V e 105). Transição art. 144-G: '
   'excesso de 2026 até 20% = permanece no SIMEI; acima de 20% e até R$ 110.000,00 = pode pedir '
   'nova opção em jan/2027; acima de R$ 110.000,00 = não pode optar em jan/2027. LC 238/2026 prevê '
   'R$ 140.000,00 a partir de 2028: A CONFIRMAR, não aplicado.')
ON CONFLICT (ano) DO UPDATE SET
  limite_anual               = EXCLUDED.limite_anual,
  limite_mensal_proporcional = EXCLUDED.limite_mensal_proporcional,
  max_empregados             = EXCLUDED.max_empregados,
  base_legal                 = EXCLUDED.base_legal,
  observacao                 = EXCLUDED.observacao,
  updated_at                 = now();

-- Leitor de conveniência (SECURITY INVOKER: só lê a referência legal global, sem
-- dado de cliente e sem id de empresa). Devolve a linha do ano pedido (ou do ano
-- vigente) já com a orientação do art. 144-G para 2027; a_confirmar=true só quando
-- não houver valor fixado para o ano.
CREATE OR REPLACE FUNCTION public.fn_mei_limite_ano(p_ano integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT CASE
    WHEN m.ano IS NULL THEN
      jsonb_build_object('ano', COALESCE(p_ano, EXTRACT(YEAR FROM current_date)::integer),
                         'a_confirmar', true,
                         'observacao', 'Limite do MEI não fixado para o ano — a confirmar.')
    ELSE
      jsonb_build_object(
        'ano', m.ano,
        'limite_anual', m.limite_anual,
        'limite_mensal_proporcional', m.limite_mensal_proporcional,
        'max_empregados', m.max_empregados,
        'base_legal', m.base_legal,
        'observacao', m.observacao,
        'a_confirmar', (m.observacao ILIKE '%a confirmar%'))
  END
  FROM (SELECT COALESCE(p_ano, EXTRACT(YEAR FROM current_date)::integer) AS ano) q
  LEFT JOIN public.fiscal_mei_limite m ON m.ano = q.ano;
$fn$;

REVOKE ALL ON FUNCTION public.fn_mei_limite_ano(integer) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mei_limite_ano(integer) TO authenticated, service_role;
