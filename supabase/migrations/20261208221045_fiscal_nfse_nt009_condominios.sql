-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.15 — Inserção do grupo de informações relativas às operações de condomínios ("condominios").
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.15, págs. 19-20). RD-107.
-- Fundamento: art. 26, § 2º, inciso I, da LC 214/2025; NT SE/CGNFS-e nº 005 e nº 007 (tópico 3.a).
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- Novo código 99.05.01 (Operações Condominiais) na tabela de classificação de operações e novo grupo
-- "condominios" para discriminar os rateios de despesas condominiais por tipos de cobrança.
-- O subgrupo gDesconto das operações de condomínios já foi tratado na seção 2.19 (gDesconto) — não é duplicado aqui.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA as entradas de leiaute ao catálogo
-- nacional public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; regras fechadas (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; os códigos abaixo não existem (sem colisão de PK):
--     'cTribNac_990501','condominios','condominios_dVencOrig','gCobranca','tpCobranca','xTpCobranca',
--     'vCobranca','gDetCobranca','tpDetCobranca','xTpDetCobranca','vDetCobranca','condominios_valores_regra'.
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('cTribNac_990501','2.15 Condomínios','cTribNac','NFSe/infNFSe/DPS/infDPS/serv/cServ/','cServ','E','C','1-1','6',
  'Código de tributação nacional 99.05.01 - Operações Condominiais.',
  '{"99.05.01":"Operações Condominiais (taxas e demais valores cobrados pelo condomínio edilício, desde que não caracterizem operações enquadradas em outros códigos de tributação nacional da NFS-e)"}',
  'Código NOVO na tabela de classificação de operações da NFS-e (fatos geradores do IBS/CBS, mas não do ISSQN). Emissão exclusiva pelos emissores públicos nacionais e demais pessoas jurídicas autorizadas (NT SE/CGNFS-e nº 007, tópico 3.a).',
  'Seção 2.15. Novo código de operação para rateios condominiais (art. 26, §2º, I, LC 214/2025).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('condominios','2.15 Condomínios','condominios','NFSe/infNFSe/DPS/infDPS/IBSCBS/','IBSCBS','G',NULL,'0-1',NULL,
  'Grupo de informações relativas às operações de condomínios.',
  NULL,NULL,
  'Seção 2.15. Grupo novo em IBSCBS.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('condominios_dVencOrig','2.15 Condomínios','dVencOrig','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/','condominios','E','D','1-1',NULL,
  'Data de vencimento original (AAAA-MM-DD) das taxas e demais valores condominiais cobrados do condômino.',
  NULL,NULL,
  'Seção 2.15. Campo novo no grupo condominios.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('gCobranca','2.15 Condomínios','gCobranca','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/','condominios','G',NULL,'1-20',NULL,
  'Grupo de informações das cobranças das taxas e demais valores condominiais cobrados do condômino.',
  NULL,NULL,
  'Seção 2.15. Grupo novo (1 a 20 ocorrências).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('tpCobranca','2.15 Condomínios','tpCobranca','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gCobranca/','gCobranca','E','N','1-1','2',
  'Tipo da cobrança condominial.',
  '{"01":"Condomínio Ordinário","02":"Condomínio Privativo","03":"Fundo de Promoção e Propaganda (FPP)","04":"Impostos e Taxas","05":"Fundo de Reserva","99":"Outra Cobrança"}',
  NULL,
  'Seção 2.15. Campo novo no grupo gCobranca.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('xTpCobranca','2.15 Condomínios','xTpCobranca','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gCobranca/','gCobranca','E','C','0-1','1-150',
  'Descrição do tipo da cobrança.',
  NULL,NULL,
  'Seção 2.15. Campo novo no grupo gCobranca.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vCobranca','2.15 Condomínios','vCobranca','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gCobranca/','gCobranca','E','N','1-1','1-15V2',
  'Valor da cobrança em R$.',
  NULL,NULL,
  'Seção 2.15. Campo novo no grupo gCobranca. Para o subitem 99.05, vServ = soma dos vCobranca.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('gDetCobranca','2.15 Condomínios','gDetCobranca','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gCobranca/','gCobranca','G',NULL,'0-20',NULL,
  'Grupo de informações relativas ao detalhamento das cobranças.',
  NULL,NULL,
  'Seção 2.15. Grupo novo (0 a 20 ocorrências).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('tpDetCobranca','2.15 Condomínios','tpDetCobranca','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gCobranca/gDetCobranca/','gDetCobranca','E','N','1-1','3',
  'Tipo do detalhamento da cobrança condominial.',
  '{"001":"Cond. Comum CRD","002":"Cond. Comum M2","003":"Cond. Comum Fixo","004":"Cond. Comum Fração","005":"Cond. Comum Percentual","006":"Condomínio CMM","007":"Energia Elétrica","008":"Água","009":"Ar Condicionado","010":"Telefone","011":"Internet","012":"Controle de Pragas","013":"Exaustão","014":"Gás","015":"IPTU","016":"Taxa Área","017":"Manutenção","018":"Multa","019":"Seguro","020":"Taxa Bombeiro","021":"Taxa Administração","022":"Taxa Foro","023":"Limpeza","024":"Taxa de Lixo","025":"Tapume","026":"Instalação Alarme","027":"Segurança","028":"Fundo de Promoção e Propaganda","029":"Análise de Projeto","030":"Fundo de Reserva","031":"Laudos e Vistorias","032":"Detecção de Fumaça","033":"Reanálise de Projeto","034":"Taxa Extra","035":"Área Vaga","036":"Condomínio Irrecuperável","999":"Outro"}',
  NULL,
  'Seção 2.15. Campo novo no grupo gDetCobranca.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('xTpDetCobranca','2.15 Condomínios','xTpDetCobranca','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gCobranca/gDetCobranca/','gDetCobranca','E','C','0-1','1-150',
  'Descrição do tipo de detalhamento da cobrança.',
  NULL,NULL,
  'Seção 2.15. Campo novo no grupo gDetCobranca.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vDetCobranca','2.15 Condomínios','vDetCobranca','NFSe/infNFSe/DPS/infDPS/IBSCBS/condominios/gCobranca/gDetCobranca/','gDetCobranca','E','N','1-1','1-15V2',
  'Valor detalhado da cobrança em R$ que irá compor vCobranca.',
  NULL,NULL,
  'Seção 2.15. Campo novo no grupo gDetCobranca.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('condominios_valores_regra','2.15 Condomínios','condominiosValores','NFSe/infNFSe/DPS/infDPS/valores/','valores','E','N','-','-',
  'Ajuste das fórmulas de vServ/vDescIncond/vDescCond para operações de condomínios (99.05) e locações equiparadas (99.03), e obrigatoriedade do grupo imovel.',
  NULL,
  'Para o subitem 99.03 (locações e equiparados): vServ = pCopropriedade x vTotOper; vDescIncond = pCopropriedade x vDescIncondTot; vDescCond = pCopropriedade x vDescCondTot. Para o subitem 99.05 (condomínios): vServ = soma de vCobranca; vDescIncond = soma de vDesconto do tipo 1 (Incondicionado); vDescCond = soma de vDesconto do tipo 2 (Condicionado). Incluída a obrigatoriedade do grupo "imovel" quando o serviço for relacionado a operações de condomínios.',
  'Seção 2.15. Regra de negócio (sem campo novo); registrada como parâmetro de leiaute.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
