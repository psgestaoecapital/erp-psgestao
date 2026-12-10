-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2025.002 v1.60 RTC (NF-e/NFC-e IBS/CBS/IS)
-- Ato Técnico Conjunto RFB/CGIBS nº 14/2026 · publicada 04/12/2026 · etapa 1 em produção 14/12/2026.
-- Radar id 8640f2dc-e65d-4df4-8ffd-d8c5c1cc8acf · conformidade legal ef9d15d7-fb10-44c6-aa70-a786d97c3601.
--
-- CONTEXTO (ordem da caixa aud8claudeps #577f9c6f, Eng. Chefe): a etapa 1 da NT corrige/FLEXIBILIZA
-- regras de VALIDAÇÃO da NF-e/NFC-e para não bloquear localmente o que a NT passou a aceitar:
--   (1) devolução, nota de crédito/débito e documentos ligados a operações ANTERIORES à vigência do
--       RTC — não exigir os grupos novos (IBS/CBS/IS) quando a operação referenciada é anterior;
--   (2) TOLERÂNCIA para pequenas diferenças de cálculo (arredondamento) nos valores da reforma.
-- "Regra fiscal é PARÂMETRO, não código" (CEO): esta fatia cria o CATÁLOGO NACIONAL dessas regras de
-- flexibilização para a camada de emissão/validação local consultar. É a fatia que NÃO depende do XSD
-- (o pacote de schemas v1.60 ainda não foi publicado; o leiaute/validação por XSD vem em fatia posterior).
--
-- RD-107 / RD-38: valor legal NÃO confirmado = marcado "a confirmar" (a_confirmar=true) e NÃO aplicado.
--   O PDF oficial v1.60 ainda NÃO está no repositório (docs/fiscal/nt não contém o v1.60; só há XSD
--   PL_010b_NT2025_002 até v1.30). Por isso a TOLERÂNCIA de arredondamento entra sem valor numérico
--   (valor_param NULL, a_confirmar=true): será preenchida quando o PDF v1.60 chegar e for conferido.
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.fiscal_rtc_validacao_flex') = NULL (tabela não existe);
--   * não há fn_fiscal_rtc_validacao_flex_listar;
--   * is_admin() existe (users.role IN ('adm','acesso_total')) — mesma guarda de escrita da
--     fiscal_reforma_parametro (policy frp_write).
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL (regra vale para todas as empresas que emitem NF-e/NFC-e) — não tem
--     company_id; o recorte por empresa não se aplica. Leitura liberada a authenticated (USING true),
--     ESCRITA só is_admin() (policy *_write), igual à fiscal_reforma_parametro.
--   * ENABLE RLS; REVOKE ALL de anon e PUBLIC; nada para anônimo.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL em objeto existente, nenhuma alteração
--     de dado de cliente, nenhuma regra fiscal cravada em código.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional das regras de flexibilização de validação da NT 2025.002 v1.60 RTC ──────────
CREATE TABLE IF NOT EXISTS public.fiscal_rtc_validacao_flex (
  codigo        text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),
  titulo        text NOT NULL CHECK (length(btrim(titulo)) > 0),
  descricao     text NOT NULL CHECK (length(btrim(descricao)) > 0),
  tipo          text NOT NULL CHECK (tipo IN ('excecao_validacao','tolerancia')),
  valor_param   numeric,                 -- preenchido só quando a NT define número (ex.: tolerância); NULL = não aplicado
  unidade       text,                    -- unidade do valor_param quando houver (ex.: 'BRL', 'pct')
  a_confirmar   boolean NOT NULL DEFAULT false,  -- true = valor legal ainda não confirmado; regra NÃO aplicada
  etapa         integer NOT NULL DEFAULT 1 CHECK (etapa BETWEEN 1 AND 3),
  producao_em   date,                    -- data de produção da etapa (etapa 1 = 2026-12-14)
  norma_ref     text NOT NULL DEFAULT 'NT 2025.002 v1.60 RTC / ATC RFB-CGIBS nº 14 / 04-12-2026',
  fonte_url     text,
  observacao    text,
  ativo         boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.fiscal_rtc_validacao_flex IS
  'Catálogo nacional das regras de FLEXIBILIZAÇÃO de validação local da NF-e/NFC-e introduzidas pela NT 2025.002 v1.60 RTC (etapa 1, 14/12/2026). Referência global, sem company_id; escrita só admin. Valor não confirmado = a_confirmar=true e não aplicado (RD-107).';
COMMENT ON COLUMN public.fiscal_rtc_validacao_flex.valor_param IS 'Valor numérico da regra quando a NT o define (ex.: tolerância de arredondamento); NULL enquanto a_confirmar=true.';
COMMENT ON COLUMN public.fiscal_rtc_validacao_flex.a_confirmar IS 'true = valor legal ainda não confirmado no PDF oficial; a regra NÃO é aplicada até ser confirmada (RD-107).';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.fiscal_rtc_validacao_flex ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_rtc_validacao_flex FROM PUBLIC, anon;

DROP POLICY IF EXISTS frvf_read  ON public.fiscal_rtc_validacao_flex;
CREATE POLICY frvf_read  ON public.fiscal_rtc_validacao_flex FOR SELECT TO authenticated
  USING (true);                                            -- referência nacional: toda empresa lê

DROP POLICY IF EXISTS frvf_write ON public.fiscal_rtc_validacao_flex;
CREATE POLICY frvf_write ON public.fiscal_rtc_validacao_flex FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.fiscal_rtc_validacao_flex TO authenticated;   -- escrita fica barrada pela policy frvf_write
GRANT ALL    ON public.fiscal_rtc_validacao_flex TO service_role;

-- ── 3) Leitura: lista as regras ativas (a_confirmar sinalizado) ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_fiscal_rtc_validacao_flex_listar(p_incluir_inativas boolean DEFAULT false)
RETURNS TABLE(codigo text, titulo text, descricao text, tipo text, valor_param numeric, unidade text,
              a_confirmar boolean, etapa integer, producao_em date, norma_ref text, fonte_url text,
              observacao text, ativo boolean, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT f.codigo, f.titulo, f.descricao, f.tipo, f.valor_param, f.unidade, f.a_confirmar, f.etapa,
         f.producao_em, f.norma_ref, f.fonte_url, f.observacao, f.ativo, f.updated_at
  FROM public.fiscal_rtc_validacao_flex f
  WHERE (p_incluir_inativas OR f.ativo)
  ORDER BY f.etapa, f.codigo;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_rtc_validacao_flex_listar(boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_rtc_validacao_flex_listar(boolean) TO authenticated, service_role;

-- ── 4) Seed das regras da etapa 1 (idempotente). TOLERÂNCIA sem valor = "a confirmar" (RD-107) ───────
INSERT INTO public.fiscal_rtc_validacao_flex
  (codigo, titulo, descricao, tipo, valor_param, unidade, a_confirmar, etapa, producao_em, fonte_url, observacao)
VALUES
 ('RTC_EXCECAO_OPER_ANTERIOR_VIGENCIA',
  'Operação anterior à vigência: devolução, crédito e débito',
  'Não exigir os grupos novos do RTC (IBS/CBS/IS) na validação local quando a NF-e/NFC-e for devolução, '
  'nota de crédito/débito ou documento ligado a operação ANTERIOR à vigência do RTC. A validação local do '
  'ERP não deve bloquear esses documentos por ausência dos grupos novos.',
  'excecao_validacao', NULL, NULL, false, 1, DATE '2026-12-14',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',
  'Exceção descritiva (sem valor numérico); aplicada na camada de validação local da emissão.'),
 ('RTC_TOLERANCIA_ARREDONDAMENTO',
  'Tolerância para pequenas diferenças de cálculo',
  'Aceitar pequenas diferenças de arredondamento nos valores do RTC sem bloquear a emissão. O valor exato '
  'da tolerância depende do PDF oficial v1.60 (ainda não publicado no repositório) — enquanto não '
  'confirmado, a regra fica "a confirmar" e NÃO é aplicada (RD-107).',
  'tolerancia', NULL, 'BRL', true, 1, DATE '2026-12-14',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',
  'Valor da tolerância a confirmar no PDF oficial v1.60 (não publicado em 06/12/2026).')
ON CONFLICT (codigo) DO NOTHING;
