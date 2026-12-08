-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.17 — Alteração na formação do identificador ("id") da NFS-e.
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.17, pág. 23). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- O identificador "id" da NFS-e passa a incluir, na concatenação, a Série da DPS; o código aleatório passa de
-- 9 posições numéricas para 4 posições alfanuméricas. Tamanho total do id = 53 posições.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linha ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — a fórmula de formação fica documentada em 'regra'.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02. O "id" é o atributo identificador do elemento infNFSe
-- (representado como campo E de tipo caractere C por ser alfanumérico); a fórmula de 53 posições está em 'regra'.
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; o código 'id_infNFSe' não existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('id_infNFSe','2.17 id','id','NFSe/infNFSe/','infNFSe','E','C','1-1','53',
  'Identificador ("id"/chave) da NFS-e, precedido do literal ''ID''.',
  NULL,
  'Formação de 53 posições: "NFS" + Cód.Mun.(7) + Amb.Ger.(1) + Tipo de Inscrição Federal(1) + Inscrição Federal(14, CPF completado com 000 à esquerda) + nNFSe(13) + AnoMes Emis.(4) + Série da DPS(5) + Cód.Aleat.(4) + DV(1).',
  'Seção 2.17. Inclusão da Série da DPS (NFSe/infNFSe/DPS/infDPS/serie) na concatenação; código aleatório passa de 9 posições numéricas para 4 posições alfanuméricas, reduzindo duplicidades em migração entre ambientes.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
