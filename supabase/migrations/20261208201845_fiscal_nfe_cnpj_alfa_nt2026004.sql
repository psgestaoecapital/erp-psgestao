-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2026.004 v1.01 (NF-e/NFC-e · CNPJ Alfanumérico:
-- campos do tipo CNPJ e Chave de Acesso passam de numérico para alfanumérico/char).
-- Norma: NT 2026.004 v1.01 (RFB/ENCAT) · PDF docs/fiscal/nt/NT_2026.004_v1.01_AlteraSchemaNFCeNFeCNPJAlfa.pdf
-- Complementa a NT Conjunta DFe 2025.001 (CNPJ alfanumérico) e a IN RFB nº 2.229/2024.
-- Fonte oficial: https://dfe-portal.svrs.rs.gov.br/NFe/Documentos · RD-107.
-- Cronograma da NT (v1.01, Controle de Versões/Cronograma, pág. 3): homologação até 15/06/2026;
-- PRODUÇÃO 01/07/2026 (já vigente). O CEO conferiu no portal SVRS que a versão publicada é a v1.01
-- (08/06/2026, "Schema CNPJ Alfa"); a v1.02 só é citada no aviso SVRS de 04/12 (homologação), SEM PDF
-- publicado em 06/12 (ordem da caixa aud8claudeps, Eng. Chefe #846f4353). Por isso: fonte = v1.01 do
-- repositório e observação "v1.02 citada no aviso SVRS 04/12, PDF não publicado em 06/12".
--
-- CONTEXTO (ordem da caixa aud8claudeps, Eng. Chefe #4b497c3d / #4bc78c87 / #846f4353):
-- A NT 2026.004 NÃO cria campos novos: ela ALTERA o TIPO dos campos CNPJ e Chave de Acesso (chNFe/
-- refNFe/refCTe/chaveAcesso) de numérico (N) para caractere (C) no leiaute da NF-e/NFC-e (modelos 55/65)
-- e nos web services, para aceitar CNPJ alfanumérico (IN RFB 2.229/2024). Esta fatia cria o CATÁLOGO
-- NACIONAL dos campos afetados (id, grupo, tag, tipo agora=C, tamanho, observação) que a camada de
-- emissão/validação consulta como fonte única. "Regra fiscal é PARÂMETRO, não código" (CEO): a mudança
-- de tipo vira linha de referência consultável, não validação cravada no código.
--
-- RD-107 (nunca induzir a erro):
--   * A FONTE é o PDF v1.01 do repositório (seção 2 "Leiaute da NF-e (Modelo 55 e 65)").
--   * Os campos CNPJ mantêm tamanho 14 e as chaves de acesso tamanho 44; o que muda é o TIPO (N -> C),
--     permitindo as 4 posições do estabelecimento em base 36 (CNPJ alfanumérico). Nenhuma alíquota ou
--     valor é definido aqui — é catálogo de leiaute.
--   * Os campos CNPJ do NfeConsultaCadastro (web service, tam. 3-14) seguem a regra do web service e NÃO
--     entram neste catálogo do leiaute da NF-e; ficam anotados para a fatia de web services.
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.fiscal_nfe_cnpj_alfa')          = NULL (tabela não existe);
--   * to_regproc('public.fn_fiscal_nfe_cnpj_alfa_listar') = NULL (função não existe);
--   * 0 tabelas public.fiscal_nfe%cnpj% (catálogo novo, nenhuma cobertura anterior);
--   * to_regproc('public.is_admin') = 'is_admin' — guarda de escrita padrão das refs fiscais nacionais.
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL do leiaute (vale para toda empresa que emite NF-e/NFC-e) — sem company_id.
--     Leitura a authenticated (USING true); ESCRITA só is_admin() (policy *_write).
--   * ENABLE RLS; REVOKE ALL de PUBLIC e anon.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL em objeto existente, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional dos campos CNPJ/Chave afetados pelo CNPJ alfanumérico (leiaute NF-e/NFC-e) ──
CREATE TABLE IF NOT EXISTS public.fiscal_nfe_cnpj_alfa (
  codigo        text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),      -- ex.: C02, E02, BA02
  grupo         text NOT NULL CHECK (length(btrim(grupo)) > 0),          -- grupo do leiaute (BA, C, E, F, ...)
  id_leiaute    text NOT NULL CHECK (length(btrim(id_leiaute)) > 0),     -- ID da NT (ex.: C02, BA02a)
  tag           text NOT NULL CHECK (length(btrim(tag)) > 0),            -- tag XML (CNPJ, refNFe, chNFe, ...)
  pai           text,                                                    -- grupo pai (ex.: C01, BA01)
  natureza      text NOT NULL CHECK (natureza IN ('CNPJ','CHAVE')),      -- CNPJ do contribuinte / chave de acesso
  tipo_dado     text NOT NULL DEFAULT 'C' CHECK (tipo_dado = 'C'),       -- agora caractere (era numérico)
  tamanho       text NOT NULL CHECK (length(btrim(tamanho)) > 0),        -- 14 (CNPJ) / 44 (chave)
  ocorrencia    text NOT NULL,
  descricao     text NOT NULL CHECK (length(btrim(descricao)) > 0),
  observacao    text,
  norma_ref     text NOT NULL DEFAULT 'NT 2026.004 v1.01 / RFB-ENCAT (CNPJ Alfanumérico)',
  fonte_url     text,
  producao_em   date,                                                    -- 2026-07-01 (já vigente)
  a_confirmar   boolean NOT NULL DEFAULT false,
  ativo         boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.fiscal_nfe_cnpj_alfa IS
  'Catálogo nacional dos campos CNPJ e Chave de Acesso da NF-e/NFC-e (modelos 55/65) que passaram de numérico para alfanumérico/char pelo CNPJ alfanumérico, NT 2026.004 v1.01 (produção 01/07/2026). Referência global, sem company_id; escrita só admin. v1.02 citada no aviso SVRS 04/12, PDF não publicado em 06/12 (RD-107).';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.fiscal_nfe_cnpj_alfa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_nfe_cnpj_alfa FROM PUBLIC, anon;

DROP POLICY IF EXISTS fnca_read  ON public.fiscal_nfe_cnpj_alfa;
CREATE POLICY fnca_read  ON public.fiscal_nfe_cnpj_alfa FOR SELECT TO authenticated
  USING (true);                                            -- referência nacional: toda empresa lê

DROP POLICY IF EXISTS fnca_write ON public.fiscal_nfe_cnpj_alfa;
CREATE POLICY fnca_write ON public.fiscal_nfe_cnpj_alfa FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.fiscal_nfe_cnpj_alfa TO authenticated;  -- escrita barrada pela policy fnca_write
GRANT ALL    ON public.fiscal_nfe_cnpj_alfa TO service_role;

-- ── 3) Leitura: lista os campos, opcional por grupo/natureza ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_fiscal_nfe_cnpj_alfa_listar(
  p_grupo text DEFAULT NULL,
  p_natureza text DEFAULT NULL,
  p_incluir_inativas boolean DEFAULT false
)
RETURNS TABLE(codigo text, grupo text, id_leiaute text, tag text, pai text, natureza text,
              tipo_dado text, tamanho text, ocorrencia text, descricao text, observacao text,
              norma_ref text, fonte_url text, producao_em date, a_confirmar boolean, ativo boolean,
              updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT v.codigo, v.grupo, v.id_leiaute, v.tag, v.pai, v.natureza, v.tipo_dado, v.tamanho,
         v.ocorrencia, v.descricao, v.observacao, v.norma_ref, v.fonte_url, v.producao_em,
         v.a_confirmar, v.ativo, v.updated_at
  FROM public.fiscal_nfe_cnpj_alfa v
  WHERE (p_incluir_inativas OR v.ativo)
    AND (p_grupo IS NULL OR v.grupo = p_grupo)
    AND (p_natureza IS NULL OR v.natureza = p_natureza)
  ORDER BY v.grupo, v.id_leiaute;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_nfe_cnpj_alfa_listar(text, text, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nfe_cnpj_alfa_listar(text, text, boolean) TO authenticated, service_role;

-- ── 4) Seed (idempotente). Transcrito do PDF NT 2026.004 v1.01, seção 2 (Leiaute NF-e modelos 55/65) ─
INSERT INTO public.fiscal_nfe_cnpj_alfa
  (codigo, grupo, id_leiaute, tag, pai, natureza, tamanho, ocorrencia, descricao, observacao,
   fonte_url, producao_em)
VALUES
 ('BA02','BA','BA02','refNFe','BA01','CHAVE','44','1-1',
  'Chave de acesso da NF-e referenciada (modelo 55) ou NFC-e (modelo 65).',
  'Tipo alterado de numérico para char (CNPJ alfanumérico na composição da chave).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('BA02a','BA','BA02a','refNFeSig','BA01','CHAVE','44','1-1',
  'Chave da NF-e referenciada com código numérico zerado (NT 2022.003) para manter o sigilo.',
  'Tipo alterado de numérico para char.',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('BA06','BA','BA06','CNPJ','BA03','CNPJ','14','1-1',
  'CNPJ do emitente da NF modelo 1/1A ou NF modelo 2 referenciada (refNF).',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('BA13','BA','BA13','CNPJ','BA10','CNPJ','14','1-1',
  'CNPJ do emitente da NF de produtor rural referenciada (refNFP).',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('BA19','BA','BA19','refCTe','BA01','CHAVE','44','1-1',
  'Chave de acesso do CT-e referenciado, vinculado à NF-e atual.',
  'Tipo alterado de numérico para char.',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('C02','C','C02','CNPJ','C01','CNPJ','14','1-1',
  'CNPJ do emitente da NF-e. Informar com os zeros não significativos.',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('E02','E','E02','CNPJ','E01','CNPJ','14','1-1',
  'CNPJ do destinatário. Em operação com o exterior, usar idEstrangeiro.',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('F02','F','F02','CNPJ','F01','CNPJ','0 ou 14','1-1',
  'CNPJ (ou CPF) do local de retirada, se diferente do remetente.',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('G02','G','G02','CNPJ','G01','CNPJ','0 ou 14','1-1',
  'CNPJ (ou CPF) do local de entrega, se diferente do destinatário.',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('GA02','GA','GA02','CNPJ','GA01','CNPJ','14','1-1',
  'CNPJ (ou CPF) autorizado a acessar o XML da NF-e (autXML).',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('I05e','I','I05e','CNPJFab','I05b','CNPJ','14','0-1',
  'CNPJ do fabricante da mercadoria, obrigatório para produto em escala NÃO relevante.',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('I23d','I01','I23d','CNPJ','I18','CNPJ','14','0-1',
  'CNPJ do adquirente ou encomendante na Declaração de Importação (importação por conta e ordem/encomenda).',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('I54','I03','I54','chNFe','I52','CHAVE','44','1-1',
  'Chave de acesso da NF-e recebida com fim específico de exportação (exportação indireta, CFOP 3.503).',
  'Tipo alterado de numérico para char.',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('O03','O','O03','CNPJProd','O01','CNPJ','14','0-1',
  'CNPJ do produtor da mercadoria, quando diferente do emitente (exportação direta ou indireta).',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('X04','X','X04','CNPJ','X03','CNPJ','14','0-1',
  'CNPJ do transportador (grupo transporta). Preencher os zeros não significativos.',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('YA03c','YA','YA03c','CNPJPag','YA03b','CNPJ','14','1-1',
  'CNPJ transacional do pagamento: estabelecimento onde o pagamento foi processado/recebido, quando distinto do emitente.',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('YB02','YB','YB02','CNPJ','YB01','CNPJ','14','1-1',
  'CNPJ do intermediador da transação (agenciador, plataforma de delivery, marketplace e similar).',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('VC02','VC','VC02','chaveAcesso','VC01','CHAVE','44','1-1',
  'Chave de acesso do DF-e referenciado (referenciamento de item de outro DF-e).',
  'Tipo alterado de numérico para char.',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01'),
 ('ZD02','ZD','ZD02','CNPJ','ZD01','CNPJ','14','1-1',
  'CNPJ da pessoa jurídica responsável pelo sistema de emissão do DF-e (infRespTec).',
  'Tipo alterado de numérico para char (CNPJ alfanumérico).',
  'https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',DATE '2026-07-01')
ON CONFLICT (codigo) DO NOTHING;
