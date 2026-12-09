-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Notas de Ajuste de IBS/CBS (seção 2.2): finNFSe (0/1/2), tpNFSeDebito, tpNFSeCredito e grupo gIBSCBSAjuste.
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.2, pág. 3-4). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- A NT 009 v1.02 cria na DPS/NFS-e as Notas de Ajuste de crédito e de débito do IBS/CBS:
--   • finNFSe: domínio deslocado/ampliado — 0 regular, 1 NFS-e de crédito, 2 NFS-e de débito;
--   • tpNFSeDebito (informado só quando finNFSe=2): 01..06 (transferência p/ cooperativas, anulação de
--     crédito por saídas imunes/isentas, débitos de notas não processadas na apuração, multa e juros,
--     transferência de crédito na sucessão, pagamento antecipado);
--   • tpNFSeCredito (informado só quando finNFSe=1): 01 multa e juros, 05 transferência de crédito na sucessão;
--   • grupo gIBSCBSAjuste (em NFSe/infNFSe/DPS/infDPS/IBSCBS/valores/trib/): vIBS e vCBS a ajustar.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): cria o CATÁLOGO NACIONAL do leiaute (código, tag, pai, tipo,
-- ocorrência, tamanho, domínio, regra) das Notas de Ajuste, para a camada de emissão/UI consultar como fonte
-- única — nada de domínio cravado no código.
--
-- RD-107 (nunca induzir a erro): a FONTE é o PDF v1.02 do repositório. O pacote de schemas (XSD) da NFS-e
-- v1.04.00 ainda não está vendorizado no repositório (AnexoVI publicado como planilha de leiaute); por isso
-- os códigos ficam marcados "a_confirmar=false" APENAS quando o domínio está fechado no PDF, e o fechamento
-- do item (emissão real) só ocorre após conferência contra o XSD oficial — esta PR entrega a base de leiaute.
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.fiscal_nfse_rtc_leiaute') = NULL (tabela não existe);
--   * to_regproc('public.fn_fiscal_nfse_rtc_leiaute_listar') = NULL (função não existe);
--   * nenhuma tabela public ~* 'nfse.*leiaute|nfse_rtc' (catálogo novo);
--   * is_admin() existe — guarda de escrita padrão das refs fiscais nacionais.
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL do leiaute (vale para toda empresa que emite NFS-e) — sem company_id.
--     Leitura a authenticated (USING true); ESCRITA só is_admin() (policy *_write).
--   * ENABLE RLS; REVOKE ALL de PUBLIC e anon.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL em objeto existente, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional do leiaute RTC da NFS-e (grupos/campos da reforma) ───────────────────────────
CREATE TABLE IF NOT EXISTS public.fiscal_nfse_rtc_leiaute (
  codigo         text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),   -- ex.: finNFSe, tpNFSeDebito, gIBSCBSAjuste
  secao          text NOT NULL CHECK (length(btrim(secao)) > 0),       -- seção da NT (ex.: 2.2 Notas de Ajuste)
  tag            text NOT NULL CHECK (length(btrim(tag)) > 0),
  caminho        text NOT NULL CHECK (length(btrim(caminho)) > 0),     -- caminho no leiaute (NFSe/infNFSe/DPS/...)
  pai            text,
  tipo_ele       text NOT NULL CHECK (tipo_ele IN ('G','E','CG','CE')),-- Grupo/Elemento (choice group/elem)
  tipo_dado      text CHECK (tipo_dado IN ('N','C','D')),
  ocorrencia     text NOT NULL,
  tamanho        text,
  descricao      text NOT NULL CHECK (length(btrim(descricao)) > 0),
  dominio        jsonb,                                                -- valores enumerados fechados no PDF
  regra          text,                                                 -- condição de preenchimento
  observacao     text,
  producao_em    date,
  prazo_erp      date,
  norma_ref      text NOT NULL DEFAULT 'NFS-e Nacional NT 009 v1.02 / SE-CGNFS-e / 23-10-2026',
  fonte_url      text,
  a_confirmar    boolean NOT NULL DEFAULT false,                       -- domínio dependente de norma/XSD externo
  ativo          boolean NOT NULL DEFAULT true,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.fiscal_nfse_rtc_leiaute IS
  'Catálogo nacional do leiaute RTC da NFS-e (NT 009 v1.02, leiaute v1.04.00): códigos, tags, domínios e regras dos grupos da reforma (IBS/CBS). Referência global, sem company_id; escrita só admin. Fonte: PDF v1.02 do repositório; fechamento por item após conferência contra o XSD oficial (RD-107).';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.fiscal_nfse_rtc_leiaute ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_nfse_rtc_leiaute FROM PUBLIC, anon;

DROP POLICY IF EXISTS fnrl_read  ON public.fiscal_nfse_rtc_leiaute;
CREATE POLICY fnrl_read  ON public.fiscal_nfse_rtc_leiaute FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS fnrl_write ON public.fiscal_nfse_rtc_leiaute;
CREATE POLICY fnrl_write ON public.fiscal_nfse_rtc_leiaute FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.fiscal_nfse_rtc_leiaute TO authenticated;
GRANT ALL    ON public.fiscal_nfse_rtc_leiaute TO service_role;

-- ── 3) Leitura: lista o leiaute (opcional por seção) ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_fiscal_nfse_rtc_leiaute_listar(
  p_secao text DEFAULT NULL,
  p_incluir_inativas boolean DEFAULT false
)
RETURNS TABLE(codigo text, secao text, tag text, caminho text, pai text, tipo_ele text,
              tipo_dado text, ocorrencia text, tamanho text, descricao text, dominio jsonb,
              regra text, observacao text, producao_em date, prazo_erp date, norma_ref text,
              fonte_url text, a_confirmar boolean, ativo boolean, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT v.codigo, v.secao, v.tag, v.caminho, v.pai, v.tipo_ele, v.tipo_dado, v.ocorrencia,
         v.tamanho, v.descricao, v.dominio, v.regra, v.observacao, v.producao_em, v.prazo_erp,
         v.norma_ref, v.fonte_url, v.a_confirmar, v.ativo, v.updated_at
  FROM public.fiscal_nfse_rtc_leiaute v
  WHERE (p_incluir_inativas OR v.ativo)
    AND (p_secao IS NULL OR v.secao = p_secao)
  ORDER BY v.secao, v.caminho, v.codigo;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_nfse_rtc_leiaute_listar(text, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nfse_rtc_leiaute_listar(text, boolean) TO authenticated, service_role;

-- ── 4) Seed da seção 2.2 — Notas de Ajuste de IBS/CBS (domínios fechados no PDF v1.02, pág. 3-4) ──────
INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('finNFSe','2.2 Notas de Ajuste IBS/CBS','finNFSe','NFSe/infNFSe/DPS/infDPS/','infDPS','E','N','1-1','1',
  'Indicador da finalidade da emissão de NFS-e.',
  jsonb_build_object('0','NFS-e regular','1','NFS-e de crédito','2','NFS-e de débito'),
  NULL,'Domínio deslocado/ampliado pela NT 009 v1.02 (seção 2.2).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('tpNFSeDebito','2.2 Notas de Ajuste IBS/CBS','tpNFSeDebito','NFSe/infNFSe/DPS/infDPS/','infDPS','E','N','0-1','2',
  'Indicador do tipo de NFS-e de Ajuste de Débito.',
  jsonb_build_object(
    '01','Transferência de créditos para Cooperativas',
    '02','Anulação de Crédito por Saídas Imunes/Isentas',
    '03','Débitos de notas fiscais não processadas na apuração',
    '04','Multa e juros',
    '05','Transferência de crédito na sucessão',
    '06','Pagamento Antecipado'),
  'Indicado apenas quando finNFSe = 2.','Seção 2.2.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('tpNFSeCredito','2.2 Notas de Ajuste IBS/CBS','tpNFSeCredito','NFSe/infNFSe/DPS/infDPS/','infDPS','E','N','0-1','2',
  'Indicador do tipo de NFS-e de Ajuste de Crédito.',
  jsonb_build_object('01','Multa e juros','05','Transferência de crédito na sucessão'),
  'Indicado apenas quando finNFSe = 1.','Seção 2.2.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gIBSCBSAjuste','2.2 Notas de Ajuste IBS/CBS','gIBSCBSAjuste','NFSe/infNFSe/DPS/infDPS/IBSCBS/valores/trib/','trib','G',NULL,'0-1',NULL,
  'Grupo de informações para as Notas de Ajuste (valores de IBS e CBS a ajustar).',
  NULL,NULL,'Seção 2.2. Criado para informação na DPS dos valores de ajuste de crédito e débito.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('vIBS_ajuste','2.2 Notas de Ajuste IBS/CBS','vIBS','NFSe/infNFSe/DPS/infDPS/IBSCBS/valores/trib/gIBSCBSAjuste/','gIBSCBSAjuste','E','N','1-1','1-15v2',
  'Valor do IBS a ser ajustado.',
  NULL,NULL,'Seção 2.2.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('vCBS_ajuste','2.2 Notas de Ajuste IBS/CBS','vCBS','NFSe/infNFSe/DPS/infDPS/IBSCBS/valores/trib/gIBSCBSAjuste/','gIBSCBSAjuste','E','N','1-1','1-15v2',
  'Valor da CBS a ser ajustada.',
  NULL,NULL,'Seção 2.2.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
