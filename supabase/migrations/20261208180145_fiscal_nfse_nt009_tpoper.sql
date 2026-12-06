-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.20 — Mudanças nas regras do campo Tipo de Operação ("tpOper").
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.20, pág. 24). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Ajuste nas regras de preenchimento do "tpOper" para adequá-las às hipóteses de tributação em regime de caixa
-- da CBS e do IBS (LC 214/2025). Operações de cessão onerosa e arrendamento de bem imóvel (art. 254, III) deixam
-- de ser abrangidas pelo campo; o tpOper passa a aplicar-se apenas aos serviços de administração e intermediação
-- de bens imóveis (art. 254, IV), em que o fato gerador do IBS/CBS ocorre em momento diverso do fato gerador do ISSQN.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA a regra ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; regra fechada (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; o código 'tpOper_regra_nt009' não existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('tpOper_regra_nt009','2.20 tpOper','tpOper','NFSe/infNFSe/DPS/infDPS/','infDPS','E','N','-','-',
  'Tipo de Operação (tpOper): mudança de regras de preenchimento para o regime de caixa da CBS e do IBS (LC 214/2025).',
  NULL,
  'Deixam de ser abrangidas pelo tpOper as operações de cessão onerosa e arrendamento de bem imóvel (art. 254, III, LC 214/2025). O campo passa a aplicar-se apenas aos serviços de administração e intermediação de bens imóveis (art. 254, IV), em que o fato gerador do IBS/CBS ocorre em momento diverso do fato gerador do ISSQN.',
  'Seção 2.20. Mudança de REGRA de negócio (não há campo novo); registrada como parâmetro de leiaute.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
