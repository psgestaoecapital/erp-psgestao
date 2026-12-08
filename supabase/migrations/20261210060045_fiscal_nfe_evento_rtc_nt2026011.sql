-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2026.011 v1.00 (Eventos da NF-e/NFC-e no RTC) ·
--   CATÁLOGO NACIONAL DOS EVENTOS RTC por tpEvento (autor, autorizador, tipo de efeito, onda, datas).
-- Norma: Ato Técnico Conjunto RFB/SUFIS/CGIBS/Diretoria-Executiva nº 14, de 03/12/2026 (DOU extra 04/12/2026),
--   art. 1º, I, "b" — NT 2026.011 v1.00 (Eventos da NF-e/NFC-e). A NT 2026.011 substitui a parte de EVENTOS
--   da NT 2025.002. Envio INDIVIDUAL (sem lote). Autorizador SVRS, exceto o 211122 (Ambiente Nacional).
-- Link oficial: https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf
-- Conformidade: NT-NFE-2026.011 (066ea998-46bb-40eb-8616-fc895777a666) · RD-107.
--
-- CONTEXTO (ordem da caixa aud8claudeps, Eng. Chefe #5426c57c / #f7f3083d item 3):
--   "siga com catálogo/regras; o que tocar emissor, mande para o code-desenvolvedor-3 com a especificação
--   pronta." Esta fatia entrega SÓ o CATÁLOGO (referência consultável). A geração/validação dos eventos no
--   emissor (envelope envEventoNFe, assinatura, envio um a um) é NÚCLEO (code-desenvolvedor-3).
--
-- CRONOGRAMA (disponibilização; a obrigatoriedade segue a legislação — ver observacao):
--   ONDA 1 (211122, 211134, 412150, 412154): testes 11/01/2027, produção 18/01/2027. XSD já no repo
--     (docs/fiscal/xsd/nfe/PL_010i_v1.02/Evento/e{tpEvento}_v1.00.xsd).
--   ONDA 2 (112124, 112160, 211114, 211118, 211144, 211154, 211158, 211170, 211180, 211190 + alterações):
--     testes 08/03/2027, produção 05/04/2027. XSD da onda 2 NÃO publicado: catálogo com schema NULL e
--     a_confirmar = true. 211170 só em produção a partir de 2029; 112110 a partir de 2028 (rejeição 1354).
--
-- RD-107 (não induzir a erro):
--   * Fonte = ATC 14/2026 (trecho oficial transcrito na ordem da caixa). Nenhuma regra de rejeição é
--     aplicada aqui — este é um catálogo de referência. O que não está no trecho oficial (ex.: descrição
--     exata de 412150/412154) entra com descricao = 'a confirmar' e a_confirmar = true; nada inventado.
--   * PRAZO ERP (obrigatoriedade/produção): onda 1 até 11/01/2027 (testes). NÃO é para 14/12 — o P0 de
--     14/12 (NT 2025.002 v1.60) vem antes.
--
-- PROVA (RD-38, lido no banco ANTES desta migration via MCP execute_sql, read-only):
--   * to_regclass('public.fiscal_nfe_evento_rtc')          = NULL (tabela não existe);
--   * to_regproc('public.fn_fiscal_nfe_evento_rtc_listar') = NULL (função não existe);
--   * to_regproc('public.is_admin')                        = 'is_admin' (guarda de escrita das refs fiscais).
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL (vale para toda empresa que emite NF-e/NFC-e) — sem company_id.
--     Leitura a authenticated (USING true); ESCRITA só is_admin() (policy *_write).
--   * ENABLE RLS; REVOKE ALL de PUBLIC e anon.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (tp_evento) DO NOTHING. Nenhuma DDL em objeto existente, nenhum dado de
--     cliente. RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional dos eventos RTC (NT 2026.011) por tpEvento ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.fiscal_nfe_evento_rtc (
  tp_evento       text PRIMARY KEY CHECK (tp_evento ~ '^[0-9]{6}$'),  -- ex.: 211122, 211134
  descricao       text NOT NULL CHECK (length(btrim(descricao)) > 0),
  autor           text NOT NULL DEFAULT 'a confirmar'
                    CHECK (autor IN ('emitente','destinatario','fisco','a confirmar')),
  autorizador     text NOT NULL DEFAULT 'SVRS'
                    CHECK (autorizador IN ('SVRS','AN','a confirmar')),       -- AN = Ambiente Nacional
  tipo_efeito     text NOT NULL DEFAULT 'a confirmar'
                    CHECK (tipo_efeito IN ('substitutivo','incremental','nao_incremental','a confirmar')),
  cancelavel      boolean,                                              -- NULL = a confirmar
  onda            integer CHECK (onda IS NULL OR onda IN (1,2)),         -- NULL = a confirmar
  teste_em        date,                                                 -- disponibilização em testes
  producao_em     date,                                                 -- disponibilização em produção
  schema_xsd      text,                                                 -- e{tpEvento}_v1.00.xsd (NULL se não publicado)
  modelo          text NOT NULL DEFAULT '55/65',                        -- 55=NF-e, 65=NFC-e
  envio_individual boolean NOT NULL DEFAULT true,                       -- NT 2026.011: envio um a um, sem lote
  mudanca         text NOT NULL DEFAULT 'novo'
                    CHECK (mudanca IN ('novo','alterado','descricao_alterada')),
  observacao      text,
  a_confirmar     boolean NOT NULL DEFAULT false,   -- true = fato depende de norma/XSD ainda não confirmado
  norma_ref       text NOT NULL DEFAULT 'NT 2026.011 v1.00 (ATC 14/2026 RFB/CGIBS)',
  fonte_url       text,
  ativo           boolean NOT NULL DEFAULT true,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.fiscal_nfe_evento_rtc IS
  'Catálogo nacional dos eventos da NF-e/NFC-e no RTC (NT 2026.011 v1.00, ATC 14/2026). Por tpEvento: autor, autorizador (SVRS/AN), tipo de efeito, onda, datas de testes/produção e schema XSD. A NT 2026.011 substitui a parte de EVENTOS da NT 2025.002; envio individual (sem lote). Referência global, sem company_id; escrita só admin (RD-107). Geração/validação no emissor é núcleo.';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.fiscal_nfe_evento_rtc ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_nfe_evento_rtc FROM PUBLIC, anon;

DROP POLICY IF EXISTS fner_read  ON public.fiscal_nfe_evento_rtc;
CREATE POLICY fner_read  ON public.fiscal_nfe_evento_rtc FOR SELECT TO authenticated
  USING (true);                                            -- referência nacional: toda empresa lê

DROP POLICY IF EXISTS fner_write ON public.fiscal_nfe_evento_rtc;
CREATE POLICY fner_write ON public.fiscal_nfe_evento_rtc FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.fiscal_nfe_evento_rtc TO authenticated;  -- escrita barrada pela policy fner_write
GRANT ALL    ON public.fiscal_nfe_evento_rtc TO service_role;

-- ── 3) Leitura: lista os eventos, opcional por onda/autorizador ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_fiscal_nfe_evento_rtc_listar(
  p_onda integer DEFAULT NULL,
  p_autorizador text DEFAULT NULL,
  p_incluir_inativos boolean DEFAULT false
)
RETURNS TABLE(tp_evento text, descricao text, autor text, autorizador text, tipo_efeito text,
              cancelavel boolean, onda integer, teste_em date, producao_em date, schema_xsd text,
              modelo text, envio_individual boolean, mudanca text, observacao text, a_confirmar boolean,
              norma_ref text, fonte_url text, ativo boolean, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT e.tp_evento, e.descricao, e.autor, e.autorizador, e.tipo_efeito, e.cancelavel, e.onda,
         e.teste_em, e.producao_em, e.schema_xsd, e.modelo, e.envio_individual, e.mudanca, e.observacao,
         e.a_confirmar, e.norma_ref, e.fonte_url, e.ativo, e.updated_at
  FROM public.fiscal_nfe_evento_rtc e
  WHERE (p_incluir_inativos OR e.ativo)
    AND (p_onda IS NULL OR e.onda = p_onda)
    AND (p_autorizador IS NULL OR e.autorizador = p_autorizador)
  ORDER BY e.onda NULLS LAST, e.tp_evento;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_nfe_evento_rtc_listar(integer, text, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nfe_evento_rtc_listar(integer, text, boolean) TO authenticated, service_role;

-- ── 4) Seed (idempotente). Transcrito do trecho oficial da NT 2026.011 v1.00 (ATC 14/2026) ───────────
--      ONDA 1 — XSD já no repo (PL_010i v1.02/Evento). Datas: testes 11/01/2027, produção 18/01/2027.
INSERT INTO public.fiscal_nfe_evento_rtc
  (tp_evento, descricao, autor, autorizador, tipo_efeito, cancelavel, onda, teste_em, producao_em,
   schema_xsd, mudanca, observacao, a_confirmar, fonte_url)
VALUES
 ('211122','Apropriação de crédito de CBS sobre bens devolvidos (vendas anteriores a 2027, art. 379 da LC 214/2025)',
  'destinatario','AN','nao_incremental',true,1,DATE '2027-01-11',DATE '2027-01-18',
  'e211122_v1.00.xsd','novo',
  'Vai ao Ambiente Nacional (rejeição 1355 se enviado à SVRS). Só uma ocorrência ativa (rej. 825). gCreditoCBS 1-990 {nItem N1-3; vCredCBS 13v2}. Ano da NF-e referenciada deve ser anterior a 2027 (rej. 1361).',
  false,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211134','Aceite de crédito na apuração (nota de débito)',
  'destinatario','SVRS','substitutivo',false,1,DATE '2027-01-11',DATE '2027-01-18',
  'e211134_v1.00.xsd','novo',
  'tpAutor=2 (destinatário). P23 indAceitacao N1: 0=não aceite, 1=aceite. A NF-e referenciada deve ser nota de débito tipo 09 (rej. 1353). Modelo 65 não aceito (rej. 491).',
  false,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('412150','Evento RTC onda 1 (412150)',
  'a confirmar','SVRS','a confirmar',NULL,1,DATE '2027-01-11',DATE '2027-01-18',
  'e412150_v1.00.xsd','novo',
  'Onda 1, autorizador SVRS, XSD no repo. Descrição/autor/efeito a confirmar: não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('412154','Evento RTC onda 1 (412154)',
  'a confirmar','SVRS','a confirmar',NULL,1,DATE '2027-01-11',DATE '2027-01-18',
  'e412154_v1.00.xsd','novo',
  'Onda 1, autorizador SVRS, XSD no repo. Descrição/autor/efeito a confirmar: não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf')
ON CONFLICT (tp_evento) DO NOTHING;

--      ONDA 2 — XSD NÃO publicado (schema NULL, a_confirmar = true). Datas: testes 08/03/2027, produção 05/04/2027.
INSERT INTO public.fiscal_nfe_evento_rtc
  (tp_evento, descricao, autor, autorizador, tipo_efeito, cancelavel, onda, teste_em, producao_em,
   schema_xsd, mudanca, observacao, a_confirmar, fonte_url)
VALUES
 ('112160','Informação de Pagamento Antecipado',
  'emitente','SVRS','incremental',true,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'novo',
  'Liga com a nota de adiantamento já implantada. Autor só o emitente (rej. 574). gPagAntecipado 1-990 {nItem; gRefNFe 1-99 {refNFe}}. A NF-e referenciada deve ser nota de débito tipo 06 (rej. 1349). XSD da onda 2 ainda não publicado.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211190','Estorno de crédito genérico',
  'destinatario','SVRS','incremental',true,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'novo',
  'gCredito 1-990 {nItem, vCredIBS, vCredCBS, cMotivo (1/2/9), xMotivo até 500}. Rejeições 491 e 575. XSD da onda 2 ainda não publicado.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211180','Participação em consórcio',
  'a confirmar','SVRS','substitutivo',false,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'novo',
  'gPercParticipacao 1-6000 {nOcor, cUFEnteGov, cMunEnteGov, cUniao=91, pParticipacao}. Soma = 100 (rej. 1365). tpOperGov da NF-e deve ser 1 ou 4 (rej. 1353). XSD da onda 2 ainda não publicado.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('112124','Evento RTC onda 2 (112124)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'novo','Onda 2. Descrição/autor/efeito e XSD a confirmar (não publicado no trecho oficial transcrito).',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211114','Evento RTC onda 2 (211114)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'novo','Onda 2. Descrição/autor/efeito e XSD a confirmar (não publicado no trecho oficial transcrito).',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211118','Evento RTC onda 2 (211118)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'novo','Onda 2. Descrição/autor/efeito e XSD a confirmar (não publicado no trecho oficial transcrito).',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211144','Evento RTC onda 2 (211144)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'novo','Onda 2. Descrição/autor/efeito e XSD a confirmar (não publicado no trecho oficial transcrito).',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211154','Evento RTC onda 2 (211154)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'novo','Onda 2. Descrição/autor/efeito e XSD a confirmar (não publicado no trecho oficial transcrito).',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211158','Evento RTC onda 2 (211158)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'novo','Onda 2. Descrição/autor/efeito e XSD a confirmar (não publicado no trecho oficial transcrito).',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211170','Evento RTC onda 2 (211170)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2029-01-01',
  NULL,'novo','Onda 2 na disponibilização, mas só em PRODUÇÃO a partir de 2029 (rej. 1354; não vale em homologação). Descrição/autor/efeito e XSD a confirmar.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf')
ON CONFLICT (tp_evento) DO NOTHING;
