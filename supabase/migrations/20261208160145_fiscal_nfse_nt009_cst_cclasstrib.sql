-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.16 — Reposicionamento dos campos "CST" e "cClassTrib" e adequação das regras de ocorrência
-- dos grupos IBS/CBS.
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.16, págs. 21-22). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- CST e cClassTrib passam a localizar-se ANTES do grupo "gIBSCBS", em NFSe/infNFSe/DPS/infDPS/IBSCBS/valores/trib/.
-- A mudança permite identificar previamente o enquadramento tributário (via CST) e, pelo indicador
-- "ind_gIBSCBS" (derivado do CST, Tabela CST e Classificação Tributária — Informe Técnico 2025.002 v1.60),
-- definir se o grupo detalhado "gIBSCBS" deve ou não ser informado (passa a ter ocorrência facultativa 0-1).
-- Casos típicos sem exigência de detalhamento: CST 400 (Isenção), 410 (Imunidade e não incidência),
-- 820 (Tributação em documento específico).
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linhas ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada de domínio/caminho cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; tamanhos e caminhos conforme o PDF; domínio detalhado
-- de CST/cClassTrib é a Tabela nacional (IT 2025.002 v1.60) — não transcrito aqui (a_confirmar=false por serem
-- campos estruturais; os valores da Tabela são referência externa viva citada na observação).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; nenhum dos códigos abaixo existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('IBSCBS_valores','2.16 CST/cClassTrib','valores','NFSe/infNFSe/DPS/infDPS/IBSCBS/','IBSCBS','G',NULL,'1-1',NULL,
  'Grupo de informações relativas aos valores do serviço prestado para IBS e CBS.',
  NULL,NULL,'Seção 2.16.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('IBSCBS_valores_trib','2.16 CST/cClassTrib','trib','NFSe/infNFSe/DPS/infDPS/IBSCBS/valores/','valores','G',NULL,'1-1',NULL,
  'Grupo de informações relacionadas aos tributos IBS e CBS.',
  NULL,NULL,'Seção 2.16.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('trib_CST','2.16 CST/cClassTrib','CST','NFSe/infNFSe/DPS/infDPS/IBSCBS/valores/trib/','trib','E','N','1-1','3',
  'Código de Situação Tributária do IBS e da CBS.',
  NULL,NULL,
  'Seção 2.16. Reposicionado para antes do grupo gIBSCBS. Domínio na Tabela CST e Classificação Tributária (cClassTrib), conforme Informe Técnico 2025.002 v1.60. Determina o indicador ind_gIBSCBS (se o grupo gIBSCBS deve ou não ser informado).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('trib_cClassTrib','2.16 CST/cClassTrib','cClassTrib','NFSe/infNFSe/DPS/infDPS/IBSCBS/valores/trib/','trib','E','N','1-1','6',
  'Código de Classificação Tributária do IBS e da CBS.',
  NULL,NULL,
  'Seção 2.16. Reposicionado para antes do grupo gIBSCBS. Valores na Tabela CST e Classificação Tributária (IT 2025.002 v1.60).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('trib_gIBSCBS','2.16 CST/cClassTrib','gIBSCBS','NFSe/infNFSe/DPS/infDPS/IBSCBS/valores/trib/','trib','G',NULL,'0-1',NULL,
  'Grupo de informações relacionadas ao IBS e à CBS.',
  NULL,NULL,
  'Seção 2.16. Ocorrência passou a facultativa (0-1): só é informado quando o ind_gIBSCBS (derivado do CST) indicar existência de tributação a declarar. Ex.: dispensado em CST 400 (Isenção), 410 (Imunidade e não incidência), 820 (Tributação em documento específico).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
