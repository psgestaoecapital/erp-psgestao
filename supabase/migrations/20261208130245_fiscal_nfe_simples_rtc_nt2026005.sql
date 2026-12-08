-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2026.005 v1.01 (NF-e/NFC-e · Simples Nacional no
-- RTC: tpRegimeIBSCBS, cAtivSN, grupos gTribSN/gIBSSN/gCBSSN e totais do IBS/CBS do Simples).
-- Norma: NT 2026.005 v1.01 RTC (RFB/CGIBS) · PDF em docs/fiscal/nt/NT_2026.005_v1.01_RTC_SimplesNacional.pdf
-- Fonte oficial: https://dfe-portal.svrs.rs.gov.br/NFe/Documentos · RD-107. Produção 14/12/2026.
--
-- CONTEXTO (ordem da caixa aud8claudeps, Eng. Chefe #63101384 / #db20d800):
-- A NT 2026.005 cria os campos de tributação do Simples Nacional no RTC:
--   • Grupo C: C21a tpRegimeIBSCBS (tipo de regime de apuração do IBS/CBS; domínio 1..4 conforme CRT);
--   • Grupo I: I17d cAtivSN (código de atividade do Simples Nacional, por item);
--   • Grupo UB: UB115a gTribSN (composição IBS/CBS do Simples) com UB115b gIBSSN e UB115e gCBSSN;
--   • Grupo W03: W59h gTribSN (totais) com W59i vIBSSN e W59j vCBSSN.
-- Regras de rejeição: 1275 (gTribSN total não informado), 1276 (informado indevidamente), 1277 (total
-- do IBS do Simples difere da soma dos itens).
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): cria o CATÁLOGO NACIONAL do leiaute (ID, tag, pai, tipo,
-- ocorrência, tamanho, domínio, regra de rejeição) para a camada de emissão/UI consultar como fonte única.
--
-- RD-107 (nunca induzir a erro): a FONTE é o PDF v1.01 do repositório. O XSD do Simples (2026.005_SN) está
-- em HOMOLOGAÇÃO no SVRS (aviso 04/12), ainda não vendorizado no repositório — por isso o domínio de cAtivSN
-- (código de atividade do Simples, tabela externa) fica a_confirmar=true e não é aplicado. O item só é
-- fechado após conferência contra o XSD oficial do Simples (esta PR entrega a base de leiaute v1.01).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.fiscal_nfe_simples_rtc') = NULL (tabela não existe);
--   * to_regproc('public.fn_fiscal_nfe_simples_rtc_listar') = NULL (função não existe);
--   * grep no código: nenhum uso de tpRegimeIBSCBS/cAtivSN/gTribSN/gIBSSN/gCBSSN (catálogo novo);
--   * is_admin() existe — guarda de escrita padrão das refs fiscais nacionais.
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL do leiaute (vale para toda empresa que emite NF-e/NFC-e) — sem company_id.
--     Leitura a authenticated (USING true); ESCRITA só is_admin() (policy *_write).
--   * ENABLE RLS; REVOKE ALL de PUBLIC e anon.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL em objeto existente, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional do leiaute do Simples Nacional no RTC (grupos C, I, UB, W03) ────────────────
CREATE TABLE IF NOT EXISTS public.fiscal_nfe_simples_rtc (
  codigo        text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),      -- ex.: C21a, I17d, UB115a, W59h
  grupo         text NOT NULL CHECK (grupo IN ('C','I','UB','W')),       -- grupo do leiaute da NF-e
  id_leiaute    text NOT NULL CHECK (length(btrim(id_leiaute)) > 0),
  tag           text NOT NULL CHECK (length(btrim(tag)) > 0),
  pai           text,
  tipo_ele      text NOT NULL CHECK (tipo_ele IN ('G','E')),             -- Grupo / Elemento
  tipo_dado     text CHECK (tipo_dado IN ('N','C')),
  ocorrencia    text NOT NULL,
  tamanho       text,
  descricao     text NOT NULL CHECK (length(btrim(descricao)) > 0),
  dominio       jsonb,                                                   -- valores enumerados (ex.: tpRegimeIBSCBS)
  regra_rejeicao text,
  observacao    text,
  producao_em   date,
  norma_ref     text NOT NULL DEFAULT 'NT 2026.005 v1.01 RTC / RFB-CGIBS',
  fonte_url     text,
  a_confirmar   boolean NOT NULL DEFAULT false,                          -- domínio dependente de norma externa
  ativo         boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.fiscal_nfe_simples_rtc IS
  'Catálogo nacional do leiaute do Simples Nacional no RTC da NF-e/NFC-e (tpRegimeIBSCBS, cAtivSN, gTribSN/gIBSSN/gCBSSN e totais), NT 2026.005 v1.01 RTC (produção 14/12/2026). Referência global, sem company_id; escrita só admin. XSD do Simples em homologação — cAtivSN a_confirmar (RD-107).';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.fiscal_nfe_simples_rtc ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_nfe_simples_rtc FROM PUBLIC, anon;

DROP POLICY IF EXISTS fnsr_read  ON public.fiscal_nfe_simples_rtc;
CREATE POLICY fnsr_read  ON public.fiscal_nfe_simples_rtc FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS fnsr_write ON public.fiscal_nfe_simples_rtc;
CREATE POLICY fnsr_write ON public.fiscal_nfe_simples_rtc FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.fiscal_nfe_simples_rtc TO authenticated;
GRANT ALL    ON public.fiscal_nfe_simples_rtc TO service_role;

-- ── 3) Leitura: lista o leiaute (opcional por grupo) ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_fiscal_nfe_simples_rtc_listar(
  p_grupo text DEFAULT NULL,
  p_incluir_inativas boolean DEFAULT false
)
RETURNS TABLE(codigo text, grupo text, id_leiaute text, tag text, pai text, tipo_ele text,
              tipo_dado text, ocorrencia text, tamanho text, descricao text, dominio jsonb,
              regra_rejeicao text, observacao text, producao_em date, norma_ref text, fonte_url text,
              a_confirmar boolean, ativo boolean, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT v.codigo, v.grupo, v.id_leiaute, v.tag, v.pai, v.tipo_ele, v.tipo_dado, v.ocorrencia,
         v.tamanho, v.descricao, v.dominio, v.regra_rejeicao, v.observacao, v.producao_em,
         v.norma_ref, v.fonte_url, v.a_confirmar, v.ativo, v.updated_at
  FROM public.fiscal_nfe_simples_rtc v
  WHERE (p_incluir_inativas OR v.ativo)
    AND (p_grupo IS NULL OR v.grupo = p_grupo)
  ORDER BY v.grupo, v.id_leiaute;
$fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_nfe_simples_rtc_listar(text, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nfe_simples_rtc_listar(text, boolean) TO authenticated, service_role;

-- ── 4) Seed do leiaute (idempotente). Base v1.01 — XSD do Simples em homologação ─────────────────────
INSERT INTO public.fiscal_nfe_simples_rtc
  (codigo, grupo, id_leiaute, tag, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra_rejeicao, observacao, producao_em, fonte_url, a_confirmar)
VALUES
 ('C21a','C','C21a','tpRegimeIBSCBS','C01','E','N','0-1','1',
  'Tipo de Regime de Apuração do IBS/CBS do contribuinte do Simples Nacional.',
  jsonb_build_object(
    '1','Contribuinte do Simples Nacional (CRT=1 ou 2) optante pelo Regime Regular do IBS/CBS',
    '2','Optante pendente do Simples (CRT=1) e não optante do regime regular do IBS/CBS',
    '3','Optante pendente do Simples, excesso de sublimite de receita bruta (CRT=2), não optante do regime regular',
    '4','Optante pendente do Simples (migra para CRT=1 ou 2) e optante do regime regular do IBS/CBS'),
  NULL,'A tag não deve ser informada para situações diversas das previstas. Base v1.01.',
  DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false),
 ('I17d','I','I17d','cAtivSN','I01','E','C','0-1','2',
  'Código de atividade do Simples Nacional para cálculo dos tributos (por item).',
  NULL,NULL,'Domínio = tabela de códigos de atividade do Simples Nacional (norma externa, XSD SN em homologação) — a_confirmar. Base v1.01.',
  DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',true),
 ('UB115a','UB','UB115a','gTribSN','UB12','G',NULL,'0-1',NULL,
  'Grupo de informações da composição do IBS/CBS para o Simples Nacional.',
  NULL,NULL,'Base v1.01.',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false),
 ('UB115b','UB','UB115b','gIBSSN','UB115a','G',NULL,'0-1',NULL,
  'Grupo de composição do IBS para o Simples Nacional.',
  NULL,NULL,'Base v1.01.',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false),
 ('UB115e','UB','UB115e','gCBSSN','UB115a','G',NULL,'1-1',NULL,
  'Grupo de composição da CBS para o Simples Nacional.',
  NULL,NULL,'Base v1.01.',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false),
 ('W59h','W','W59h','gTribSN','W34','G',NULL,'0-1',NULL,
  'Grupo de totais da composição do valor do IBS/CBS para o Simples Nacional.',
  NULL,'1275 (grupo de totais não informado quando há item com gTribSN); 1276 (informado indevidamente); 1277 (total do IBS do Simples difere da soma dos itens)',
  'Base v1.01.',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false),
 ('W59i','W','W59i','vIBSSN','W59h','E','N','1-1','13v2',
  'Valor Total do IBS para os optantes do Simples Nacional.',
  NULL,'1277 (total difere da soma dos itens)','Base v1.01.',
  DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false),
 ('W59j','W','W59j','vCBSSN','W59h','E','N','1-1','13v2',
  'Valor Total da CBS para os optantes do Simples Nacional.',
  NULL,NULL,'Base v1.01.',DATE '2026-12-14','https://dfe-portal.svrs.rs.gov.br/NFe/Documentos',false)
ON CONFLICT (codigo) DO NOTHING;
