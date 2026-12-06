-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.4 — Evoluções para o Simples Nacional (destaque de IBS/CBS apurados pelo Simples Nacional).
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS-V1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.4, págs. 8-10). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP até 01/01/2027 (prazo_erp).
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800, item 1 "NFS-e Nacional NT 009 v1.02"):
-- A seção 2.4 cria/evolui os campos que permitem o correto destaque de alíquotas e valores de IBS/CBS
-- quando esses tributos são apurados pelo Simples Nacional (LC 123/2006 e LC 214/2025).
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA as entradas de leiaute ao catálogo
-- nacional public.fiscal_nfse_rtc_leiaute (criado por 20261208141045) — nada cravado no código.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02; regras fechadas (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; nenhum dos códigos abaixo existe (sem colisão de PK).
--     SELECT codigo FROM public.fiscal_nfse_rtc_leiaute
--       WHERE codigo IN ('opSimpNac','regApIBSCBSSN','cAtvSN','vReceitaBrutaSN',
--                        'gTribSN','pIBSSN','vIBSSN','pCBSSN','vCBSSN'); -> 0 linhas.
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('opSimpNac','2.4 Simples Nacional','opSimpNac','NFSe/infNFSe/DPS/infDPS/prest/regTrib/','regTrib','E','N','1-1','1',
  'Situação do prestador perante o Simples Nacional.',
  '1 - Não Optante; 2 - Optante - Microempreendedor Individual (MEI); 3 - Optante - Microempresa ou Empresa de Pequeno Porte (ME/EPP); 4 - Optante Pendente',
  'Atualização do domínio: inclusão da opção "4 - Optante Pendente" para a situação em que a opção pelo Simples Nacional está pendente de regularização/julgamento.',
  'Seção 2.4. Campo preexistente com domínio ampliado (nova opção 4).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('regApIBSCBSSN','2.4 Simples Nacional','regApIBSCBSSN','NFSe/infNFSe/DPS/infDPS/prest/regTrib/','regTrib','E','N','0-1','1',
  'Regime de Apuração Tributária do IBS e da CBS para o prestador optante pelo Simples Nacional ou com opção pendente.',
  '1 - IBS e CBS apurados pelo SN; 2 - CBS apurada pelo SN e IBS apurado pelo regime regular; 3 - IBS e CBS apurados pelo regime regular',
  'Campo NOVO. Indica como o IBS/CBS do prestador optante (ou pendente) é apurado.',
  'Seção 2.4. Campo novo na DPS.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('cAtvSN','2.4 Simples Nacional','cAtvSN','NFSe/infNFSe/DPS/infDPS/serv/cServ/','cServ','E','N','0-1','2',
  'Código da atividade do Simples Nacional, conforme a Lei Complementar nº 123/2006.',
  '7 - Serviços/cessão com ISS, tributados exclusivamente pelo Anexo III; 8 - Serviços contábeis com ISS fixo em guia do Município - Anexo III; 9 - Serviços sujeitos ao Fator "R" - Anexo III ou V; 10 - Transporte municipal de passageiros (subitem 16.01 LC 116/2003) - Anexo III; 11 - Locação de bens móveis e operações sem incidência de ISS - Anexo III; 12 - Construção civil (subitens 7.02 e 7.05 LC 116/2003) - Anexo III; 13 - Construção civil (subitens 7.02 e 7.05 LC 116/2003) - Anexo IV; 14 - Prestação de serviços - Anexo IV; 90 - Operações não tributadas',
  'Campo NOVO. Mantida a numeração ordinal da LC 123/2006, usando apenas os códigos aplicáveis às operações abrangidas pela NFS-e. Obrigatoriedade/validação BICONDICIONAL com o enquadramento do prestador (a primeira informação só é válida se a segunda também for, e vice-versa).',
  'Seção 2.4. Campo novo no grupo serv/cServ.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vReceitaBrutaSN','2.4 Simples Nacional','vReceitaBrutaSN','NFSe/infNFSe/IBSCBS/valores/','valores','E','N','0-1','1-15V2',
  'Valor da Receita Bruta para os optantes do Simples Nacional; base para a apuração dos tributos abarcados por este regime.',
  NULL,
  'vReceitaBrutaSN = vServ - descIncond - vCalcAjusteBCIBSCBS - vCalcAjusteBCISSQN (a última parcela apenas quando o valor calculado se referir à soma a partir de docAjusteBC/tpAjusteBC = "9 - Profissional parceiro"). Segregação Receita Interna/Externa pelo indicador tpRBSN do cClassTrib informado: 1 - RB interna; 2 - RB interna sem cálculo de IBS/CBS; 3 - RB exportação direta; 4 - RB exportação indireta; 5 - RB mercado interno e exportação (50/50); 0 - não é receita bruta; 9 - fornecimento incompatível com SN. Se tpRBSN = 0, então vReceitaBrutaSN = 0.',
  'Seção 2.4. Campo novo na NFS-e. Deduzir da receita bruta os valores informados pelo salão quando tpAjusteBC = 9 (Profissional parceiro).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('gTribSN','2.4 Simples Nacional','gTribSN','NFSe/infNFSe/IBSCBS/totCIBS/','totCIBS','G',NULL,'0-1',NULL,
  'Grupo de informações da composição do valor do IBS e da CBS para os optantes do Simples Nacional com regime de apuração da CBS e/ou do IBS por esse regime.',
  NULL,
  'Campo NOVO. Em razão da criação deste grupo, deixaram de ser obrigatórios (mudança de ocorrência) na NFS-e os campos/grupos: vIBSTot, gIBSUFTot, gIBSMunTot, pCredPresCBS, vCredPresCBS e vCBS.',
  'Seção 2.4. Grupo novo em IBSCBS/totCIBS.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('pIBSSN','2.4 Simples Nacional','pIBSSN','NFSe/infNFSe/IBSCBS/totCIBS/gTribSN/','gTribSN','E','N','0-1','1-2V2',
  'Alíquota do IBS Total calculada apenas para os optantes do Simples Nacional.',
  NULL,NULL,
  'Seção 2.4. Campo novo no grupo gTribSN.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vIBSSN','2.4 Simples Nacional','vIBSSN','NFSe/infNFSe/IBSCBS/totCIBS/gTribSN/','gTribSN','E','N','0-1','1-15V2',
  'Valor do IBS para os optantes do Simples Nacional.',
  NULL,
  'Regras de negócio ajustadas para atender à segregação entre Receita Interna e Externa (em linha com vReceitaBrutaSN/tpRBSN).',
  'Seção 2.4. Campo novo no grupo gTribSN.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('pCBSSN','2.4 Simples Nacional','pCBSSN','NFSe/infNFSe/IBSCBS/totCIBS/gTribSN/','gTribSN','E','N','1-1','1-2V2',
  'Alíquota da CBS apenas para os optantes do Simples Nacional.',
  NULL,NULL,
  'Seção 2.4. Campo novo no grupo gTribSN.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vCBSSN','2.4 Simples Nacional','vCBSSN','NFSe/infNFSe/IBSCBS/totCIBS/gTribSN/','gTribSN','E','N','1-1','1-15V2',
  'Valor da CBS para os optantes do Simples Nacional.',
  NULL,
  'Regras de negócio ajustadas para atender à segregação entre Receita Interna e Externa (em linha com vReceitaBrutaSN/tpRBSN).',
  'Seção 2.4. Campo novo no grupo gTribSN.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
