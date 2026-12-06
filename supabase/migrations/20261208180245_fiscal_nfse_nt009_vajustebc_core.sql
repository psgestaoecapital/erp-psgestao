-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.3 — Reestruturação/merge dos grupos "vDedRed" e "gReeRepRes" em "vAjusteBC" (grupo + docAjusteBC).
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.3, pág. 4-7). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Os grupos "vDedRed" (ISSQN) e "gReeRepRes" (IBS/CBS, ajustes por documentos) foram UNIFICADOS no grupo
-- "vAjusteBC". Esta fatia (1/4 da seção 2.3) cataloga o grupo vAjusteBC no lado DPS e o registro
-- documentos/docAjusteBC: percentual e valor padrão de ajuste do ISSQN, o domínio tpAjusteBC (tipos de
-- ajuste 1-9, 99, 101-105, 199), xTpAjusteBC, valores do documento (vTotDoc, vAjusteAplic) e datas.
-- As demais fatias (documentos referenciados dFeNacional/docFiscalOutro/docOutro; fornecedor; e os renomes
-- vCalc* no lado NFS-e) vêm em PRs irmãs.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linhas ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; os domínios (tpAjusteBC) estão fechados no PDF
-- (a_confirmar=false). O fechamento do item (emissão real) ocorre após conferência contra o XSD oficial.
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; a seção '2.3 vAjusteBC' não tem nenhum código (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('vAjusteBC','2.3 vAjusteBC','vAjusteBC','NFSe/infNFSe/DPS/infDPS/valores/','valores','G',NULL,'0-1',NULL,
  'Grupo de informações relativas aos valores para ajuste dos valores de base de cálculo.',
  NULL,NULL,'Seção 2.3. Unificação dos antigos grupos vDedRed (ISSQN) e gReeRepRes (IBS/CBS por documentos).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_pAjusteBCISSQN','2.3 vAjusteBC','pAjusteBCISSQN','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/','vAjusteBC','E','N','0-1','1-3V2',
  'Valor percentual padrão para ajuste dos valores de base de cálculo do ISSQN.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_vAjusteBCISSQN','2.3 vAjusteBC','vAjusteBCISSQN','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/','vAjusteBC','E','N','0-1','1-15V2',
  'Valor monetário padrão para ajuste dos valores de base de cálculo do ISSQN.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_documentos','2.3 vAjusteBC','documentos','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/','vAjusteBC','G',NULL,'0-1',NULL,
  'Grupo de informações de documento utilizado para ajuste dos valores de base de cálculo (ISSQN e/ou IBS/CBS).',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_docAjusteBC','2.3 vAjusteBC','docAjusteBC','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/','documentos','G',NULL,'1-1000',NULL,
  'Grupo de informações de documento utilizado para ajuste dos valores de base de cálculo (ISSQN e/ou IBS/CBS).',
  NULL,NULL,'Seção 2.3. Ocorrência 1-1000 por grupo documentos.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_tpAjusteBC','2.3 vAjusteBC','tpAjusteBC','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/','docAjusteBC','E','N','1-1','1-3',
  'Tipo de Ajuste da base de cálculo.',
  jsonb_build_object(
    '1','Alimentação e bebidas/frigobar',
    '2','Materiais',
    '3','Produção Externa',
    '4','Reembolso de despesas',
    '5','Repasse consorciado',
    '6','Repasse plano de saúde',
    '7','Serviços',
    '8','Subempreitada de mão de obra',
    '9','Profissional parceiro',
    '99','Outras deduções exclusivas do ISSQN',
    '101','Repasse de remuneração por intermediação de imóveis a demais corretores envolvidos na operação',
    '102','Repasse de valores a fornecedor relativo a fornecimento intermediado por agência de turismo',
    '103','Reembolso ou ressarcimento recebido por agência de propaganda e publicidade por valores pagos relativos a serviços de produção externa por conta e ordem de terceiro',
    '104','Reembolso ou ressarcimento recebido por agência de propaganda e publicidade por valores pagos relativos a serviços de mídia por conta e ordem de terceiro',
    '105','Glosa de Serviços de Saúde',
    '199','Outros reembolsos ou ressarcimentos recebidos por valores pagos relativos a operações por conta e ordem de terceiro'),
  NULL,
  'Seção 2.3. Os tipos 1, 3 e 4 (antes em vDedRed/docDedRed/tpDedRed) foram descontinuados/redirecionados conforme notas da NT (ver AnexoVI, tabela AJUSTE_BC_REPERCUSSÃO).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_xTpAjusteBC','2.3 vAjusteBC','xTpAjusteBC','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/','docAjusteBC','E','C','0-1','0-150',
  'Descrição do ajuste quando o tipo informado (tpAjusteBC) é "99 - Outras deduções exclusivas do ISSQN" ou "199 - Outros reembolsos ou ressarcimentos recebidos por valores pagos relativos a operações por conta e ordem de terceiro".',
  NULL,'Preencher apenas quando tpAjusteBC = 99 ou 199.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_vTotDoc','2.3 vAjusteBC','vTotDoc','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/','docAjusteBC','E','N','1-1','1-15V2',
  'Valor monetário total do documento informado (R$). É o valor total no documento informado que é passível de ajuste de base(s) de cálculo.',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_vAjusteAplic','2.3 vAjusteBC','vAjusteAplic','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/','docAjusteBC','E','N','1-1','1-15V2',
  'Valor monetário efetivamente utilizado para ajuste de base(s) de cálculo do valor do serviço da NFS-e que está sendo emitida (R$). Deve ser menor ou igual ao valor total do documento (vTotDoc).',
  NULL,'vAjusteAplic <= vTotDoc.','Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_dtEmiDoc','2.3 vAjusteBC','dtEmiDoc','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/','docAjusteBC','E','D','0-1',NULL,
  'Data da emissão do documento dedutível. Ano, mês e dia (AAAA-MM-DD).',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vAjusteBC_dtCompDoc','2.3 vAjusteBC','dtCompDoc','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/documentos/docAjusteBC/','docAjusteBC','E','D','0-1',NULL,
  'Data da competência do documento dedutível. Ano, mês e dia (AAAA-MM-DD).',
  NULL,NULL,'Seção 2.3.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
