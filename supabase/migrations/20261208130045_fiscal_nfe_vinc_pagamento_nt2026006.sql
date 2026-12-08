-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2026.006 v1.02 (NF-e/NFC-e · vinculação da
-- transação de pagamento do DF-e · Split Payment) · etapa em produção 14/12/2026.
-- Norma: NT 2026.006 v1.02 (RFB/CGIBS) · PDF em docs/fiscal/nt/NT_2026.006_v1.02_RTC_VinculacaoPagamento.pdf
-- Fonte oficial: https://dfe-portal.svrs.rs.gov.br/NFe/Documentos · RD-107.
--
-- CONTEXTO (ordem da caixa aud8claudeps, Eng. Chefe #63101384 / #db20d800 / #4b497c3d):
-- A NT 2026.006 cria o grupo YC "gPgtoVinc" (Vinculação com a Transação de Pagamento) na NF-e/NFC-e
-- (modelos 55/65) e o Evento 110300 "Vinculação Pagamento". São campos PREPARATÓRIOS: a própria NT diz
-- (pág. 3) que "Não há exigência de preenchimento ou uso dos campos de split payment em 2026 no ambiente
-- de produção" e que "a ativação efetiva desses campos ocorrerá somente quando o mecanismo de split
-- payment entrar em vigência, prevista para 2027". O que o ERP precisa em 14/12/2026 é SUPORTAR o grupo
-- OPCIONAL sem quebrar a emissão e NÃO induzir o cliente a preencher/usar em 2026.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): esta fatia cria o CATÁLOGO NACIONAL dos campos do grupo YC
-- e do Evento 110300 (ID, tag, pai, tipo, ocorrência, tamanho, descrição) para a camada de emissão/UI
-- consultar o leiaute como fonte única. É a fatia de LEIAUTE/REGRAS que não depende de XSD ausente: o
-- pacote de schema específico do grupo YC (e110300_v1.00.xsd) ainda NÃO está no repositório — por isso o
-- campo schema_disponivel fica false e o uso em produção fica preparatório/2027, marcado "a confirmar"
-- onde a tabela nacional de domínio depende de norma externa (tpMeioPgto = Informe Técnico 2026.001).
--
-- RD-107 / RD-38: nada é aplicado/exigido em 2026 (preparatorio=true, vigencia_uso=2027-01-01).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.fiscal_nfe_vinc_pagamento') = NULL (tabela não existe);
--   * to_regproc('public.fn_fiscal_nfe_vinc_pagamento_listar') = NULL (função não existe);
--   * is_admin() existe (users.role IN ('adm','acesso_total')) — mesma guarda de escrita das demais
--     tabelas de referência fiscal nacional (ex.: fiscal_rtc_validacao_flex).
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL do leiaute (vale para toda empresa que emite NF-e/NFC-e) — não tem
--     company_id; o recorte por empresa não se aplica. Leitura liberada a authenticated (USING true),
--     ESCRITA só is_admin() (policy *_write).
--   * ENABLE RLS; REVOKE ALL de PUBLIC e anon.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL em objeto existente, nenhuma alteração
--     de dado de cliente, nenhuma regra fiscal cravada em código.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional do leiaute da vinculação de pagamento (grupo YC + Evento 110300) ────────────
CREATE TABLE IF NOT EXISTS public.fiscal_nfe_vinc_pagamento (
  codigo        text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),  -- ex.: YC03, EV110300_P25
  origem        text NOT NULL CHECK (origem IN ('grupo_yc','evento_110300')),
  id_leiaute    text NOT NULL CHECK (length(btrim(id_leiaute)) > 0), -- ID do leiaute (YC01..YC07, P17..P28)
  tag           text NOT NULL CHECK (length(btrim(tag)) > 0),        -- tag XML (gPgtoVinc, gPgto, nPag, ...)
  pai           text,                                                -- tag pai no leiaute
  tipo_ele      text NOT NULL CHECK (tipo_ele IN ('G','A','E')),     -- Grupo / Atributo / Elemento
  tipo_dado     text CHECK (tipo_dado IN ('N','C')),                 -- N=numérico, C=caractere (NULL p/ grupo)
  ocorrencia    text NOT NULL,                                       -- ex.: 0-1, 1-99, 1-1
  tam_min       integer CHECK (tam_min IS NULL OR tam_min >= 0),
  tam_max       integer CHECK (tam_max IS NULL OR tam_max >= 0),
  descricao     text NOT NULL CHECK (length(btrim(descricao)) > 0),
  observacao    text,
  preparatorio  boolean NOT NULL DEFAULT true,   -- true = campo preparatório; não exigido em 2026 (NT pág. 3)
  a_confirmar   boolean NOT NULL DEFAULT false,  -- true = domínio depende de norma externa ainda não vendorizada
  vigencia_uso  date,                            -- a partir de quando o uso efetivo é previsto (split payment 2027)
  producao_em   date,                            -- data de produção do leiaute no DF-e (2026-12-14)
  norma_ref     text NOT NULL DEFAULT 'NT 2026.006 v1.02 RTC / RFB-CGIBS',
  fonte_url     text,
  ativo         boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.fiscal_nfe_vinc_pagamento IS
  'Catálogo nacional do leiaute do grupo YC (gPgtoVinc) e do Evento 110300 (Vinculação Pagamento) da NF-e/NFC-e, NT 2026.006 v1.02 RTC (produção 14/12/2026). Campos PREPARATÓRIOS (uso efetivo previsto para 2027, split payment) — não exigidos em 2026. Referência global, sem company_id; escrita só admin (RD-107).';
COMMENT ON COLUMN public.fiscal_nfe_vinc_pagamento.preparatorio IS
  'true = campo preparatório; a NT 2026.006 (pág. 3) dispensa preenchimento/uso em 2026 na produção. Uso efetivo previsto para 2027.';
COMMENT ON COLUMN public.fiscal_nfe_vinc_pagamento.a_confirmar IS
  'true = domínio depende de norma externa ainda não confirmada no repositório (ex.: tpMeioPgto = Tabela Nacional de Códigos de Meios de Pagamento, Informe Técnico 2026.001). Não aplicado até confirmar (RD-107).';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.fiscal_nfe_vinc_pagamento ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_nfe_vinc_pagamento FROM PUBLIC, anon;

DROP POLICY IF EXISTS fnvp_read  ON public.fiscal_nfe_vinc_pagamento;
CREATE POLICY fnvp_read  ON public.fiscal_nfe_vinc_pagamento FOR SELECT TO authenticated
  USING (true);                                            -- referência nacional: toda empresa lê

DROP POLICY IF EXISTS fnvp_write ON public.fiscal_nfe_vinc_pagamento;
CREATE POLICY fnvp_write ON public.fiscal_nfe_vinc_pagamento FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.fiscal_nfe_vinc_pagamento TO authenticated;   -- escrita barrada pela policy fnvp_write
GRANT ALL    ON public.fiscal_nfe_vinc_pagamento TO service_role;

-- ── 3) Leitura: lista o leiaute (preparatorio/a_confirmar sinalizados), opcional por origem ──────────
CREATE OR REPLACE FUNCTION public.fn_fiscal_nfe_vinc_pagamento_listar(
  p_origem text DEFAULT NULL,
  p_incluir_inativas boolean DEFAULT false
)
RETURNS TABLE(codigo text, origem text, id_leiaute text, tag text, pai text, tipo_ele text,
              tipo_dado text, ocorrencia text, tam_min integer, tam_max integer, descricao text,
              observacao text, preparatorio boolean, a_confirmar boolean, vigencia_uso date,
              producao_em date, norma_ref text, fonte_url text, ativo boolean, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT v.codigo, v.origem, v.id_leiaute, v.tag, v.pai, v.tipo_ele, v.tipo_dado, v.ocorrencia,
         v.tam_min, v.tam_max, v.descricao, v.observacao, v.preparatorio, v.a_confirmar,
         v.vigencia_uso, v.producao_em, v.norma_ref, v.fonte_url, v.ativo, v.updated_at
  FROM public.fiscal_nfe_vinc_pagamento v
  WHERE (p_incluir_inativas OR v.ativo)
    AND (p_origem IS NULL OR v.origem = p_origem)
  ORDER BY v.origem, v.id_leiaute;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_nfe_vinc_pagamento_listar(text, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nfe_vinc_pagamento_listar(text, boolean) TO authenticated, service_role;

-- ── 4) Seed do leiaute (idempotente). Campos preparatórios, uso efetivo previsto para 2027 ──────────
INSERT INTO public.fiscal_nfe_vinc_pagamento
  (codigo, origem, id_leiaute, tag, pai, tipo_ele, tipo_dado, ocorrencia, tam_min, tam_max,
   descricao, observacao, preparatorio, a_confirmar, vigencia_uso, producao_em, fonte_url)
VALUES
 -- Grupo YC — Informações da Vinculação com a Transação de Pagamento do DF-e (Split Payment)
 ('YC01','grupo_yc','YC01','gPgtoVinc','A01','G',NULL,'0-1',NULL,NULL,
  'Grupo de informações da Vinculação com a Transação de Pagamento.',
  'Informar sempre que a transação de pagamento for iniciada antes da emissão do DF-e (ex.: boleto ou QR Code Pix dinâmico gerado antes do DF-e).',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('YC02','grupo_yc','YC02','gPgto','YC01','G',NULL,'1-99',NULL,NULL,
  'Dados de cada pagamento previsto para o DF-e.',NULL,
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('YC03','grupo_yc','YC03','nPag','YC02','A','N','1-1',3,3,
  'Atributo numerador único de cada ocorrência de pagamento.',
  'O schema impede nPag duplicado (rejeição 215).',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('YC04','grupo_yc','YC04','idTransacao','YC02','A','C','1-1',2,35,
  'Atributo identificador da transação financeira, conforme a transação de pagamento.',
  'O schema impede idTransacao duplicado (rejeição 215).',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('YC05','grupo_yc','YC05','tpMeioPgto','YC02','E','N','1-1',2,2,
  'Código do meio de pagamento.',
  'Domínio = Tabela Nacional de Códigos de Meios de Pagamento (Informe Técnico 2026.001 dos DF-e), ainda não vendorizada — a_confirmar. Rejeição 1273 se inválido.',
  true,true,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('YC06','grupo_yc','YC06','CNPJReceb','YC02','E','C','1-1',14,14,
  'CNPJ completo do recebedor do pagamento (fornecedor, plataforma ou outra entidade que receba o pagamento do adquirente).',
  'Pode ser diferente do CNPJ do fornecedor no documento fiscal. Rejeição 1274 se inválido.',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('YC07','grupo_yc','YC07','CNPJBasePSP','YC02','E','C','1-1',8,8,
  'CNPJ base da instituição financeira ou de pagamento utilizada pelo recebedor do pagamento.',NULL,
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 -- Evento 110300 — Vinculação Pagamento (parte específica detEvento)
 ('EV110300_P19','evento_110300','P19','descEvento','P17','E','C','1-1',20,20,
  'Descrição do Evento: "Vinculação Pagamento".',NULL,
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('EV110300_P21','evento_110300','P21','tpAutor','P17','E','N','1-1',1,1,
  'Tipo do autor do Evento. Informar 1=Empresa Emitente.',
  'Rejeição 466 se o tipo do autor diferir de 1=Empresa Emitente.',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('EV110300_P23','evento_110300','P23','nProt','P17','E','N','1-1',15,15,
  'Número do protocolo de autorização do DF-e ao qual o Evento se vincula.',NULL,
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('EV110300_P24','evento_110300','P24','gPgto','P17','G',NULL,'1-1',NULL,NULL,
  'Dados de cada pagamento previsto para o DF-e (parte específica do Evento).',NULL,
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('EV110300_P25','evento_110300','P25','idTransacao','P24','A','C','1-1',2,35,
  'Atributo identificador da transação financeira, conforme a transação de pagamento.',NULL,
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('EV110300_P26','evento_110300','P26','tpMeioPgto','P24','E','N','1-1',2,2,
  'Código do meio de pagamento.',
  'Domínio = Tabela Nacional de Códigos de Meios de Pagamento (Informe Técnico 2026.001), ainda não vendorizada — a_confirmar. Rejeição 1273 se inválido.',
  true,true,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('EV110300_P27','evento_110300','P27','CNPJReceb','P24','E','C','1-1',14,14,
  'CNPJ completo do recebedor do pagamento.',
  'Rejeição 1274 se inválido.',
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('EV110300_P28','evento_110300','P28','CNPJBasePSP','P24','E','C','1-1',8,8,
  'CNPJ base da instituição financeira ou de pagamento utilizada pelo recebedor do pagamento.',NULL,
  true,false,DATE '2027-01-01',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos')
ON CONFLICT (codigo) DO NOTHING;
