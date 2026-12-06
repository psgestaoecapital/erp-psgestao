-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.18 — Criação do grupo "emitRepres" (emissões por representação do emitente da NFS-e).
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.18, pág. 23). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Novo grupo "emitRepres" (gerado pela SEFIN Nacional, só nas hipóteses de emissão por representante legal/
-- procurador; não se aplica à emissão feita pelo próprio contribuinte). Caminho NFSe/infNFSe/.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linhas ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada de domínio/caminho cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; domínio de indRepres fechado no PDF (a_confirmar=false).
--   O 'tag' guarda o nome do elemento XML (CNPJ/CPF podem repetir em outros grupos); 'codigo' é a chave única.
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
 ('emitRepres','2.18 emitRepres','emitRepres','NFSe/infNFSe/','infNFSe','G',NULL,'0-1',NULL,
  'Grupo de informações exclusivas referentes a emissões por representação do emitente da NFS-e.',
  NULL,NULL,
  'Seção 2.18. Gerado pela SEFIN Nacional exclusivamente nas hipóteses de emissão por representante legal ou procurador; não aplicável à emissão feita diretamente pelo próprio contribuinte.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('indRepres','2.18 emitRepres','indRepres','NFSe/infNFSe/emitRepres/','emitRepres','E','N','1-1','1',
  'Indicador do tipo de representação.',
  jsonb_build_object('1','Emissão por Representante Legal','2','Emissão por CNPJ Raiz','3','Emissão por Procurador'),
  NULL,'Seção 2.18.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('CNPJRepres','2.18 emitRepres','CNPJ','NFSe/infNFSe/emitRepres/','emitRepres','CE','C','1-1','14',
  'Número da inscrição federal (CNPJ) do representante do emitente da NFS-e.',
  NULL,NULL,'Seção 2.18. Tipo caractere (C) para o CNPJ alfanumérico (seção 2.1).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('CPFRepres','2.18 emitRepres','CPF','NFSe/infNFSe/emitRepres/','emitRepres','CE','N','1-1','11',
  'Número da inscrição federal (CPF) do representante do emitente da NFS-e.',
  NULL,NULL,'Seção 2.18.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
