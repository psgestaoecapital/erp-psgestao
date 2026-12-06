-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2026.008 v1.01 (NF-e/NFC-e · Valor Líquido do
-- produto/serviço · vProdLiq/vUnComLiq/vProdLiqTot + grupo NB ICMS Previsto no Pagamento Antecipado) ·
-- REGRAS DE VALIDAÇÃO (rejeições) · Norma: NT 2026.008 v1.01 RTC (RFB/CGIBS).
-- PDF: docs/fiscal/nt/NT_2026.008_v1.01_RTC_ValorLiquido.pdf, seção 3 "Regras de Validação" (pág. 6-8).
-- Fonte oficial: https://dfe-portal.svrs.rs.gov.br/NFe/Documentos · RD-107.
--
-- CONTEXTO (ordem da caixa aud8claudeps, Eng. Chefe #63101384 item 1 / #db20d800 / #4bc78c87 / #846f4353):
-- A fatia anterior (20261208130145_fiscal_nfe_valor_liquido_nt2026008.sql, já na main) criou o CATÁLOGO
-- DO LEIAUTE dos grupos I/W/NB (vUnComLiq, vProdLiq, vProdLiqTot e ICMSPrevistoPagtoAntecip). Esta fatia
-- cria o CATÁLOGO NACIONAL DAS REGRAS DE VALIDAÇÃO (rejeições) que a camada de emissão/validação do
-- DF-e deve aplicar. "Regra fiscal é PARÂMETRO, não código" (CEO): a rejeição (código, mensagem, regra,
-- campo/tag) vira linha de referência consultável, não número cravado no código. É o par de regras do
-- catálogo de leiaute fiscal_nfe_valor_liquido.
--
-- RD-107 (não induzir a erro) — fidelidade à fonte e datas escalonadas:
--   * A FONTE é o PDF v1.01 do repositório. O aviso SVRS de 04/12 cita "v1.02" apenas em HOMOLOGAÇÃO; o
--     PDF v1.02 NÃO estava publicado em Documentos em 06/12 (ordem do Eng. Chefe #4bc78c87/#846f4353).
--     Por isso norma_ref = v1.01, conferir_v102 = true em TODAS as linhas e o item NÃO é dado por fechado
--     até a conferência contra a v1.02 (o radar diário vigia a publicação da v1.02).
--   * Datas escalonadas (tabela de versões do PDF, pág. 3): as regras do grupo I11c-20, NB01-10, NB01-20,
--     W01a-10, W01a-20 e B25-80 têm produção 16/11/2026 (homologação até 26/10/2026); a NB01-30 só entra
--     em homologação 01/02/2027 e produção 01/03/2027; I11c-10, VB01-10 e VB01-20 estão marcadas
--     "Implementação Futura" na v1.01 — entram com implementacao_futura = true, producao_em = NULL e NÃO
--     são aplicadas (o ERP não bloqueia pelo que a norma ainda não exige).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.fiscal_nfe_valor_liquido_regra')          = NULL (tabela não existe);
--   * to_regproc('public.fn_fiscal_nfe_valor_liquido_regra_listar') = NULL (função não existe);
--   * to_regclass('public.fiscal_nfe_valor_liquido') = 'fiscal_nfe_valor_liquido' (catálogo de leiaute
--     já na main — esta fatia é o par de regras daquele leiaute);
--   * to_regproc('public.is_admin') = 'is_admin' — mesma guarda de escrita das demais refs fiscais.
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL (vale para toda empresa que emite NF-e/NFC-e) — sem company_id; o
--     recorte por empresa não se aplica. Leitura liberada a authenticated (USING true), ESCRITA só
--     is_admin() (policy *_write).
--   * ENABLE RLS; REVOKE ALL de PUBLIC e anon.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL em objeto existente, nenhuma alteração
--     de dado de cliente, nenhuma regra fiscal cravada em código.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional das regras de validação (rejeições) do valor líquido / ICMS previsto ────────
CREATE TABLE IF NOT EXISTS public.fiscal_nfe_valor_liquido_regra (
  codigo        text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),   -- ex.: I11c-20, NB01-30, W01a-10
  grupo         text NOT NULL CHECK (grupo IN ('B','I','NB','VB','W')), -- grupo do leiaute da NF-e
  campo_ref     text NOT NULL CHECK (length(btrim(campo_ref)) > 0),   -- id do campo no leiaute (B25, I11c, NB01, VB01, W01a)
  tag           text,                                                 -- tag XML avaliada (ex.: vProdLiq, vProdLiqTot)
  modelo        text NOT NULL DEFAULT '55/65',                        -- modelos do DF-e (55=NF-e, 65=NFC-e)
  regra         text NOT NULL CHECK (length(btrim(regra)) > 0),       -- texto da regra de validação (NT seção 3)
  aplicacao     text NOT NULL DEFAULT 'Obrig' CHECK (aplicacao IN ('Obrig','Facul','N/A')),
  rejeicao_cod  integer NOT NULL CHECK (rejeicao_cod > 0),            -- código de rejeição (Msg): 1001/1105/1278..1283/1280/1281
  descricao_erro text NOT NULL CHECK (length(btrim(descricao_erro)) > 0),
  validada_por  text NOT NULL DEFAULT 'regra_negocio'
                  CHECK (validada_por IN ('schema_xml','regra_negocio')),
  observacao    text,                                                 -- observações/exceções da NT (tolerância, datas)
  implementacao_futura boolean NOT NULL DEFAULT false, -- true = marcada "Implementação Futura" na v1.01 (não aplicada)
  a_confirmar   boolean NOT NULL DEFAULT false,        -- true = depende de norma/valor externo ainda não confirmado
  conferir_v102 boolean NOT NULL DEFAULT true,         -- base v1.01; conferir contra v1.02 quando publicada (Eng. Chefe)
  homologacao_em date,                                 -- data de implantação em homologação
  producao_em   date,                                  -- data de produção da regra no DF-e (NULL se impl. futura)
  norma_ref     text NOT NULL DEFAULT 'NT 2026.008 v1.01 RTC / RFB-CGIBS',
  fonte_url     text,
  ativo         boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.fiscal_nfe_valor_liquido_regra IS
  'Catálogo nacional das regras de validação (rejeições) do valor líquido (grupos I/W) e do ICMS previsto no pagamento antecipado (grupo NB) da NF-e/NFC-e, NT 2026.008 v1.01 RTC. Par do catálogo de leiaute fiscal_nfe_valor_liquido. Datas escalonadas (produção 16/11/2026; NB01-30 em 01/03/2027; I11c-10/VB01-10/VB01-20 em Implementação Futura). Base v1.01 (conferir contra v1.02). Referência global, sem company_id; escrita só admin (RD-107).';
COMMENT ON COLUMN public.fiscal_nfe_valor_liquido_regra.implementacao_futura IS
  'true = regra marcada "Implementação Futura" na v1.01 (I11c-10, VB01-10, VB01-20): catalogada para referência, porém NÃO aplicada pelo ERP até entrar em produção (RD-107, não induzir a erro).';
COMMENT ON COLUMN public.fiscal_nfe_valor_liquido_regra.conferir_v102 IS
  'true = conteúdo transcrito da v1.01; o aviso SVRS de 04/12 cita v1.02 em homologação (PDF não publicado em Documentos em 06/12). Item só é fechado após conferência contra a v1.02 (ordem do Eng. Chefe #4bc78c87).';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.fiscal_nfe_valor_liquido_regra ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_nfe_valor_liquido_regra FROM PUBLIC, anon;

DROP POLICY IF EXISTS fnvlr_read  ON public.fiscal_nfe_valor_liquido_regra;
CREATE POLICY fnvlr_read  ON public.fiscal_nfe_valor_liquido_regra FOR SELECT TO authenticated
  USING (true);                                            -- referência nacional: toda empresa lê

DROP POLICY IF EXISTS fnvlr_write ON public.fiscal_nfe_valor_liquido_regra;
CREATE POLICY fnvlr_write ON public.fiscal_nfe_valor_liquido_regra FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.fiscal_nfe_valor_liquido_regra TO authenticated;  -- escrita barrada pela policy fnvlr_write
GRANT ALL    ON public.fiscal_nfe_valor_liquido_regra TO service_role;

-- ── 3) Leitura: lista as regras (implementacao_futura/a_confirmar sinalizados), opcional por grupo/rejeição ──
CREATE OR REPLACE FUNCTION public.fn_fiscal_nfe_valor_liquido_regra_listar(
  p_grupo text DEFAULT NULL,
  p_rejeicao_cod integer DEFAULT NULL,
  p_incluir_inativas boolean DEFAULT false
)
RETURNS TABLE(codigo text, grupo text, campo_ref text, tag text, modelo text, regra text,
              aplicacao text, rejeicao_cod integer, descricao_erro text, validada_por text,
              observacao text, implementacao_futura boolean, a_confirmar boolean, conferir_v102 boolean,
              homologacao_em date, producao_em date, norma_ref text, fonte_url text,
              ativo boolean, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT r.codigo, r.grupo, r.campo_ref, r.tag, r.modelo, r.regra, r.aplicacao, r.rejeicao_cod,
         r.descricao_erro, r.validada_por, r.observacao, r.implementacao_futura, r.a_confirmar,
         r.conferir_v102, r.homologacao_em, r.producao_em, r.norma_ref, r.fonte_url, r.ativo, r.updated_at
  FROM public.fiscal_nfe_valor_liquido_regra r
  WHERE (p_incluir_inativas OR r.ativo)
    AND (p_grupo IS NULL OR r.grupo = p_grupo)
    AND (p_rejeicao_cod IS NULL OR r.rejeicao_cod = p_rejeicao_cod)
  ORDER BY r.grupo, r.campo_ref, r.codigo;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_nfe_valor_liquido_regra_listar(text, integer, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nfe_valor_liquido_regra_listar(text, integer, boolean) TO authenticated, service_role;

-- ── 4) Seed das regras (idempotente). Transcrito do PDF NT 2026.008 v1.01, seção 3 (Regras de Validação) ──
INSERT INTO public.fiscal_nfe_valor_liquido_regra
  (codigo, grupo, campo_ref, tag, modelo, regra, aplicacao, rejeicao_cod, descricao_erro,
   validada_por, observacao, implementacao_futura, a_confirmar, homologacao_em, producao_em, fonte_url)
VALUES
 -- Grupo B · Identificação da NF-e
 ('B25-80','B','B25','finNFe','55',
  'Se finalidade da NF-e igual a crédito ou débito (finNFe=5 ou 6) ou tpOperGov=2-Recebimento do pagamento: não pode ser informado ICMS, ISSQN, IPI, II, PIS, PISST, COFINS, COFINSST, ICMSUFDest ou impostoDevol (operação somente para IBS/CBS).',
  'Obrig',1001,'Rejeição: NF-e com finalidade de débito ou crédito somente para IBS/CBS','regra_negocio',
  'Exceções: tpNFCredito 03/04/06 e tpNFDebito 07; tpNFDebito=06-Pagamento Antecipado permite PIS/PISST/COFINS/COFINSST em 2026, IPI, e o grupo ICMSPrevistoPagtoAntecip (NB01). Regra alterada na v1.00.',
  false,false,DATE '2026-10-26',DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 -- Grupo I · Produtos e Serviços da NF-e
 ('I11c-10','I','I11c','vProdLiq','55/65',
  'Se vProdLiq (id:I11c) não informado: rejeita por valor líquido do produto não informado.',
  'Obrig',1278,'Rejeição: Valor Líquido do Produto não informado [nItem: 999]','regra_negocio',
  'Observação da NT: Implementação futura (ainda não exigida).',
  true,false,NULL,NULL,'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('I11c-20','I','I11c','vProdLiq','55/65',
  'Se informado vProdLiq (id:I11c) e NF-e Normal (finNFe=1): vProdLiq difere de vUnComLiq (id:I11b) * qCom (id:I10).',
  'Obrig',1279,'Rejeição: Valor Líquido do Produto difere do calculado [nItem: 999]','regra_negocio',
  'Aceitar tolerância de 0,01 a mais ou a menos.',
  false,false,DATE '2026-10-26',DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 -- Grupo NB · ICMS Previsto no Pagamento Antecipado
 ('NB01-10','NB','NB01','ICMSPrevistoPagtoAntecip','65',
  'Se grupo ICMSPrevistoPagtoAntecip (id:NB01) informado e Modelo igual a 65: grupo informado indevidamente (NFC-e não admite o grupo).',
  'Obrig',1280,'Rejeição: Grupo do ICMS Previsto no Pagamento Antecipado informado indevidamente [nItem: 999]','regra_negocio',
  NULL,
  false,false,DATE '2026-10-26',DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('NB01-20','NB','NB01','ICMSPrevistoPagtoAntecip','55',
  'Se tpNFDebito diferente de 06-Pagamento Antecipado (tpNFDebito <> 06) e tpOperGov diferente de 4-Recebimento do pagamento com fornecimento posterior (tpOperGov <> 4): grupo ICMSPrevistoPagtoAntecip (id:NB01) informado indevidamente.',
  'Obrig',1280,'Rejeição: Grupo do ICMS Previsto no Pagamento Antecipado informado indevidamente [nItem: 999]','regra_negocio',
  NULL,
  false,false,DATE '2026-10-26',DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('NB01-30','NB','NB01','ICMSPrevistoPagtoAntecip','55',
  'Se tpNFDebito igual a 06-Pagamento Antecipado (tpNFDebito = 06) ou tpOperGov igual a 4-Recebimento do pagamento com fornecimento posterior (tpOperGov = 4): grupo ICMSPrevistoPagtoAntecip (id:NB01) não informado.',
  'Obrig',1281,'Rejeição: Grupo do ICMS Previsto no Pagamento Antecipado não informado [nItem: 999]','regra_negocio',
  'Implantação em homologação 01/02/2027 e em produção 01/03/2027.',
  false,false,DATE '2027-02-01',DATE '2027-03-01','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 -- Grupo VB · Total do item da NF-e
 ('VB01-10','VB','VB01','vItem','55/65',
  'Se vItem informado e NÃO é Faturamento Direto de veículos novos (tpOp nulo ou tpOp <> 2, id:J02): vItem deve ser igual ao somatório vProd (−vDesc; −vICMSDeson se indDeduzDeson=1; +vICMSST +vICMSMonoReten +vFCPST +vFrete +vSeg +vOutro +vII +vIPI +vIPIDevol +vServ; +vPIS/+vCofins conforme indSoma; +vIBS +vCBS +vIS +vTotIBSMonoItem +vTotCBSMonoItem).',
  'Obrig',1105,'Rejeição: Valor total do Item (vItem) difere do somatório dos valores que o compõem [nItem: 999]','regra_negocio',
  'Observação da NT: Implementação Futura. Exceção 1: em 2025 e 2026 não somar vIBS, vCBS, vIS, vTotIBSMonoItem, vTotCBSMonoItem. Exceção 2: não se aplica a operações de importação (CFOP inicia com 3). Regra alterada na v1.01.',
  true,false,NULL,NULL,'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('VB01-20','VB','VB01','vItem','55',
  'Se vItem informado e é Faturamento Direto de veículos novos (tpOp = 2, id:J02): vItem deve ser igual ao somatório vProd (−vDesc; −vICMSDeson se indDeduzDeson=1; +vFrete +vSeg +vOutro +vII +vIPI +vServ; +vPIS/+vCofins conforme indSoma; +vIBS +vCBS +vIS).',
  'Obrig',1105,'Rejeição: Valor total do Item (vItem) difere do somatório dos valores que o compõem [nItem: 999]','regra_negocio',
  'Observação da NT: Implementação Futura. Exceção 1: em 2025 e 2026 não somar vIBS, vCBS, vIS. Exceção 2: não se aplica a operações de importação (CFOP inicia com 3). Regra alterada na v1.01.',
  true,false,NULL,NULL,'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 -- Grupo W · Total da NF-e
 ('W01a-10','W','W01a','vProdLiqTot','55/65',
  'Se informado vProdLiq (id:I11c) em um dos itens: vProdLiqTot (id:W01a) não informado.',
  'Obrig',1282,'Rejeição: Total Líquido não informado','regra_negocio',
  NULL,
  false,false,DATE '2026-10-26',DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos'),
 ('W01a-20','W','W01a','vProdLiqTot','55/65',
  'Se informado vProdLiqTot (id:W01a): vProdLiqTot difere do somatório do vProdLiq (id:I11c) dos itens.',
  'Obrig',1283,'Rejeição: Total Líquido difere do somatório dos itens','regra_negocio',
  NULL,
  false,false,DATE '2026-10-26',DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos')
ON CONFLICT (codigo) DO NOTHING;
