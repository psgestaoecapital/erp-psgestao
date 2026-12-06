-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.1 — CNPJ Alfanumérico (todos os campos "CNPJ" mudam de tipo numérico (N) para caractere (C)).
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.1, pág. 3). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- O novo formato alfanumérico do CNPJ (Cadastro Nacional de Pessoas Jurídicas), a ser implementado a partir de
-- julho de 2026, muda TODOS os campos "CNPJ" do leiaute de tipo numérico (N) para caractere (C), mantendo 14
-- posições. Esta linha é a NOTA/REGRA transversal da seção 2.1 (não é um campo novo).
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA uma linha de regra ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; regra transversal fechada (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; o código 'cnpj_alfanumerico' não existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('cnpj_alfanumerico','2.1 CNPJ Alfanumérico','CNPJ','NFSe/ (todos os campos CNPJ)',NULL,'E','C','-','14',
  'Regra transversal: todos os campos "CNPJ" do leiaute passam de tipo numérico (N) para caractere (C), para contemplar o CNPJ alfanumérico (14 posições), implementado a partir de julho de 2026.',
  NULL,
  'Aplicar tipo caractere (C) e validação alfanumérica a TODOS os campos CNPJ do leiaute NFS-e (emitente, tomador, intermediário, fornecedor, representante, recebedor etc.), mantendo 14 posições.',
  'Seção 2.1. Nota/regra transversal (não é um campo novo). Os campos CNPJ específicos já inseridos neste catálogo adotam tipo_dado=C.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
