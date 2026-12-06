-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2026.006 v1.02 (NF-e/NFC-e · vinculação da
-- transação de pagamento do DF-e · Split Payment) · REGRAS DE VALIDAÇÃO (rejeições) · produção 14/12/2026.
-- Norma: NT 2026.006 v1.02 (RFB/CGIBS) · PDF docs/fiscal/nt/NT_2026.006_v1.02_RTC_VinculacaoPagamento.pdf
--   seção 3 "Regras de Validação" (pág. 7-8) e seção 4.1.3 "Validação das Regras de Negócio – Específicas"
--   do Evento 110300 (pág. 10). Fonte oficial: https://dfe-portal.svrs.rs.gov.br/NFe/Documentos · RD-107.
--
-- CONTEXTO (ordem da caixa aud8claudeps, Eng. Chefe #63101384 item 1 / #db20d800 / #4b497c3d):
-- A fatia anterior (20261208130045_fiscal_nfe_vinc_pagamento_nt2026006.sql, já na main) criou o CATÁLOGO
-- DO LEIAUTE do grupo YC (gPgtoVinc) e do Evento 110300. Esta fatia cria o CATÁLOGO NACIONAL DAS REGRAS
-- DE VALIDAÇÃO (rejeições) que a camada de emissão/validação do DF-e deve aplicar quando o grupo opcional
-- for informado. "Regra fiscal é PARÂMETRO, não código" (CEO): a rejeição (código, mensagem, descrição,
-- campo/tag) vira linha de referência consultável, não número cravado no código.
--
-- PREPARATÓRIO (RD-107 / não induzir a erro): a própria NT 2026.006 (pág. 3) dispensa preenchimento/uso
-- dos campos de split payment em 2026; o uso efetivo é previsto para 2027. Por isso toda regra entra com
-- preparatorio=true e vigencia_uso=2027-01-01. As regras só são AVALIADAS quando o emitente opta por
-- informar o grupo gPgtoVinc / emitir o Evento 110300 ("Se informado grupo ..."). O domínio de tpMeioPgto
-- (rejeições 1273) depende da Tabela Nacional de Códigos de Meios de Pagamento (Informe Técnico 2026.001),
-- ainda não vendorizada no repositório: essas regras entram com a_confirmar=true e NÃO são aplicadas até a
-- tabela de domínio ser confirmada (o ERP não marca inválido o que ainda não pode validar — RD-107).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.fiscal_nfe_vinc_pagamento_regra') = NULL (tabela não existe);
--   * to_regproc('public.fn_fiscal_nfe_vinc_pagamento_regra_listar') = NULL (função não existe);
--   * to_regclass('public.fiscal_nfe_vinc_pagamento') = 'fiscal_nfe_vinc_pagamento' (catálogo do leiaute
--     já na main — esta fatia é o par de regras daquele leiaute);
--   * is_admin() existe (users.role IN ('adm','acesso_total')) — mesma guarda das demais tabelas de
--     referência fiscal nacional.
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL (vale para toda empresa que emite NF-e/NFC-e) — não tem company_id;
--     o recorte por empresa não se aplica. Leitura liberada a authenticated (USING true), ESCRITA só
--     is_admin() (policy *_write).
--   * ENABLE RLS; REVOKE ALL de PUBLIC e anon.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL em objeto existente, nenhuma alteração
--     de dado de cliente, nenhuma regra fiscal cravada em código.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional das regras de validação (rejeições) da vinculação de pagamento ──────────────
CREATE TABLE IF NOT EXISTS public.fiscal_nfe_vinc_pagamento_regra (
  codigo        text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),   -- ex.: YC05-10, P26-10
  origem        text NOT NULL CHECK (origem IN ('grupo_yc','evento_110300')),
  campo_ref     text NOT NULL CHECK (length(btrim(campo_ref)) > 0),   -- campo do leiaute (ex.: YC05, P26)
  tag           text,                                                 -- tag XML avaliada (ex.: tpMeioPgto)
  modelo        text NOT NULL DEFAULT '55/65',                        -- modelos do DF-e (55=NF-e, 65=NFC-e)
  regra         text NOT NULL CHECK (length(btrim(regra)) > 0),       -- texto da regra de validação (NT seção 3)
  aplicacao     text NOT NULL DEFAULT 'Obrig' CHECK (aplicacao IN ('Obrig','Facul','N/A')),
  rejeicao_cod  integer NOT NULL CHECK (rejeicao_cod > 0),            -- código de rejeição (Msg): 215/1273/1274/466
  descricao_erro text NOT NULL CHECK (length(btrim(descricao_erro)) > 0),
  validada_por  text NOT NULL DEFAULT 'regra_negocio'
                  CHECK (validada_por IN ('schema_xml','regra_negocio')),  -- 215 é validação do Schema XML
  observacao    text,
  preparatorio  boolean NOT NULL DEFAULT true,   -- true = não exigido em 2026 (NT pág. 3); uso efetivo 2027
  a_confirmar   boolean NOT NULL DEFAULT false,  -- true = domínio depende de norma externa não vendorizada
  vigencia_uso  date,                            -- a partir de quando a regra é efetivamente aplicada (2027)
  producao_em   date,                            -- data de produção do leiaute no DF-e (2026-12-14)
  norma_ref     text NOT NULL DEFAULT 'NT 2026.006 v1.02 RTC / RFB-CGIBS',
  fonte_url     text,
  ativo         boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.fiscal_nfe_vinc_pagamento_regra IS
  'Catálogo nacional das regras de validação (rejeições) do grupo YC (gPgtoVinc) e do Evento 110300 da NF-e/NFC-e, NT 2026.006 v1.02 RTC (produção 14/12/2026). Par do catálogo de leiaute fiscal_nfe_vinc_pagamento. Regras PREPARATÓRIAS (uso efetivo previsto para 2027, split payment) — avaliadas só quando o grupo opcional é informado. Referência global, sem company_id; escrita só admin (RD-107).';
COMMENT ON COLUMN public.fiscal_nfe_vinc_pagamento_regra.validada_por IS
  'schema_xml = rejeição aplicada pelo próprio Schema XML (ex.: 215, duplicidade); regra_negocio = regra de negócio do DF-e.';
COMMENT ON COLUMN public.fiscal_nfe_vinc_pagamento_regra.a_confirmar IS
  'true = o domínio da tag depende de norma externa ainda não confirmada no repositório (tpMeioPgto = Tabela Nacional de Códigos de Meios de Pagamento, Informe Técnico 2026.001). A regra não é aplicada até confirmar (RD-107, não induzir a erro).';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.fiscal_nfe_vinc_pagamento_regra ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_nfe_vinc_pagamento_regra FROM PUBLIC, anon;

DROP POLICY IF EXISTS fnvpr_read  ON public.fiscal_nfe_vinc_pagamento_regra;
CREATE POLICY fnvpr_read  ON public.fiscal_nfe_vinc_pagamento_regra FOR SELECT TO authenticated
  USING (true);                                            -- referência nacional: toda empresa lê

DROP POLICY IF EXISTS fnvpr_write ON public.fiscal_nfe_vinc_pagamento_regra;
CREATE POLICY fnvpr_write ON public.fiscal_nfe_vinc_pagamento_regra FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.fiscal_nfe_vinc_pagamento_regra TO authenticated;  -- escrita barrada pela policy fnvpr_write
GRANT ALL    ON public.fiscal_nfe_vinc_pagamento_regra TO service_role;

-- ── 3) Leitura: lista as regras (preparatorio/a_confirmar sinalizados), opcional por origem/rejeição ──
CREATE OR REPLACE FUNCTION public.fn_fiscal_nfe_vinc_pagamento_regra_listar(
  p_origem text DEFAULT NULL,
  p_rejeicao_cod integer DEFAULT NULL,
  p_incluir_inativas boolean DEFAULT false
)
RETURNS TABLE(codigo text, origem text, campo_ref text, tag text, modelo text, regra text,
              aplicacao text, rejeicao_cod integer, descricao_erro text, validada_por text,
              observacao text, preparatorio boolean, a_confirmar boolean, vigencia_uso date,
              producao_em date, norma_ref text, fonte_url text, ativo boolean, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT r.codigo, r.origem, r.campo_ref, r.tag, r.modelo, r.regra, r.aplicacao, r.rejeicao_cod,
         r.descricao_erro, r.validada_por, r.observacao, r.preparatorio, r.a_confirmar,
         r.vigencia_uso, r.producao_em, r.norma_ref, r.fonte_url, r.ativo, r.updated_at
  FROM public.fiscal_nfe_vinc_pagamento_regra r
  WHERE (p_incluir_inativas OR r.ativo)
    AND (p_origem IS NULL OR r.origem = p_origem)
    AND (p_rejeicao_cod IS NULL OR r.rejeicao_cod = p_rejeicao_cod)
  ORDER BY r.origem, r.campo_ref;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_nfe_vinc_pagamento_regra_listar(text, integer, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nfe_vinc_pagamento_regra_listar(text, integer, boolean) TO authenticated, service_role;

-- ── 4) Seed das regras (idempotente). Transcrito do PDF NT 2026.006 v1.02, seções 3 e 4.1.3 ──────────
INSERT INTO public.fiscal_nfe_vinc_pagamento_regra
  (codigo, origem, campo_ref, tag, modelo, regra, aplicacao, rejeicao_cod, descricao_erro,
   validada_por, observacao, preparatorio, a_confirmar, vigencia_uso, producao_em, fonte_url)
VALUES
 -- Seção 3 · Regras de Validação do grupo YC (gPgtoVinc) na emissão da NF-e/NFC-e
 ('YC03-10','grupo_yc','YC03','nPag','55/65',
  'Se informado o grupo de Vinculação com a Transação de Pagamento (gPgtoVinc): atributo "nPag" duplicado.',
  'Obrig',215,'Rejeição: Falha no esquema XML','schema_xml',
  'Validação realizada pelo Schema XML (nPag é o numerador único de cada ocorrência de pagamento).',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('YC04-20','grupo_yc','YC04','idTransacao','55/65',
  'Se informado o grupo de Vinculação com a Transação de Pagamento (gPgtoVinc): atributo "idTransacao" duplicado.',
  'Obrig',215,'Rejeição: Falha no esquema XML','schema_xml',
  'Validação realizada pelo Schema XML.',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('YC05-10','grupo_yc','YC05','tpMeioPgto','55/65',
  'Se informado o grupo gPgtoVinc: para cada ocorrência de pagamento vinculado (gPgto), código do meio de pagamento inválido (tpMeioPgto).',
  'Obrig',1273,'Rejeição: Meio de pagamento inválido [nPag: 999]','regra_negocio',
  'Domínio = Tabela Nacional de Códigos de Meios de Pagamento (Informe Técnico 2026.001 dos DF-e), ainda não vendorizada — a_confirmar.',
  true,true,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('YC06-10','grupo_yc','YC06','CNPJReceb','55/65',
  'Se informado o grupo gPgtoVinc: CNPJ do recebedor do pagamento inválido (CNPJReceb).',
  'Obrig',1274,'Rejeição: CNPJ do recebedor do pagamento inválido [nPag: 999]','regra_negocio',
  'CNPJ completo (14 díg.) do recebedor; pode ser diferente do CNPJ do fornecedor no documento fiscal.',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 -- Seção 4.1.3 · Regras de negócio específicas do Evento 110300 (Vinculação Pagamento)
 ('P21-10','evento_110300','P21','tpAutor','55/65',
  'Tipo do Autor difere de "1=Empresa Emitente".',
  'Obrig',466,'Rejeição: Evento com Tipo de Autor incompatível','regra_negocio',
  'O Evento 110300 só pode ser gerado pelo emitente da NF-e/NFC-e (tpAutor=1).',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('P26-10','evento_110300','P26','tpMeioPgto','55/65',
  'Código do meio de pagamento inválido (tpMeioPgto).',
  'Obrig',1273,'Rejeição: Meio de pagamento inválido','regra_negocio',
  'Domínio = Tabela Nacional de Códigos de Meios de Pagamento (Informe Técnico 2026.001 dos DF-e), ainda não vendorizada — a_confirmar.',
  true,true,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('P27-10','evento_110300','P27','CNPJReceb','55/65',
  'CNPJ do recebedor do pagamento inválido (CNPJReceb).',
  'Obrig',1274,'Rejeição: CNPJ do recebedor do pagamento inválido','regra_negocio',
  'CNPJ completo (14 díg.) do recebedor do pagamento.',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos')
ON CONFLICT (codigo) DO NOTHING;
