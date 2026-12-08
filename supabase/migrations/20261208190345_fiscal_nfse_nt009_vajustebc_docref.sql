-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.3 — vAjusteBC: documentos referenciados (dFeNacional, docFiscalOutro, docOutro) do docAjusteBC.
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.3, pág. 4-5). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Fatia 2/4 da seção 2.3: o grupo docAjusteBC pode referenciar o documento de origem do ajuste por um de três
-- grupos de escolha (choice): dFeNacional (DF-e no repositório nacional), docFiscalOutro (doc fiscal fora do
-- repositório) ou docOutro (documento não fiscal). Esta PR cataloga esses três grupos e seus campos.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linhas ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; domínio tipoChaveDFe (1/2/3/9) fechado no PDF.
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; nenhum dos 11 códigos desta PR existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('vAjusteBC_dFeNacional','2.3 vAjusteBC','dFeNacional','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/','docAjusteBC','CG',NULL,'1-1',NULL,
  'Grupo de informações de documentos fiscais eletrônicos que se encontram no repositório nacional.',
  NULL,'Escolha (choice): dFeNacional | docFiscalOutro | docOutro.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_tipoChaveDFe','2.3 vAjusteBC','tipoChaveDFe','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/dFeNacional/','dFeNacional','E','N','1-1','1',
  'Documento fiscal a que se refere a chaveDFe, dentre os documentos do Repositório Nacional.',
  jsonb_build_object('1','NFS-e','2','NF-e','3','CT-e','9','Outro'),
  NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_xTipoChaveDFe','2.3 vAjusteBC','xTipoChaveDFe','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/dFeNacional/','dFeNacional','E','C','0-1','1-255',
  'Descrição da DF-e a que se refere a chaveDFe, dentre os documentos do Repositório Nacional.',
  NULL,'Preencher apenas quando tipoChaveDFe = 9 (Outro).','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_chaveDFe','2.3 vAjusteBC','chaveDFe','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/dFeNacional/','dFeNacional','E','C','1-1','1-50',
  'Chave do Documento Fiscal eletrônico do repositório nacional referenciado para os casos de operações já tributadas.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_docFiscalOutro','2.3 vAjusteBC','docFiscalOutro','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/','docAjusteBC','CG',NULL,'1-1',NULL,
  'Grupo de informações de documento fiscal, eletrônico ou não, que não se encontra no repositório nacional.',
  NULL,'Escolha (choice): dFeNacional | docFiscalOutro | docOutro.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_cMunDocFiscal','2.3 vAjusteBC','cMunDocFiscal','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/docFiscalOutro/','docFiscalOutro','E','N','1-1','7',
  'Código do município emissor do documento fiscal que não se encontra no repositório nacional.',
  NULL,NULL,'Seção 2.3. Tabela do IBGE.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_nDocFiscal','2.3 vAjusteBC','nDocFiscal','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/docFiscalOutro/','docFiscalOutro','E','C','1-1','1-255',
  'Número do documento fiscal que não se encontra no repositório nacional.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_xDocFiscal','2.3 vAjusteBC','xDocFiscal','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/docFiscalOutro/','docFiscalOutro','E','C','1-1','1-255',
  'Descrição do documento fiscal.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_docOutro','2.3 vAjusteBC','docOutro','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/','docAjusteBC','CG',NULL,'1-1',NULL,
  'Grupo de informações de documento não fiscal.',
  NULL,'Escolha (choice): dFeNacional | docFiscalOutro | docOutro.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_docOutro_nDoc','2.3 vAjusteBC','nDoc','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/docOutro/','docOutro','E','C','1-1','1-255',
  'Número do documento não fiscal.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_docOutro_xDoc','2.3 vAjusteBC','xDoc','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/docOutro/','docOutro','E','C','1-1','1-255',
  'Descrição do documento não fiscal.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
