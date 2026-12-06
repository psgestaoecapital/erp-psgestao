-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.3 — vAjusteBC no lado NFS-e: renomes dos campos vCalc* e atualização das fórmulas de vBC.
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.3, pág. 6-8). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Fatia 4/4 (final) da seção 2.3 — lado NFS-e (não DPS):
--   • vCalcDR -> vCalcAjusteBCISSQN (ajuste da BC do ISSQN por percentual + documentos);
--   • vCalcReeRepRes -> vCalcAjusteBCIBSCBS (glosa de saúde / reembolso-repasse-ressarcimento referenciado);
--   • vCalcDedRedIBSCBS -> vCalcAjusteBCLocImoveis (ajustes da BC de IBS/CBS de locação de imóveis, subitem 99.03);
--   • atualização das fórmulas de vBC do ISSQN e do IBS/CBS (parametrizadas aqui como referência de cálculo).
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linhas ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045). As fórmulas ficam no campo 'regra' como
-- referência textual do leiaute oficial — nada de alíquota/valor cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02 (fórmulas transcritas do leiaute, a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; nenhum dos 5 códigos desta PR existe (sem colisão de PK);
--   * os renomes NÃO colidem com os códigos de locação da seção 2.6 (gAjLoc_*/gAjusteBCLocImoveis).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('vCalcAjusteBCISSQN','2.3 vAjusteBC','vCalcAjusteBCISSQN','NFSe/infNFSe/valores/','valores','E','N','0-1','1-15V2',
  'Valor monetário (R$) do ajuste (dedução/redução) da base de cálculo (BC) do ISSQN.',
  NULL,
  'Novo nome do antigo campo vCalcDR. Passa a contemplar os ajustes (deduções/reduções) por percentual OU por documentos incidentes sobre a BC do ISSQN (conferir notas e a planilha RN DPS_NFS-e do AnexoVI).',
  'Seção 2.3 (lado NFS-e). Renome de vCalcDR.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vBC_issqn','2.3 vAjusteBC','vBC','NFSe/infNFSe/valores/','valores','E','N','0-1','1-15V2',
  'Valor da Base de Cálculo do ISSQN (R$).',
  NULL,
  'vBC = vServ - descIncond - (vAjusteBCISSQN + vCalcAjusteBCISSQN) - (vRedBCBM ou vCalcBM).',
  'Seção 2.3 (lado NFS-e). Fórmula de vBC do ISSQN atualizada pela NT 009 v1.02.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vCalcAjusteBCIBSCBS','2.3 vAjusteBC','vCalcAjusteBCIBSCBS','NFSe/infNFSe/IBSCBS/valores/','valores','E','N','0-1','1-15V2',
  'Valor monetário (R$) total relativo a glosa de serviços de saúde ou a operações de terceiros, objeto de reembolso, repasse ou ressarcimento pelo recebedor, devidamente referenciados, e que não integram a base de cálculo (BC) do IBS e da CBS.',
  NULL,
  'Novo nome do antigo campo vCalcReeRepRes. Passa a contemplar ajustes (deduções/reduções, reembolso/repasse/ressarcimento) sobre a BC do IBS/CBS.',
  'Seção 2.3 (lado NFS-e). Renome de vCalcReeRepRes.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vCalcAjusteBCLocImoveis','2.3 vAjusteBC','vCalcAjusteBCLocImoveis','NFSe/infNFSe/IBSCBS/valores/','valores','E','N','0-1','1-15V2',
  'Valor monetário (R$) total relativo aos valores de ajuste (dedução/redução) da Base de Cálculo do IBS e da CBS referentes às operações de locação, cessão onerosa ou arrendamento de bens imóveis. Apenas para os subitens 99.03.',
  NULL,
  'Novo nome do antigo campo vCalcDedRedIBSCBS. Restringe-se aos ajustes de locação de imóveis (subitem 99.03).',
  'Seção 2.3 (lado NFS-e). Renome de vCalcDedRedIBSCBS. Distinto dos códigos gAjLoc_*/gAjusteBCLocImoveis da seção 2.6 (DPS).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vBC_ibscbs','2.3 vAjusteBC','vBC','NFSe/infNFSe/IBSCBS/valores/','valores','E','N','1-1','1-15V2',
  'Valor da base de cálculo (BC) do IBS/CBS antes das reduções para cálculo do tributo bruto.',
  NULL,
  'vBC = vServ - descIncond - (vCalcAjusteBCIBSCBS ou vCalcAjusteBCLocImoveis) - vISSQN - vPIS - vCOFINS (até 2026); vBC = vServ - descIncond - (vCalcAjusteBCIBSCBS ou vCalcAjusteBCLocImoveis) - vISSQN (de 2027 até 2032).',
  'Seção 2.3 (lado NFS-e). Fórmula de vBC do IBS/CBS atualizada pela NT 009 v1.02; a parcela vPIS/vCOFINS vale apenas até 2026.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
