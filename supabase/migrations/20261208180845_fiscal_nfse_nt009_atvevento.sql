-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.14 — Atualizações no grupo de informações relativas às atividades de eventos ("atvEvento").
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.14, pág. 18). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Inclusão do campo "cMun" no grupo "atvEvento" para informar o local do evento quando diverso do local
-- da prestação ("cLocPrestacao"), exclusivamente nos subitens 12.13 e 17.10 do cTribNac (local de
-- incidência do IBS/CBS é o do evento). Passa a exigir o grupo "atvEvento" para o subitem 17.10.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA as entradas de leiaute ao catálogo
-- nacional public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; regras fechadas (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; 'atvEvento_cMun' e 'atvEvento_17_10_obrig_regra' não existem (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('atvEvento_cMun','2.14 atvEvento','cMun','NFSe/infNFSe/DPS/infDPS/serv/atvEvento/','atvEvento','E','N','0-1','7',
  'Código do município da localidade do Evento (Tabela do IBGE).',
  NULL,
  'Campo NOVO no grupo atvEvento. Informar EXCLUSIVAMENTE nos subitens 12.13 e 17.10 do cTribNac, quando o local do evento for diverso do local da prestação (cLocPrestacao), pois o local de incidência do IBS/CBS desses serviços é o local do evento. Nos demais casos, o local do evento é o próprio local da prestação e o campo não é necessário.',
  'Seção 2.14. Campo novo no grupo atvEvento.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('atvEvento_17_10_obrig_regra','2.14 atvEvento','atvEventoObrig','NFSe/infNFSe/DPS/infDPS/serv/atvEvento/','atvEvento','E','N','-','-',
  'Regra de obrigatoriedade do grupo atvEvento para o subitem 17.10.',
  NULL,
  'Por força da inclusão do cMun no grupo atvEvento, passa-se a EXIGIR a informação do grupo "atvEvento" para serviços/operações do subitem 17.10. As regras de negócio de obrigatoriedade do grupo atvEvento foram atualizadas.',
  'Seção 2.14. Regra de negócio (sem campo novo); registrada como parâmetro de leiaute.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
