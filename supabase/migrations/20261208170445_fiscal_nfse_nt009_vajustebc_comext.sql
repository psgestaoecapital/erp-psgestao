-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.13 — Criação do campo "vAjusteBCIBSCBSComExt" (ajuste da BC de IBS/CBS no comércio exterior).
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.13, pág. 17). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Novo campo "vAjusteBCIBSCBSComExt" para ajustes positivos ou negativos aplicáveis EXCLUSIVAMENTE à BC do
-- IBS e da CBS em operações de comércio exterior, SEM alterar o valor do serviço (vServ). Hipóteses:
--   a) divergência de taxa de conversão de moeda estrangeira (PTAX x regra municipal);
--   b) fator de redução na importação de serviços financeiros tributados por margem;
--   c) parcela excedente ao valor de mercado em operações entre partes relacionadas.
-- A fórmula de vBC do IBS/CBS passa a somar (vAjusteBCIBSCBSComExt) — registrada na observação deste código.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA 1 linha ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045). Fórmula como referência textual do leiaute.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02 (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; o código 'vAjusteBCIBSCBSComExt' não existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('vAjusteBCIBSCBSComExt','2.13 vAjusteBCIBSCBSComExt','vAjusteBCIBSCBSComExt','NFSe/infNFSe/DPS/infDPS/valores/vAjusteBC/','vAjusteBC','E','N','0-1','1-15V2',
  'Valor monetário padrão para ajuste dos valores de base de cálculo do IBS/CBS nos casos de Comércio Exterior.',
  NULL,
  'Ajuste exclusivo da BC de IBS/CBS no comércio exterior (não altera vServ). Pode ser positivo (BC de IBS/CBS maior que o valor convertido na NFS-e) ou negativo (menor). Hipóteses: (a) divergência de taxa de conversão de moeda (PTAX x regra municipal); (b) fator de redução na importação de serviços financeiros por margem; (c) parcela excedente ao valor de mercado entre partes relacionadas.',
  'Seção 2.13. Fórmula revista de vBC IBS/CBS: vBC = vServ - descIncond - (vCalcAjusteBCIBSCBS ou vCalcAjusteBCLocImoveis) - vISSQN + (vAjusteBCIBSCBSComExt) - vPIS - vCOFINS (até 2026); a partir de 2027 até 2032 sem vPIS/vCOFINS.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
