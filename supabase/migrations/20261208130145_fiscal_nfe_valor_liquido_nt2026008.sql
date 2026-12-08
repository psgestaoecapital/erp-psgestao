-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2026.008 v1.01 (NF-e/NFC-e · Valor Líquido do
-- produto/serviço · vProdLiq/vUnComLiq/vProdLiqTot + grupo NB ICMS Previsto no Pagamento Antecipado).
-- Norma: NT 2026.008 v1.01 RTC (RFB/CGIBS) · PDF em docs/fiscal/nt/NT_2026.008_v1.01_RTC_ValorLiquido.pdf
-- Fonte oficial: https://dfe-portal.svrs.rs.gov.br/NFe/Documentos · RD-107.
--
-- CONTEXTO (ordem da caixa aud8claudeps, Eng. Chefe #63101384 / #4bc78c87 / #846f4353):
-- A NT 2026.008 cria os campos de VALOR LÍQUIDO (sem tributos) na NF-e/NFC-e (modelos 55/65):
--   • Grupo I: I11b vUnComLiq (valor líquido unitário) e I11c vProdLiq (valor líquido do produto),
--     dentro da sequência XML I11a (futuramente obrigatória);
--   • Grupo W: W01a vProdLiqTot (valor total líquido);
--   • Grupo NB: ICMSPrevistoPagtoAntecip (ICMS previsto no pagamento antecipado; cenários específicos).
-- Produção (v1.01): 16/11/2026 para I11c/NB01-10/20/W01a; a regra NB01-30 entra em 01/03/2027 e as
-- regras VB01-10/20 ficam em "Implementação Futura". Não são campos preparatórios — já em produção.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): esta fatia cria o CATÁLOGO NACIONAL do leiaute de valor
-- líquido (ID, tag, pai, tipo, ocorrência, tamanho, descrição, regra de rejeição) como fonte única para a
-- camada de emissão/UI consultar.
--
-- RD-107 (nunca induzir a erro): a FONTE usada é o PDF v1.01 do repositório. O aviso SVRS de 04/12 cita
-- "v1.02" apenas em HOMOLOGAÇÃO (PDF v1.02 NÃO publicado em Documentos em 06/12). Por isso norma_ref = v1.01
-- e cada registro traz observacao "base v1.01; conferir contra v1.02 quando publicada". O item só é
-- FECHADO após conferência contra a v1.02 (ordem do Eng. Chefe #4bc78c87) — esta PR entrega a base v1.01.
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.fiscal_nfe_valor_liquido') = NULL (tabela não existe);
--   * to_regproc('public.fn_fiscal_nfe_valor_liquido_listar') = NULL (função não existe);
--   * grep no código: nenhum uso de vProdLiq/vUnComLiq/vProdLiqTot/ICMSPrevistoPagtoAntecip (catálogo novo);
--   * is_admin() existe (users.role IN ('adm','acesso_total')) — guarda de escrita padrão das refs fiscais.
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL do leiaute (vale para toda empresa que emite NF-e/NFC-e) — sem company_id.
--     Leitura a authenticated (USING true); ESCRITA só is_admin() (policy *_write).
--   * ENABLE RLS; REVOKE ALL de PUBLIC e anon.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL em objeto existente, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional do leiaute de valor líquido (grupos I, W e NB) ──────────────────────────────
CREATE TABLE IF NOT EXISTS public.fiscal_nfe_valor_liquido (
  codigo        text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),      -- ex.: I11c, W01a, NB01
  grupo         text NOT NULL CHECK (grupo IN ('I','W','NB')),           -- grupo do leiaute da NF-e
  id_leiaute    text NOT NULL CHECK (length(btrim(id_leiaute)) > 0),     -- ID do leiaute (I11a..I11c, W01a, NB01)
  tag           text NOT NULL CHECK (length(btrim(tag)) > 0),            -- tag XML
  pai           text,                                                    -- tag pai no leiaute
  tipo_ele      text NOT NULL CHECK (tipo_ele IN ('G','CG','E')),        -- Grupo / Choice Group / Elemento
  tipo_dado     text CHECK (tipo_dado IN ('N','C')),                     -- N=numérico, C=caractere (NULL p/ grupo)
  ocorrencia    text NOT NULL,                                           -- ex.: 0-1, 1-1
  tamanho       text,                                                    -- leiaute (ex.: '13v2', '11v0-10')
  descricao     text NOT NULL CHECK (length(btrim(descricao)) > 0),
  regra_rejeicao text,                                                   -- códigos de rejeição relacionados
  observacao    text,
  producao_em   date,                                                   -- data de produção do campo/regra
  norma_ref     text NOT NULL DEFAULT 'NT 2026.008 v1.01 RTC / RFB-CGIBS',
  fonte_url     text,
  a_confirmar   boolean NOT NULL DEFAULT false,                         -- domínio/valor dependente de norma externa
  ativo         boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.fiscal_nfe_valor_liquido IS
  'Catálogo nacional do leiaute de VALOR LÍQUIDO da NF-e/NFC-e (vProdLiq/vUnComLiq/vProdLiqTot + grupo NB ICMS previsto pgto antecipado), NT 2026.008 v1.01 RTC (produção 16/11/2026). Referência global, sem company_id; escrita só admin. Base v1.01 — conferir contra v1.02 quando publicada (RD-107).';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.fiscal_nfe_valor_liquido ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_nfe_valor_liquido FROM PUBLIC, anon;

DROP POLICY IF EXISTS fnvl_read  ON public.fiscal_nfe_valor_liquido;
CREATE POLICY fnvl_read  ON public.fiscal_nfe_valor_liquido FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS fnvl_write ON public.fiscal_nfe_valor_liquido;
CREATE POLICY fnvl_write ON public.fiscal_nfe_valor_liquido FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.fiscal_nfe_valor_liquido TO authenticated;
GRANT ALL    ON public.fiscal_nfe_valor_liquido TO service_role;

-- ── 3) Leitura: lista o leiaute (opcional por grupo) ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_fiscal_nfe_valor_liquido_listar(
  p_grupo text DEFAULT NULL,
  p_incluir_inativas boolean DEFAULT false
)
RETURNS TABLE(codigo text, grupo text, id_leiaute text, tag text, pai text, tipo_ele text,
              tipo_dado text, ocorrencia text, tamanho text, descricao text, regra_rejeicao text,
              observacao text, producao_em date, norma_ref text, fonte_url text, a_confirmar boolean,
              ativo boolean, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT v.codigo, v.grupo, v.id_leiaute, v.tag, v.pai, v.tipo_ele, v.tipo_dado, v.ocorrencia,
         v.tamanho, v.descricao, v.regra_rejeicao, v.observacao, v.producao_em, v.norma_ref,
         v.fonte_url, v.a_confirmar, v.ativo, v.updated_at
  FROM public.fiscal_nfe_valor_liquido v
  WHERE (p_incluir_inativas OR v.ativo)
    AND (p_grupo IS NULL OR v.grupo = p_grupo)
  ORDER BY v.grupo, v.id_leiaute;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_nfe_valor_liquido_listar(text, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nfe_valor_liquido_listar(text, boolean) TO authenticated, service_role;

-- ── 4) Seed do leiaute (idempotente). Base v1.01 — conferir contra v1.02 ─────────────────────────────
INSERT INTO public.fiscal_nfe_valor_liquido
  (codigo, grupo, id_leiaute, tag, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   regra_rejeicao, observacao, producao_em, fonte_url, a_confirmar)
VALUES
 ('I11a','I','I11a','(seq XML)','I01','G',NULL,'0-1',NULL,
  'Sequência XML que agrupa os campos de valor líquido do item (vUnComLiq, vProdLiq).',
  NULL,'Observação da NT: futuramente essa sequência será obrigatória. Base v1.01; conferir contra v1.02.',
  DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false),
 ('I11b','I','I11b','vUnComLiq','I11a','E','N','1-1','11v0-10',
  'Valor líquido unitário do produto ou serviço, sem a inclusão de tributos.',
  NULL,'Base v1.01; conferir contra v1.02.',
  DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false),
 ('I11c','I','I11c','vProdLiq','I11a','E','N','1-1','13v2',
  'Valor líquido do produto ou serviço, sem a inclusão de tributos.',
  '1278 (vProdLiq não informado); 1279 (vProdLiq difere de vUnComLiq * qCom em NF-e Normal finNFe=1)',
  'Base v1.01; conferir contra v1.02.',
  DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false),
 ('W01a','W','W01a','vProdLiqTot','W01','E','N','0-1','13v2',
  'Valor total líquido dos produtos ou serviços (soma dos valores líquidos, sem tributos).',
  'W01a-10/W01a-20','Base v1.01; conferir contra v1.02.',
  DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false),
 ('NB01','NB','NB01','ICMSPrevistoPagtoAntecip','N01','CG','N','1-1',NULL,
  'Grupo do ICMS Previsto no Pagamento Antecipado (cenários específicos, ex.: tpNFDebito=06 Pagamento Antecipado).',
  '1280 (grupo informado indevidamente / NB01-10/NB01-20); 1281 (grupo não informado quando exigido / NB01-30, produção 01/03/2027)',
  'Base v1.01; conferir contra v1.02. NB01-30 entra em produção 01/03/2027.',
  DATE '2026-11-16','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false)
ON CONFLICT (codigo) DO NOTHING;
