-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Operações com BENS IMÓVEIS (seção 2.6) e BENS MÓVEIS (seção 2.7): grupo "imovel" reestruturado
-- (gLocacao, gUnidImob, gAjusteBCLocImoveis) e renomeação de "gLocBensMoveis" para "bensMoveis".
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seções 2.6 pág. 11-12 e 2.7 pág. 12). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Continuação do catálogo nacional do leiaute (seções 2.2 e 2.8 já entregues por #7907/#7908). Esta PR
-- cobre as operações de LOCAÇÃO, cessão onerosa ou arrendamento de bens imóveis (exceto obras) e móveis:
--   • grupo "imovel" com cMun do imóvel;
--   • grupo "gLocacao" (base para vServ/vDescIncond/vDescCond da operação): pCopropriedade, vTotOper,
--     vDescIncondTot, vDescCondTot, dVencOrig;
--   • grupo "gUnidImob" (até 99 unidades): inscImobFisc, cCIB, endereço (CEP/xLgr/nro/xCpl/xBairro);
--   • grupo "gAjusteBCLocImoveis" (até 1000): tpAjusteBCLocImoveis (01/02/03/04/99), xTpAjusteBCLocImoveis,
--     vAjusteBCLocImoveis — ajustes (dedução/redução) da base de cálculo do IBS/CBS;
--   • grupo "bensMoveis" (antes "gLocBensMoveis"): renomeado e agora com até 1000 registros.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linhas ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045), para a camada de emissão/UI consultar como
-- fonte única — nada de domínio/caminho cravado no código.
--
-- RD-107 (nunca induzir a erro): a FONTE é o PDF v1.02 do repositório. O pacote de schemas (XSD) da NFS-e
-- v1.04.00 ainda não está vendorizado no repositório; por isso o fechamento do item (emissão real) só
-- ocorre após conferência contra o XSD oficial. Domínios abaixo estão fechados no PDF (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe (13 linhas) com apenas as seções '2.2 Notas de Ajuste IBS/CBS'
--     e '2.8 gPgtoVinc'; 0 linhas das seções 2.6/2.7; nenhum dos códigos abaixo existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE já definidos na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── Seção 2.6 — Operações com Bens Imóveis (grupo "imovel", PDF pág. 11-12) ───────────────────────────
INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('imovel','2.6 Bens Imóveis','imovel','NFSe/infNFSe/DPS/infDPS/IBSCBS/','IBSCBS','G',NULL,'0-1',NULL,
  'Grupo de informações de operações relacionadas a bens imóveis, exceto obras.',
  NULL,NULL,'Seção 2.6. Formaliza operações de locação, cessão onerosa ou arrendamento de bens imóveis.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('imovel_cMun','2.6 Bens Imóveis','cMun','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/','imovel','E','N','1-1','7',
  'Código do município do endereço do imóvel (Tabela do IBGE).',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gLocacao','2.6 Bens Imóveis','gLocacao','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/','imovel','G',NULL,'0-1',NULL,
  'Grupo de informações relativas às operações de locação, cessão onerosa ou arrendamento de bens imóveis.',
  NULL,NULL,'Seção 2.6. Base para definição de vServ, vDescIncond e vDescCond do grupo de valores do serviço.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gLoc_pCopropriedade','2.6 Bens Imóveis','pCopropriedade','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gLocacao/','gLocacao','E','N','1-1','1-3V2',
  'Percentual de Copropriedade.',
  NULL,'Caso só haja um locador, cedente ou arrendador, informar o Percentual de Copropriedade de 100%.',
  'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gLoc_vTotOper','2.6 Bens Imóveis','vTotOper','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gLocacao/','gLocacao','E','N','1-1','1-15V2',
  'Valor total da operação com bem imóvel (associado ao aluguel, renda ou equivalente, conforme art. 255 da LC 214/2025).',
  NULL,'Não deverá ser inserido neste campo o valor proporcional do coproprietário.',
  'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gLoc_vDescIncondTot','2.6 Bens Imóveis','vDescIncondTot','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gLocacao/','gLocacao','E','N','0-1','1-15V2',
  'Valor total do Desconto Incondicionado na operação de locação, cessão onerosa ou arrendamento de bens imóveis.',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gLoc_vDescCondTot','2.6 Bens Imóveis','vDescCondTot','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gLocacao/','gLocacao','E','N','0-1','1-15V2',
  'Valor total do Desconto Condicionado na operação de locação, cessão onerosa ou arrendamento de bens imóveis.',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gLoc_dVencOrig','2.6 Bens Imóveis','dVencOrig','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gLocacao/','gLocacao','E','D','0-1',NULL,
  'Data de vencimento original (AAAA-MM-DD) do aluguel, renda ou equivalente na operação de locação, cessão onerosa ou arrendamento de bens imóveis.',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gUnidImob','2.6 Bens Imóveis','gUnidImob','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/','imovel','G',NULL,'0-99',NULL,
  'Grupo de informações relativas às unidades imobiliárias objeto da operação.',
  NULL,'Até 99 registros; permite emissão de uma única NFS-e para 2 ou mais unidades no mesmo contexto.',
  'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gUnidImob_inscImobFisc','2.6 Bens Imóveis','inscImobFisc','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/','gUnidImob','E','C','0-1','1-30',
  'Inscrição imobiliária fiscal (código fornecido pela prefeitura para identificação da obra ou para fins de recolhimento de IPTU).',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gUnidImob_cCIB','2.6 Bens Imóveis','cCIB','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/','gUnidImob','CE','C','1-1','8',
  'Código do Cadastro Imobiliário Brasileiro - CIB.',
  NULL,NULL,'Seção 2.6. Escolha (choice) com inscImobFisc.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gUnidImob_end','2.6 Bens Imóveis','end','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/','gUnidImob','CG',NULL,'1-1',NULL,
  'Grupo de informações do endereço do imóvel.',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gUnidImob_end_CEP','2.6 Bens Imóveis','CEP','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/end/','end','E','N','1-1','8',
  'Código numérico do Endereçamento Postal nacional (CEP) do endereço do imóvel.',
  NULL,'Informar os zeros não significativos.','Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gUnidImob_end_xLgr','2.6 Bens Imóveis','xLgr','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/end/','end','E','C','1-1','1-255',
  'Tipo e nome do logradouro do endereço do imóvel.',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gUnidImob_end_nro','2.6 Bens Imóveis','nro','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/end/','end','E','C','1-1','1-60',
  'Número no logradouro do endereço do imóvel.',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gUnidImob_end_xCpl','2.6 Bens Imóveis','xCpl','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/end/','end','E','C','0-1','1-156',
  'Complemento do endereço do imóvel.',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gUnidImob_end_xBairro','2.6 Bens Imóveis','xBairro','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/end/','end','E','C','1-1','1-60',
  'Bairro do endereço do imóvel.',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gAjusteBCLocImoveis','2.6 Bens Imóveis','gAjusteBCLocImoveis','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/','gUnidImob','G',NULL,'0-1000',NULL,
  'Grupo de informações relativas a valores de ajuste (dedução/redução) da base de cálculo do IBS e da CBS referentes às operações de locação, cessão onerosa ou arrendamento de bens imóveis.',
  NULL,NULL,'Seção 2.6. Compõe o campo vCalcAjusteBCLocImoveis na NFS-e.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gAjLoc_tpAjusteBCLocImoveis','2.6 Bens Imóveis','tpAjusteBCLocImoveis','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/gAjusteBCLocImoveis/','gAjusteBCLocImoveis','E','N','1-1','2',
  'Tipo de parcela não integrante da base de cálculo do IBS e da CBS.',
  jsonb_build_object(
    '01','Tributos inclusos no aluguel ou equivalente (Ex.: IPTU, Contribuição de melhoria) - apenas para NBS 1.1002.10.00 ou 1.1002.20.00',
    '02','Emolumento incluso no aluguel ou equivalente - apenas para NBS 1.1002.10.00 ou 1.1002.20.00',
    '03','Condomínio incluso no aluguel ou equivalente - apenas para NBS 1.1002.10.00 ou 1.1002.20.00',
    '04','Redutor Social - apenas para NBS 1.1002.10.00',
    '99','Outras parcelas inclusas no aluguel ou equivalente'),
  NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gAjLoc_xTpAjusteBCLocImoveis','2.6 Bens Imóveis','xTpAjusteBCLocImoveis','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/gAjusteBCLocImoveis/','gAjusteBCLocImoveis','E','C','0-1','0-150',
  'Descrição do tipo de parcela não integrante da base de cálculo do IBS e da CBS quando a opção for 99 (Outras parcelas).',
  NULL,'Informar quando tpAjusteBCLocImoveis = 99.','Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gAjLoc_vAjusteBCLocImoveis','2.6 Bens Imóveis','vAjusteBCLocImoveis','NFSe/infNFSe/DPS/infDPS/IBSCBS/imovel/gUnidImob/gAjusteBCLocImoveis/','gAjusteBCLocImoveis','E','N','1-1','1-15V2',
  'Valor monetário usado para redução na base de cálculo do IBS e da CBS da NFS-e emitida (R$). Informar o valor total da parcela não inclusa na base de cálculo (IPTU, Condomínio, Redutor social, etc.), não devendo ser inserido o valor proporcional do coproprietário.',
  NULL,NULL,'Seção 2.6.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

-- ── Seção 2.7 — Alteração do nome do grupo "gLocBensMoveis" para "bensMoveis" (PDF pág. 12) ───────────
 ('bensMoveis','2.7 Bens Móveis','bensMoveis','NFSe/infNFSe/DPS/infDPS/IBSCBS/','IBSCBS','G',NULL,'0-1000',NULL,
  'Grupo de informações relativas aos bens móveis objetos de locação.',
  NULL,NULL,'Seção 2.7. Padroniza o nome (antes "gLocBensMoveis"); passou a permitir até 1.000 registros.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
