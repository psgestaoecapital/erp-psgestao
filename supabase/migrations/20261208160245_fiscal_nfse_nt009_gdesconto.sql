-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.19 — Reordenação dos campos "xTpDesconto" e "vDesconto" do grupo "gDesconto" (condomínios).
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.19, pág. 24). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Registra o grupo "gDesconto" (descontos concedidos nas taxas e demais valores condominiais cobrados do
-- condômino) com a nova ORDEM sequencial dos campos: tpDesconto, xTpDesconto, vDesconto.
-- Caminho NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gDesconto/.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linhas ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada de domínio/caminho cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; domínio de tpDesconto fechado no PDF (a_confirmar=false).
--   A coluna 'ordem' da ordenação sequencial é documentada na observação de cada campo.
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; nenhum dos códigos abaixo existe (sem colisão de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('condominios_gDesconto','2.19 gDesconto','gDesconto','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/','condominios','G',NULL,'0-10',NULL,
  'Grupo de informações dos descontos concedidos nas taxas e demais valores condominiais cobrados do condômino.',
  NULL,NULL,'Seção 2.19.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gDesconto_tpDesconto','2.19 gDesconto','tpDesconto','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gDesconto/','gDesconto','E','N','1-1','1',
  'Tipo do desconto concedido pelo condomínio.',
  jsonb_build_object('1','Desconto Incondicionado','2','Desconto Condicionado'),
  NULL,'Seção 2.19. Ordem 1 do grupo.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gDesconto_xTpDesconto','2.19 gDesconto','xTpDesconto','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gDesconto/','gDesconto','E','C','1-1','1-150',
  'Descrição do tipo de desconto aplicado pelo condomínio.',
  NULL,NULL,'Seção 2.19. Reordenado: ordem 2 do grupo (após tpDesconto, antes de vDesconto).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),
 ('gDesconto_vDesconto','2.19 gDesconto','vDesconto','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gDesconto/','gDesconto','E','N','1-1','1-15V2',
  'Valor do desconto em R$.',
  NULL,NULL,'Seção 2.19. Reordenado: ordem 3 do grupo (último campo).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
