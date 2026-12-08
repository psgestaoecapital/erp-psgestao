-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.8 — Criação do grupo "gPgtoVinc" (vinculação da NFS-e à transação de pagamento).
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.8, pág. 13). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; prazo de adequação do ERP 01/01/2027.
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- A NT 009 v1.02 cria o grupo gPgtoVinc com os dados da vinculação da NFS-e às transações de pagamento
-- (até 99 pagamentos por NFS-e): pgto (nPag, idTransacao), tpMeioPgto (15/17/18/20/23/24), CNPJReceb, CNPJBasePSP.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): acrescenta ao CATÁLOGO NACIONAL do leiaute da NFS-e os
-- códigos/tags/domínios do grupo gPgtoVinc, para a camada de emissão/UI consultar como fonte única.
--
-- RD-107 (nunca induzir a erro): a FONTE é o PDF v1.02 do repositório. Domínios semeados só quando fechados
-- no PDF; o fechamento do item (emissão real) ocorre após conferência contra o XSD oficial v1.04.00.
--
-- INDEPENDÊNCIA (regra da fila): esta migration é AUTOCONTIDA — recria o catálogo e a função por
-- CREATE TABLE IF NOT EXISTS / CREATE OR REPLACE, idênticos aos da seção 2.2 (PR #7907), e semeia por
-- ON CONFLICT DO NOTHING. Funciona em qualquer ordem de merge em relação à #7907.
--
-- PROVA (RD-38, lido no banco ANTES desta migration): nenhuma linha com tag 'gPgtoVinc'/'tpMeioPgto' no
-- catálogo (tabela não existe em produção — to_regclass = NULL); is_admin() existe.
--
-- SEGURANÇA: referência nacional sem company_id; ENABLE RLS; REVOKE ALL de PUBLIC e anon; leitura
-- authenticated / escrita is_admin(); função SECURITY DEFINER com search_path fixo; EXECUTE só
-- authenticated/service_role; aditiva e idempotente; nenhuma DDL em objeto existente; nenhum dado de
-- cliente; RD-100 (sem nome de terceiro).

-- ── 1) Catálogo nacional do leiaute RTC da NFS-e (idempotente — igual à seção 2.2) ───────────────────
CREATE TABLE IF NOT EXISTS public.fiscal_nfse_rtc_leiaute (
  codigo         text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),
  secao          text NOT NULL CHECK (length(btrim(secao)) > 0),
  tag            text NOT NULL CHECK (length(btrim(tag)) > 0),
  caminho        text NOT NULL CHECK (length(btrim(caminho)) > 0),
  pai            text,
  tipo_ele       text NOT NULL CHECK (tipo_ele IN ('G','E','CG','CE')),
  tipo_dado      text CHECK (tipo_dado IN ('N','C','D')),
  ocorrencia     text NOT NULL,
  tamanho        text,
  descricao      text NOT NULL CHECK (length(btrim(descricao)) > 0),
  dominio        jsonb,
  regra          text,
  observacao     text,
  producao_em    date,
  prazo_erp      date,
  norma_ref      text NOT NULL DEFAULT 'NFS-e Nacional NT 009 v1.02 / SE-CGNFS-e / 23-10-2026',
  fonte_url      text,
  a_confirmar    boolean NOT NULL DEFAULT false,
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

-- ── 4) Seed da seção 2.8 — grupo gPgtoVinc (domínios fechados no PDF v1.02, pág. 13) ─────────────────
INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('gPgtoVinc','2.8 gPgtoVinc','gPgtoVinc','NFSe/infNFSe/DPS/infDPS/IBSCBS/','IBSCBS','G',NULL,'0-1',NULL,
  'Grupo de informações da vinculação da NFS-e com a transação de pagamento.',
  NULL,'Quando a informação de pagamento puder ser disponibilizada até a emissão do documento fiscal.',
  'Seção 2.8. Evento com mesma estrutura será implementado para os casos informados após a emissão.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('pgto','2.8 gPgtoVinc','pgto','NFSe/infNFSe/DPS/infDPS/IBSCBS/gPgtoVinc/','gPgtoVinc','G',NULL,'1-99',NULL,
  'Dados dos pagamentos vinculados à NFS-e (até 99 por NFS-e).',
  NULL,NULL,'Seção 2.8.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('nPag','2.8 gPgtoVinc','nPag','NFSe/infNFSe/DPS/infDPS/IBSCBS/gPgtoVinc/pgto/','pgto','E','N','1-1','3',
  'Numerador único de cada pagamento.',
  NULL,NULL,'Seção 2.8.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('idTransacao','2.8 gPgtoVinc','idTransacao','NFSe/infNFSe/DPS/infDPS/IBSCBS/gPgtoVinc/pgto/','pgto','E','C','1-1','2-35',
  'Identificador específico da transação financeira, de acordo com o pagamento.',
  NULL,NULL,'Seção 2.8.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('tpMeioPgto','2.8 gPgtoVinc','tpMeioPgto','NFSe/infNFSe/DPS/infDPS/IBSCBS/gPgtoVinc/pgto/','pgto','E','N','1-1','2',
  'Código do meio de pagamento utilizado.',
  jsonb_build_object(
    '15','Boleto',
    '17','Pix QRCode dinâmico',
    '18','TED',
    '20','PIX chave ou QRCode estático',
    '23','Pix automático',
    '24','TEF / booktransfer'),
  NULL,'Seção 2.8.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('CNPJReceb','2.8 gPgtoVinc','CNPJReceb','NFSe/infNFSe/DPS/infDPS/IBSCBS/gPgtoVinc/pgto/','pgto','E','C','1-1','14',
  'CNPJ completo do recebedor do pagamento (fornecedor, plataforma ou outra entidade que receba o pagamento do adquirente).',
  NULL,NULL,'Seção 2.8.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('CNPJBasePSP','2.8 gPgtoVinc','CNPJBasePSP','NFSe/infNFSe/DPS/infDPS/IBSCBS/gPgtoVinc/pgto/','pgto','E','C','1-1','8',
  'CNPJ base da instituição financeira ou de pagamento utilizada pelo recebedor do pagamento.',
  NULL,NULL,'Seção 2.8.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
