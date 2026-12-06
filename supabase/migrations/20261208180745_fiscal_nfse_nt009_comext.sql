-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.12 — Novos campos e atualizações do grupo "comExt" (transações com residentes/domiciliados no exterior).
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.12, págs. 15-16). RD-107.
-- Fundamento: Resolução CGIBS nº 6/2026; Decreto nº 12.955/2026 (art. 74, §1º).
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Criação dos campos nFatura/vFatura/nContCambio; atualização do domínio de mdPrestacao (+5 Consumo
-- concomitante); validação de tpMoeda pela tabela do BCB; renomeação nDI->nDUIMP e nRE->nDUE; e, a
-- partir de 01/01/2027, domínio "Desconhecido" não admitido no compartilhamento ao ADN.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA as entradas de leiaute ao catálogo
-- nacional public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; regras fechadas (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; os códigos abaixo não existem (sem colisão de PK):
--     'comExt_nt009','mdPrestacao','tpMoeda','nFatura','vFatura','nContCambio','nDUIMP','nDUE','comExt_adn_2027_regra'.
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('comExt_nt009','2.12 comExt','comExt','NFSe/infNFSe/DPS/infDPS/serv/','serv','G',NULL,'0-1',NULL,
  'Grupo de informações sobre transações entre residentes/domiciliados no Brasil com residentes/domiciliados no exterior.',
  NULL,
  'Grupo atualizado pela NT 009 v1.02: novos campos nFatura, vFatura e nContCambio; atualização do domínio de mdPrestacao; validação de tpMoeda; renomeação de nDI->nDUIMP e nRE->nDUE.',
  'Seção 2.12. Entrada de grupo para ancorar as mudanças abaixo.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('mdPrestacao','2.12 comExt','mdPrestacao','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','1-1','1',
  'Modo de Prestação da operação de comércio exterior.',
  '0 - Desconhecido (tipo não informado na nota de origem); 1 - Transfronteiriço; 2 - Consumo no Brasil; 3 - Movimento Temporário de Pessoas Físicas; 4 - Consumo no Exterior; 5 - Consumo concomitante no território nacional e exterior',
  'Domínio ampliado com "5 - Consumo concomitante no território nacional e exterior". Nesse caso: na IMPORTAÇÃO informar em vServ apenas a parcela consumida no país; na EXPORTAÇÃO informar em vServ apenas a parcela exportada (emitir outra NFS-e para a parcela consumida no país, que não é exportação).',
  'Seção 2.12. Campo preexistente com domínio ampliado (nova opção 5).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('tpMoeda','2.12 comExt','tpMoeda','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','1-1','3',
  'Identifica a moeda da transação comercial (código da moeda).',
  NULL,
  'Passa a ter VALIDAÇÃO das informações inseridas conforme a tabela de moedas do Banco Central do Brasil.',
  'Seção 2.12. Campo preexistente; inclusão de validação por tabela de moedas do BCB.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('nFatura','2.12 comExt','nFatura','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','0-1','1-20',
  'Número da identificação da fatura de serviços ou do documento que comprove a transação de comércio exterior.',
  NULL,
  'Campo NOVO. Fundamento: Decreto nº 12.955/2026, art. 74, §1º.',
  'Seção 2.12. Campo novo no grupo comExt.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vFatura','2.12 comExt','vFatura','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','0-1','1-15V2',
  'Valor total da fatura de serviços ou do documento que comprove a transação, expresso na moeda identificada em tpMoeda.',
  NULL,
  'Campo NOVO. Fundamento: Decreto nº 12.955/2026, art. 74, §1º.',
  'Seção 2.12. Campo novo no grupo comExt.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('nContCambio','2.12 comExt','nContCambio','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','0-1','1-20',
  'Número da identificação do contrato de câmbio ou do documento que comprove o pagamento da operação.',
  NULL,
  'Campo NOVO. Fundamento: Decreto nº 12.955/2026, art. 74, §1º.',
  'Seção 2.12. Campo novo no grupo comExt.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('nDUIMP','2.12 comExt','nDUIMP','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','C','0-1','15',
  'Número da Declaração Única de Importação (DUIMP).',
  NULL,
  'Renomeação do campo "nDI" para "nDUIMP", atualizando a terminologia das declarações de comércio exterior.',
  'Seção 2.12. Campo renomeado (antes nDI).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('nDUE','2.12 comExt','nDUE','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','C','0-1','14',
  'Número da Declaração Única de Exportação (DU-E).',
  NULL,
  'Renomeação do campo "nRE" para "nDUE", atualizando a terminologia das declarações de comércio exterior.',
  'Seção 2.12. Campo renomeado (antes nRE).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('comExt_adn_2027_regra','2.12 comExt','comExtADN','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','-','-',
  'Regra de qualidade de dados no compartilhamento ao Ambiente de Dados Nacional (ADN) a partir de 01/01/2027.',
  NULL,
  'A partir de 01/01/2027, o domínio "Desconhecido (tipo não informado na nota de origem)" de campos do grupo comExt (ex.: mdPrestacao, vincPrest) NÃO será admitido nas NFS-e compartilhadas pelos municípios ao ADN. Toda informação compartilhada deve conter valor válido dentre os domínios definidos para o campo, conforme o layout vigente.',
  'Seção 2.12. Regra de negócio (sem campo novo); registrada como parâmetro de leiaute.',
  DATE '2027-01-01',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
