-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2026.010 v1.10 (DANFE RTC, NF-e mod. 55) —
--   DELTA v1.00 -> v1.10: regra TRANSITÓRIA de IMPRESSÃO. O DANFE pode mostrar o PREÇO COMERCIAL FINAL
--   com IBS/CBS/IS embutido (no varejo, o preço de gôndola). Os valores impressos vUnCom, vProd, vFrete,
--   vSeg, vOutro e vDesc PODEM diferir do XML; bases, alíquotas e valores dos tributos impressos devem
--   ser IGUAIS ao XML; tributo já embutido NÃO é somado de novo ao total. Conciliação com vNFTot e a
--   mensagem em infAdFisco são FACULTATIVAS.
-- Norma: Ato Técnico Conjunto RFB/SUFIS/CGIBS/Diretoria-Executiva nº 14, de 03/12/2026 (DOU extra
--   04/12/2026), art. 1º, I, "c" — NT 2026.010 v1.10 (DANFE RTC).
-- Link oficial: https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf
-- Conformidade: NT-NFE-2026.010-v1.10 (5f4a97ef-e94b-41ad-af21-f74c4dbd129e) · RD-107.
--
-- CONTEXTO (ordem da caixa aud8claudeps, Eng. Chefe #5426a57c / #f7f3083d item 3):
--   "siga com catálogo/regras; o que tocar emissor, mande para o code-desenvolvedor-3 com a especificação
--    pronta." Esta fatia entrega SÓ o PARÂMETRO por empresa (flag "imprimir preço final com tributos",
--   item (4) da ordem). A IMPRESSÃO em si no DANFE (src/lib/fiscal/danfePdf.ts / danfeDados.ts) é NÚCLEO
--   (code-desenvolvedor-3): quando for implementada, lerá este parâmetro via fn_fiscal_danfe_opcao.
--
-- RD-107 (não induzir a erro): o PDF oficial da v1.10 NÃO está vendorizado no repo; rótulos, medidas e a
--   obrigatoriedade exata seguem "a confirmar". Por isso o parâmetro nasce DESLIGADO
--   (imprimir_preco_final_tributos = false) e com a_confirmar = true: nada é aplicado automaticamente; a
--   empresa só liga quando a regra estiver confirmada. Valor legal não confirmado = não aplicado.
--
-- PROVA (RD-38, lido no banco ANTES desta migration via MCP execute_sql, read-only):
--   * to_regclass('public.fiscal_danfe_opcao')          = NULL (tabela não existe);
--   * to_regproc('public.fn_fiscal_danfe_opcao')        = NULL (função não existe);
--   * to_regproc('public.get_user_company_ids')         existe (guarda de leitura por empresa);
--   * to_regproc('public.is_admin')                     existe (guarda administrativa).
--   (prova demonstrada no corpo do PR com SELECT do efetivo da DEMO GE b0700000-…-004.)
--
-- SEGURANÇA:
--   * Tabela POR EMPRESA (company_id), uma linha por empresa. ENABLE RLS; policy canônica
--     company_id IN (SELECT get_user_company_ids()) OR is_admin() (mesmo padrão de fiscal_configuracao).
--   * REVOKE ALL de PUBLIC e anon; GRANT SELECT/INSERT/UPDATE a authenticated (a RLS limita à empresa).
--     Nenhuma coluna de salário/custo — sem GRANT por coluna.
--   * Função de leitura SECURITY DEFINER com search_path fixo; valida a empresa recebida contra
--     get_user_company_ids()/is_admin() antes de devolver; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policy DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (company_id) DO NOTHING só na empresa DEMO. Nenhuma DDL em objeto
--     existente, nenhum dado de cliente real. RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Parâmetro de impressão do DANFE por empresa (NT 2026.010 v1.10) ───────────────────────────────
CREATE TABLE IF NOT EXISTS public.fiscal_danfe_opcao (
  company_id                    uuid PRIMARY KEY,
  -- v1.10: imprimir o preço comercial final com IBS/CBS/IS embutido (preço de gôndola no varejo).
  imprimir_preco_final_tributos boolean     NOT NULL DEFAULT false,
  -- enquanto o PDF oficial da v1.10 não está no repo, a regra fica "a confirmar" e não é aplicada.
  a_confirmar                   boolean     NOT NULL DEFAULT true,
  base_legal                    text        NOT NULL DEFAULT
    'NT 2026.010 v1.10 (ATC 14/2026 RFB/CGIBS, 03/12/2026) — regra transitória de impressão; rótulos/medidas a confirmar no PDF oficial',
  observacao                    text,
  atualizado_em                 timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.fiscal_danfe_opcao IS
  'Opções de impressão do DANFE por empresa (RTC). NT 2026.010 v1.10: flag imprimir_preco_final_tributos. A impressão em si é núcleo (danfePdf). RD-107.';

ALTER TABLE public.fiscal_danfe_opcao ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.fiscal_danfe_opcao FROM PUBLIC;
REVOKE ALL ON public.fiscal_danfe_opcao FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.fiscal_danfe_opcao TO authenticated;

DROP POLICY IF EXISTS p_fiscal_danfe_opcao ON public.fiscal_danfe_opcao;
CREATE POLICY p_fiscal_danfe_opcao ON public.fiscal_danfe_opcao
  FOR ALL
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin())
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- ── 2) Leitura do efetivo por empresa (defaults quando não há linha) ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_fiscal_danfe_opcao(p_company uuid)
RETURNS TABLE (
  company_id                    uuid,
  imprimir_preco_final_tributos boolean,
  a_confirmar                   boolean,
  base_legal                    text,
  observacao                    text,
  atualizado_em                 timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p_company,
    COALESCE(o.imprimir_preco_final_tributos, false),
    COALESCE(o.a_confirmar, true),
    COALESCE(o.base_legal,
      'NT 2026.010 v1.10 (ATC 14/2026 RFB/CGIBS, 03/12/2026) — regra transitória de impressão; rótulos/medidas a confirmar no PDF oficial'),
    o.observacao,
    o.atualizado_em
  FROM (SELECT p_company AS c) q
  LEFT JOIN public.fiscal_danfe_opcao o ON o.company_id = p_company
  WHERE p_company IN (SELECT get_user_company_ids()) OR public.is_admin();
$$;

REVOKE ALL ON FUNCTION public.fn_fiscal_danfe_opcao(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_fiscal_danfe_opcao(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_danfe_opcao(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_danfe_opcao(uuid) TO service_role;

-- ── 3) Seed de referência SÓ na empresa DEMO (b0700000-…), default desligado + a confirmar ───────────
INSERT INTO public.fiscal_danfe_opcao (company_id, imprimir_preco_final_tributos, a_confirmar, observacao)
VALUES ('b0700000-0000-4000-a000-000000000004', false, true,
        'DEMO Comércio (GE) — parâmetro criado desligado; liga quando a NT 2026.010 v1.10 estiver confirmada.')
ON CONFLICT (company_id) DO NOTHING;
