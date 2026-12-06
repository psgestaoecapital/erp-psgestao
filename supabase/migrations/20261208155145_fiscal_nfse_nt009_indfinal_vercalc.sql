-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Reinserção do campo "indFinal" (seção 2.5) e inserção de "verCalcIBSCBS" (seção 2.9).
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seções 2.5 pág. 10 e 2.9 pág. 13). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Continuação do catálogo nacional do leiaute (seções 2.2/2.8/2.6/2.7 já entregues). Esta PR cobre:
--   • indFinal (seção 2.5): reinserido para indicar operação de uso ou consumo pessoal (art. 57 da LC 214/2025);
--     domínio 0 = Não, 1 = Sim. Caminho NFSe/infNFSe/DPS/infDPS/IBSCBS/;
--   • verCalcIBSCBS (seção 2.9): versão da Calculadora de Tributos (IBS/CBS) que gerou a NFS-e. Gerada pela
--     SEFIN Nacional (ambGer=2); não exigida para notas autorizadas em ambientes municipais próprios (ADN).
--     Caminho NFSe/infNFSe/.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linhas ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada de domínio/caminho cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; fechamento de emissão real após conferência contra o
-- XSD oficial. Domínio de indFinal fechado no PDF (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; nenhum dos códigos 'indFinal'/'verCalcIBSCBS' existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('indFinal','2.5 indFinal','indFinal','NFSe/infNFSe/DPS/infDPS/IBSCBS/','IBSCBS','E','N','0-1','1',
  'Indica operação de uso ou consumo pessoal (art. 57 da LC 214/2025).',
  jsonb_build_object('0','Não','1','Sim'),
  NULL,'Seção 2.5. Reinserção do campo.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('verCalcIBSCBS','2.9 verCalcIBSCBS','verCalcIBSCBS','NFSe/infNFSe/','infNFSe','E','C','0-1','1-20',
  'Versão da Calculadora de Tributos (IBS/CBS) que gerou a NFS-e.',
  NULL,NULL,
  'Seção 2.9. Informação gerada pela SEFIN Nacional (notas autorizadas/geradas por emissores públicos nacionais, ambGer=2). Não exigida para notas autorizadas em ambientes municipais próprios e posteriormente compartilhadas com o repositório nacional (ADN).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
