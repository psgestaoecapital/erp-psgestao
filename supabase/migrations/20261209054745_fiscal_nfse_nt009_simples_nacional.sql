-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.4 — Evoluções para o Simples Nacional (destaque de alíquotas/valores de IBS/CBS na NFS-e
-- quando apurados pelo Simples Nacional).
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS v1.04.00.
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.4, pág. 8-9). RD-107.
--
-- PRAZO (RD-107 — vigência × prazo_erp são distintos): a seção 2.4 (Simples Nacional) entra no
-- RELEASE 4 da NT 009, em PRODUÇÃO em 24/12/2026 (Release 4 = Simples e DANFSe), e NÃO nos releases
-- 1-3 de 07/12/2026 (ordem da caixa aud8claudeps, Eng. Chefe #db20d800 item 1 e #63101384 item 5).
-- Adequação do ERP (prazo_erp) até 01/01/2027.
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800 "NFS-e Nacional NT 009 v1.02"):
-- Para o correto destaque de IBS/CBS na NFS-e dos optantes/pendentes do Simples Nacional, a NT 009 v1.02:
--   Na DPS (prest/regTrib):
--     * amplia o domínio de "opSimpNac" com a opção "4 - Optante Pendente";
--     * cria "regApIBSCBSSN" (regime de apuração do IBS/CBS para o optante/pendente do SN);
--     * cria "cAtvSN" (código da atividade do SN conforme LC 123/2006), com validação BICONDICIONAL;
--   Na NFS-e (IBSCBS):
--     * cria "vReceitaBrutaSN" (base de apuração do SN), cuja fórmula depende do indicador "tpRBSN"
--       presente no cClassTrib informado (receita interna/externa; seção 2.16);
--     * cria o grupo "gTribSN" (pIBSSN/vIBSSN/pCBSSN/vCBSSN) com a composição de IBS/CBS do SN.
-- A criação de "gTribSN" tornou OPCIONAIS campos antes obrigatórios na NFS-e (vIBSTot, gIBSUFTot,
-- gIBSMunTot, pCredPresCBS, vCredPresCBS, vCBS) — registrado na observação de "gTribSN".
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): esta fatia apenas ACRESCENTA linhas ao catálogo
-- nacional public.fiscal_nfse_rtc_leiaute (criado por 20261208141045). Fórmulas e domínios como
-- referência textual do leiaute, consultados pela camada de emissão/validação (núcleo).
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02 publicado (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; nenhum dos 9 códigos abaixo existe (0 colisões de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na
--     criação em 20261208141045). Nenhuma DDL, nenhum dado de cliente.
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('opSimpNac','2.4 Simples Nacional','opSimpNac','NFSe/infNFSe/DPS/infDPS/prest/regTrib/','regTrib','E','N','1-1','1',
  'Situação do prestador perante o Simples Nacional.',
  '{"1":"Não Optante","2":"Optante - Microempreendedor Individual (MEI)","3":"Optante - Microempresa ou Empresa de Pequeno Porte (ME/EPP)","4":"Optante Pendente"}'::jsonb,
  'NT 009 v1.02 acrescenta a opção "4 - Optante Pendente" (opção pelo regime do Simples Nacional ainda pendente de regularização/julgamento).',
  'Domínio atualizado em relação às versões anteriores apenas pela inclusão do valor 4.',
  DATE '2026-12-24',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('regApIBSCBSSN','2.4 Simples Nacional','regApIBSCBSSN','NFSe/infNFSe/DPS/infDPS/prest/regTrib/','regTrib','E','N','0-1','1',
  'Regime de apuração tributária do IBS e da CBS para o prestador optante (ou com opção pendente) pelo Simples Nacional.',
  '{"1":"IBS e CBS apurados pelo SN","2":"CBS apurada pelo SN e IBS apurado pelo regime regular","3":"IBS e CBS apurados pelo regime regular"}'::jsonb,
  'Preenchido quando opSimpNac for 2, 3 ou 4. Define se o grupo gTribSN (apuração pelo SN) se aplica ao IBS e/ou à CBS.',
  NULL,
  DATE '2026-12-24',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('cAtvSN','2.4 Simples Nacional','cAtvSN','NFSe/infNFSe/DPS/infDPS/serv/cServ/','cServ','E','N','0-1','2',
  'Código da atividade do Simples Nacional (LC 123/2006) aplicável às operações abrangidas pela NFS-e.',
  '{"7":"Serviços/cessão de direitos, de uso ou de espaço com incidência do ISS, tributados exclusivamente pelo Anexo III","8":"Serviços contábeis autorizados a pagar o ISS em valor fixo em guia do Município - Anexo III","9":"Serviços sujeitos ao Fator R - Anexo III ou V","10":"Transporte municipal rodoviário/metroviário/ferroviário/aquaviário de passageiros (subitem 16.01 da LC 116/2003) - Anexo III","11":"Locação de bens móveis e operações com serviços, bens imateriais e direitos, inclusive imóveis, sem incidência de ISS - Anexo III","12":"Construção civil (subitens 7.02 e 7.05 da LC 116/2003) - Anexo III","13":"Construção civil (subitens 7.02 e 7.05 da LC 116/2003) - Anexo IV","14":"Prestação de serviços - Anexo IV","90":"Operações não tributadas"}'::jsonb,
  'Validação BICONDICIONAL com o enquadramento tributário (cClassTrib/tpRBSN): a primeira informação só é válida se a segunda também for, e vice-versa. Mantida a numeração ordinal da LC 123/2006, listando apenas os códigos aplicáveis à NFS-e.',
  'Obrigatório para optantes/pendentes do SN conforme regras de negócio da NT 009 v1.02.',
  DATE '2026-12-24',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vReceitaBrutaSN','2.4 Simples Nacional','vReceitaBrutaSN','NFSe/infNFSe/IBSCBS/valores/','valores','E','N','0-1','1-15V2',
  'Valor da Receita Bruta para os Optantes do Simples Nacional (base para a apuração dos tributos abarcados pelo SN).',
  NULL,
  'vReceitaBrutaSN = vServ - descIncond - vCalcAjusteBCIBSCBS - vCalcAjusteBCISSQN* (a dedução de vCalcAjusteBCISSQN só se aplica quando o valor vier da soma de docAjusteBC/tpAjusteBC = "9 - Profissional parceiro"). Se o indicador tpRBSN do cClassTrib informado = 0 (não é receita bruta), então vReceitaBrutaSN = 0.',
  'Segregação Receita Interna × Externa pelo indicador tpRBSN do cClassTrib (seção 2.16): 1=receita bruta interna; 2=interna sem cálculo de IBS/CBS; 3=exportação direta; 4=exportação indireta; 5=mercado interno e exportação (50/50); 0=não é receita bruta; 9=fornecimento incompatível com o SN. As regras de vIBSSN/vCBSSN acompanham essa segregação.',
  DATE '2026-12-24',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('gTribSN','2.4 Simples Nacional','gTribSN','NFSe/infNFSe/IBSCBS/totCIBS/','totCIBS','G',NULL,'0-1',NULL,
  'Grupo de informações da composição do valor do IBS e da CBS para os optantes/pendentes do Simples Nacional com regime de apuração da CBS e/ou do IBS por esse regime.',
  NULL,
  'Preenchido conforme regApIBSCBSSN (SN apura IBS e/ou CBS).',
  'A criação de gTribSN tornou OPCIONAIS (OCOR.) campos/grupos antes obrigatórios na NFS-e: vIBSTot, gIBSUFTot, gIBSMunTot, pCredPresCBS, vCredPresCBS e vCBS.',
  DATE '2026-12-24',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('pIBSSN','2.4 Simples Nacional','pIBSSN','NFSe/infNFSe/IBSCBS/totCIBS/gTribSN/','gTribSN','E','N','0-1','1-2V2',
  'Alíquota do IBS Total calculada apenas para os Optantes do Simples Nacional.',
  NULL,NULL,NULL,
  DATE '2026-12-24',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vIBSSN','2.4 Simples Nacional','vIBSSN','NFSe/infNFSe/IBSCBS/totCIBS/gTribSN/','gTribSN','E','N','0-1','1-15V2',
  'Valor do IBS para os Optantes do Simples Nacional.',
  NULL,
  'Regra ajustada para atender à segregação entre Receita Interna e Externa (vide vReceitaBrutaSN/tpRBSN).',
  NULL,
  DATE '2026-12-24',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('pCBSSN','2.4 Simples Nacional','pCBSSN','NFSe/infNFSe/IBSCBS/totCIBS/gTribSN/','gTribSN','E','N','1-1','1-2V2',
  'Alíquota da CBS apenas para os Optantes do Simples Nacional.',
  NULL,NULL,NULL,
  DATE '2026-12-24',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vCBSSN','2.4 Simples Nacional','vCBSSN','NFSe/infNFSe/IBSCBS/totCIBS/gTribSN/','gTribSN','E','N','1-1','1-15V2',
  'Valor da CBS para os Optantes do Simples Nacional.',
  NULL,
  'Regra ajustada para atender à segregação entre Receita Interna e Externa (vide vReceitaBrutaSN/tpRBSN).',
  NULL,
  DATE '2026-12-24',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
