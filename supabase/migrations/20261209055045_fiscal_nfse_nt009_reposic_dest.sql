-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.11 — Reposicionamento do campo "indDest" e do grupo "dest" para o grupo "infDPS".
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.11, págs. 14-15). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- O campo indicador do destinatário ("indDest") e o grupo de informações do destinatário ("dest")
-- passam para a RAIZ do grupo infDPS, logo após o grupo do tomador/adquirente ("toma"), adequando o
-- layout à lógica de "Pessoas" participantes da NFS-e. A estrutura interna do grupo "dest" é mantida.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA as entradas de leiaute ao catálogo
-- nacional public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; regras fechadas (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; os códigos 'indDest' e 'dest_infDPS' não existem (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('indDest','2.11 Reposicionamento dest','indDest','NFSe/infNFSe/DPS/infDPS/','infDPS','E','N','1-1','1',
  'Indicador a respeito do destinatário dos serviços (reposicionado para a raiz do infDPS, logo após "toma").',
  '{"0":"o destinatário é o próprio tomador/adquirente identificado na NFS-e (tomador=adquirente=destinatário)","1":"o destinatário não é o próprio adquirente (outra pessoa física/jurídica ou estabelecimento diferente do tomador: tomador=adquirente≠destinatário)"}'::jsonb,
  'Reposicionamento: o campo "indDest" passa de sua posição anterior para NFSe/infNFSe/DPS/infDPS/ (raiz da DPS), logo após o grupo "toma".',
  'Seção 2.11. Campo preexistente apenas reposicionado; domínio mantido.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('dest_infDPS','2.11 Reposicionamento dest','dest','NFSe/infNFSe/DPS/infDPS/','infDPS','G',NULL,'0-1',NULL,
  'Grupo de informações relativas ao Destinatário dos serviços, reposicionado para a raiz do infDPS (após "toma").',
  NULL,
  'Reposicionamento do grupo "dest" para NFSe/infNFSe/DPS/infDPS/. A estrutura interna é mantida: identificação (CNPJ 14 / CPF 11 / NIF 40 + cNaoNIF {0 não informado na nota de origem, 1 dispensado, 2 não exigência}), xNome (1-150); grupo "end" com endNac (cMun IBGE 7, CEP 8) OU endExt (cPais ISO, cEndPost 1-11, xCidade 1-60, xEstProvReg 1-60), além de xLgr (1-255), nro (1-60), xCpl (0-1, 1-156), xBairro (1-60); fone (0-1, 6-20) e email (0-1, 1-80).',
  'Seção 2.11. Grupo preexistente apenas reposicionado; subcampos inalterados.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
