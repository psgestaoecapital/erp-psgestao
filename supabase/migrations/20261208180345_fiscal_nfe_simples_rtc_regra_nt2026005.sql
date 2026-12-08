-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2026.005 v1.01 (NF-e/NFC-e · Simples Nacional no RTC ·
-- tpRegimeIBSCBS, cAtivSN, gTribSN e totais) · REGRAS DE VALIDAÇÃO (rejeições) · produção 14/12/2026.
-- Norma: NT 2026.005 v1.01 RTC (RFB/CGIBS) · PDF docs/fiscal/nt/NT_2026.005_v1.01_RTC_SimplesNacional.pdf
--   seção 4 "Regras de Validação" (pág. 10), Grupo W03 (Total da NF-e — IBS/CBS/IS para o Simples).
-- Fonte oficial: https://dfe-portal.svrs.rs.gov.br/NFe/Documentos · RD-107.
--
-- CONTEXTO (ordem da caixa aud8claudeps, Eng. Chefe #63101384 / #db20d800 / #4bc78c87):
-- A fatia anterior (catálogo do leiaute do Simples no RTC, #7905 fiscal_nfe_simples_rtc, já na main) criou
-- os campos tpRegimeIBSCBS/cAtivSN/gTribSN e totais. Esta fatia cria o CATÁLOGO NACIONAL DAS REGRAS DE
-- VALIDAÇÃO (rejeições) dos TOTAIS do grupo gTribSN do Simples Nacional, que a camada de emissão/validação
-- do DF-e aplica. "Regra fiscal é PARÂMETRO, não código" (CEO): rejeição vira linha de referência
-- consultável, não número cravado no código. Par de regras do catálogo de leiaute fiscal_nfe_simples_rtc.
--
-- RD-107 (não induzir a erro):
--   * Fonte = PDF v1.01 (versão correta publicada em 02/12, confirmada pelo Eng. Chefe #4bc78c87 — ao
--     contrário da 008, a 005 já está na v1.01 definitiva; sem ressalva de v1.02).
--   * As 4 regras (W59h-10/1275, W59h-20/1276, W59i-10/1277, W59j-10/1284) só são AVALIADAS quando o grupo
--     opcional gTribSN é informado (contribuinte do Simples Nacional / opção pendente). Produção 14/12/2026
--     (v1.01 alterou de 16/11 para 14/12); homologação/teste até 26/10/2026. O Evento 412140 (Tributação
--     do Simples Nacional) fica em Implementação Futura e NÃO entra aqui.
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.fiscal_nfe_simples_rtc_regra')          = NULL (tabela não existe);
--   * to_regproc('public.fn_fiscal_nfe_simples_rtc_regra_listar') = NULL (função não existe);
--   * to_regclass('public.fiscal_nfe_simples_rtc') = 'fiscal_nfe_simples_rtc' (catálogo de leiaute já na
--     main — esta fatia é o par de regras daquele leiaute);
--   * to_regproc('public.is_admin') = 'is_admin' — guarda de escrita padrão das refs fiscais nacionais.
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL (vale para toda empresa que emite NF-e/NFC-e) — sem company_id.
--     Leitura a authenticated (USING true); ESCRITA só is_admin() (policy *_write).
--   * ENABLE RLS; REVOKE ALL de PUBLIC e anon.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL em objeto existente, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional das regras de validação (rejeições) dos totais do Simples no RTC ────────────
CREATE TABLE IF NOT EXISTS public.fiscal_nfe_simples_rtc_regra (
  codigo        text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),   -- ex.: W59h-10, W59i-10
  grupo         text NOT NULL DEFAULT 'W03' CHECK (length(btrim(grupo)) > 0),  -- grupo do leiaute (W03 totais)
  campo_ref     text NOT NULL CHECK (length(btrim(campo_ref)) > 0),   -- id do campo (W59h, W59i, W59j)
  tag           text,                                                 -- tag XML avaliada (total/IBSCBSTot/gTribSN)
  modelo        text NOT NULL DEFAULT '55/65',                        -- modelos do DF-e (55=NF-e, 65=NFC-e)
  regra         text NOT NULL CHECK (length(btrim(regra)) > 0),       -- texto da regra de validação (NT seção 4)
  aplicacao     text NOT NULL DEFAULT 'Obrig' CHECK (aplicacao IN ('Obrig','Facul','N/A')),
  rejeicao_cod  integer NOT NULL CHECK (rejeicao_cod > 0),            -- código de rejeição (Msg): 1275/1276/1277/1284
  descricao_erro text NOT NULL CHECK (length(btrim(descricao_erro)) > 0),
  validada_por  text NOT NULL DEFAULT 'regra_negocio'
                  CHECK (validada_por IN ('schema_xml','regra_negocio')),
  observacao    text,
  a_confirmar   boolean NOT NULL DEFAULT false,        -- true = depende de norma/valor externo não confirmado
  homologacao_em date,                                 -- data de implantação em homologação/teste
  producao_em   date,                                  -- data de produção da regra no DF-e (2026-12-14)
  norma_ref     text NOT NULL DEFAULT 'NT 2026.005 v1.01 RTC / RFB-CGIBS',
  fonte_url     text,
  ativo         boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.fiscal_nfe_simples_rtc_regra IS
  'Catálogo nacional das regras de validação (rejeições) dos TOTAIS do IBS/CBS para o Simples Nacional (grupo gTribSN) da NF-e/NFC-e, NT 2026.005 v1.01 RTC (produção 14/12/2026). Par do catálogo de leiaute fiscal_nfe_simples_rtc. Avaliadas só quando o grupo gTribSN é informado. Referência global, sem company_id; escrita só admin (RD-107).';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.fiscal_nfe_simples_rtc_regra ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_nfe_simples_rtc_regra FROM PUBLIC, anon;

DROP POLICY IF EXISTS fnsrr_read  ON public.fiscal_nfe_simples_rtc_regra;
CREATE POLICY fnsrr_read  ON public.fiscal_nfe_simples_rtc_regra FOR SELECT TO authenticated
  USING (true);                                            -- referência nacional: toda empresa lê

DROP POLICY IF EXISTS fnsrr_write ON public.fiscal_nfe_simples_rtc_regra;
CREATE POLICY fnsrr_write ON public.fiscal_nfe_simples_rtc_regra FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.fiscal_nfe_simples_rtc_regra TO authenticated;  -- escrita barrada pela policy fnsrr_write
GRANT ALL    ON public.fiscal_nfe_simples_rtc_regra TO service_role;

-- ── 3) Leitura: lista as regras, opcional por campo/rejeição ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_fiscal_nfe_simples_rtc_regra_listar(
  p_campo_ref text DEFAULT NULL,
  p_rejeicao_cod integer DEFAULT NULL,
  p_incluir_inativas boolean DEFAULT false
)
RETURNS TABLE(codigo text, grupo text, campo_ref text, tag text, modelo text, regra text,
              aplicacao text, rejeicao_cod integer, descricao_erro text, validada_por text,
              observacao text, a_confirmar boolean, homologacao_em date, producao_em date,
              norma_ref text, fonte_url text, ativo boolean, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT r.codigo, r.grupo, r.campo_ref, r.tag, r.modelo, r.regra, r.aplicacao, r.rejeicao_cod,
         r.descricao_erro, r.validada_por, r.observacao, r.a_confirmar, r.homologacao_em,
         r.producao_em, r.norma_ref, r.fonte_url, r.ativo, r.updated_at
  FROM public.fiscal_nfe_simples_rtc_regra r
  WHERE (p_incluir_inativas OR r.ativo)
    AND (p_campo_ref IS NULL OR r.campo_ref = p_campo_ref)
    AND (p_rejeicao_cod IS NULL OR r.rejeicao_cod = p_rejeicao_cod)
  ORDER BY r.campo_ref, r.codigo;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_nfe_simples_rtc_regra_listar(text, integer, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nfe_simples_rtc_regra_listar(text, integer, boolean) TO authenticated, service_role;

-- ── 4) Seed das regras (idempotente). Transcrito do PDF NT 2026.005 v1.01, seção 4 (Grupo W03) ───────
INSERT INTO public.fiscal_nfe_simples_rtc_regra
  (codigo, campo_ref, tag, modelo, regra, aplicacao, rejeicao_cod, descricao_erro,
   validada_por, observacao, homologacao_em, producao_em, fonte_url)
VALUES
 ('W59h-10','W59h','total/IBSCBSTot/gTribSN','55/65',
  'Se NÃO informado o grupo de totais do IBS e da CBS para o Simples Nacional (total/IBSCBSTot/gTribSN) e pelo menos um item possui o grupo gTribSN (id:UB115a) informado.',
  'Obrig',1275,'Rejeição: Grupo de totais do IBS e da CBS para o Simples Nacional não informado','regra_negocio',
  NULL,DATE '2026-10-26',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('W59h-20','W59h','total/IBSCBSTot/gTribSN','55/65',
  'Se informado o grupo de totais do IBS e da CBS para o Simples Nacional (total/IBSCBSTot/gTribSN) e nenhum item possui o grupo gTribSN (id:UB115a) informado.',
  'Obrig',1276,'Rejeição: Grupo de totais do IBS e da CBS para o Simples Nacional informado indevidamente','regra_negocio',
  NULL,DATE '2026-10-26',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('W59i-10','W59i','total/IBSCBSTot/gTribSN','55/65',
  'Se informado o grupo de totais gTribSN: o total do IBS para os optantes do Simples Nacional (id:W59i) deve ser a soma dos campos vIBSSN (id:UB115d) informados nos itens.',
  'Obrig',1277,'Rejeição: Total do IBS para o Simples Nacional difere da soma dos itens','regra_negocio',
  NULL,DATE '2026-10-26',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('W59j-10','W59j','total/IBSCBSTot/gTribSN','55/65',
  'Se informado o grupo de totais gTribSN: o total da CBS para os optantes do Simples Nacional (id:W59j) deve ser a soma dos campos vCBSSN (id:UB115g) informados nos itens.',
  'Obrig',1284,'Rejeição: Total da CBS para o Simples Nacional difere da soma dos itens','regra_negocio',
  NULL,DATE '2026-10-26',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos')
ON CONFLICT (codigo) DO NOTHING;
