-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.10 — Regras de validação dos endereços do Tomador/Adquirente e do Destinatário e
--   repercussão na definição do local de incidência do ISSQN no código de tributação nacional 17.05.
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.10, págs. 13-14). RD-107.
-- Fundamento: art. 11 da LC 214/2025; art. 12 Resolução CGIBS nº 6/2026; art. 12 Decreto nº 12.955/2026;
--   subitem 17.05 da lista anexa à LC 116/2003.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Mudança de REGRAS DE NEGÓCIO (não há campo novo): validação cadastral dos endereços e definição do
-- local de incidência do ISSQN para o subitem 17.05 (fornecimento de mão de obra).
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA a regra ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; regra fechada (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; o código 'validacao_end_1705_regra_nt009' não existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('validacao_end_1705_regra_nt009','2.10 Validação de endereços','endValidacao',
  'NFSe/infNFSe/DPS/infDPS/','infDPS','E','N','-','-',
  'Regras de validação dos endereços do Tomador/Adquirente e do Destinatário e definição do local de incidência do ISSQN para o subitem 17.05 (fornecimento de mão de obra).',
  NULL,
  '1) Validação cadastral (todas as operações/subitens): a DPS (ou a NFS-e nos compartilhamentos municipais) deve ser REJEITADA quando o código IBGE do município informado divergir do constante no cadastro CNPJ/CPF do Tomador/Adquirente e/ou do Destinatário. 2) Local de incidência do ISSQN no subitem 17.05: (2.1) usa-se o município do endereço do TOMADOR/ADQUIRENTE quando o Destinatário não for informado, OU quando identificado por CNPJ com raiz (8 primeiros dígitos) diferente da raiz do CNPJ do Tomador, OU por CPF diferente do CPF do Tomador; (2.2) usa-se o município do endereço do DESTINATÁRIO quando identificado por CNPJ com raiz igual à do Tomador, OU por CPF igual ao do Tomador. 3) EXCEÇÃO (só subitem 17.05, hipóteses do item 2.2): é permitida ao emitente a alteração do endereço do Destinatário; nesse caso NÃO rejeitar por divergência entre o IBGE informado e o do cadastro do Destinatário.',
  'Seção 2.10. Mudança de REGRA de negócio (sem campo novo); registrada como parâmetro de leiaute. Contempla operações com entes governamentais (estabelecimento central contrata; outro estabelecimento usufrui).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
