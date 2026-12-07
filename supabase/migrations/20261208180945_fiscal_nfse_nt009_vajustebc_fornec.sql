-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.3 — vAjusteBC: grupo "fornec" (fornecedor do serviço) do docAjusteBC, com endereço nacional/exterior.
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.3, pág. 5-6). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Fatia 3/4 da seção 2.3: o grupo docAjusteBC pode identificar o fornecedor do serviço prestado (grupo
-- "fornec"): inscrição (CNPJ | CPF | NIF, com cNaoNIF), nome, endereço (endNac com cMun/CEP OU endExt com
-- cPais/cEndPost/xCidade/xEstProvReg), logradouro/número/complemento/bairro, telefone e e-mail.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linhas ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; domínio cNaoNIF (0/1/2) fechado no PDF.
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; nenhum dos 21 códigos desta PR existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('vAjusteBC_fornec','2.3 vAjusteBC','fornec','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/','docAjusteBC','G',NULL,'0-1',NULL,
  'Grupo de informações do fornecedor do serviço prestado.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_CNPJ','2.3 vAjusteBC','CNPJ','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','CE','C','1-1','14',
  'Número da inscrição federal (CNPJ) do fornecedor de serviço.',
  NULL,'Escolha (choice): CNPJ | CPF | NIF. CNPJ alfanumérico (seção 2.1), tipo C.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_CPF','2.3 vAjusteBC','CPF','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','CE','N','1-1','11',
  'Número da inscrição federal (CPF) do fornecedor do serviço.',
  NULL,'Escolha (choice): CNPJ | CPF | NIF.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_NIF','2.3 vAjusteBC','NIF','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','CE','C','1-1','40',
  'Número de Identificação Fiscal (NIF) do fornecedor. Só deverá ser preenchido para fornecedores não residentes no Brasil.',
  NULL,'Escolha (choice): CNPJ | CPF | NIF.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_cNaoNIF','2.3 vAjusteBC','cNaoNIF','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','CE','N','1-1','1',
  'Motivo para não informação do NIF.',
  jsonb_build_object('0','Não informado na nota de origem','1','Dispensado do NIF','2','Não exigência do NIF'),
  NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_xNome','2.3 vAjusteBC','xNome','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','E','C','1-1','150',
  'Nome / Razão Social do fornecedor.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_end','2.3 vAjusteBC','end','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','G',NULL,'0-1',NULL,
  'Grupo de informações do endereço do fornecedor.',
  NULL,'Contém a escolha (choice): endNac | endExt.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_endNac','2.3 vAjusteBC','endNac','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/end/','end','CG',NULL,'1-1',NULL,
  'Grupo de informações do endereço nacional.',
  NULL,'Escolha (choice): endNac | endExt.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_endNac_cMun','2.3 vAjusteBC','cMun','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/end/endNac/','endNac','E','N','1-1','7',
  'Código do município do endereço do fornecedor. (Tabela do IBGE)',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_endNac_CEP','2.3 vAjusteBC','CEP','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/end/endNac/','endNac','E','C','1-1','8',
  'Código numérico do Endereçamento Postal nacional (CEP) do endereço do fornecedor.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_endExt','2.3 vAjusteBC','endExt','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/end/','end','CG',NULL,'1-1',NULL,
  'Grupo de informações do endereço no exterior.',
  NULL,'Escolha (choice): endNac | endExt.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_endExt_cPais','2.3 vAjusteBC','cPais','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/end/endExt/','endExt','E','C','1-1','2',
  'Código do país do endereço do fornecedor. (Tabela de Países ISO)',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_endExt_cEndPost','2.3 vAjusteBC','cEndPost','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/end/endExt/','endExt','E','C','1-1','1-11',
  'Código alfanumérico do Endereçamento Postal no exterior do fornecedor.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_endExt_xCidade','2.3 vAjusteBC','xCidade','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/end/endExt/','endExt','E','C','1-1','1-60',
  'Nome da cidade no exterior do fornecedor.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_endExt_xEstProvReg','2.3 vAjusteBC','xEstProvReg','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/end/endExt/','endExt','E','C','1-1','1-60',
  'Estado, província ou região da cidade no exterior do fornecedor.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_xLgr','2.3 vAjusteBC','xLgr','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','E','C','1-1','1-255',
  'Tipo e nome do logradouro do endereço do fornecedor.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_nro','2.3 vAjusteBC','nro','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','E','C','1-1','1-60',
  'Número no logradouro do endereço do fornecedor.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_xCpl','2.3 vAjusteBC','xCpl','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','E','C','0-1','1-156',
  'Complemento do endereço do fornecedor.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_xBairro','2.3 vAjusteBC','xBairro','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','E','C','1-1','1-60',
  'Bairro do endereço do fornecedor.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_fone','2.3 vAjusteBC','fone','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','E','N','0-1','6-20',
  'Número do telefone do fornecedor. Preencher com o Código DDD + número do telefone. Nas operações com exterior é permitido informar o código do país + código da localidade + número do telefone.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_fornec_email','2.3 vAjusteBC','email','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/fornec/','fornec','E','C','0-1','1-80',
  'E-mail do fornecedor.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
