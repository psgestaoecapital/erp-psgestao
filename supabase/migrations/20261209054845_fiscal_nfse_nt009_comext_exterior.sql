-- Gestão Empresarial · Fiscal · RADAR RD-107 · NFS-e Nacional · NT 009 v1.02 (leiaute v1.04.00) ·
-- Seção 2.12 — Grupo "comExt": transações entre residentes/domiciliados no Brasil e no exterior.
-- Norma: NFS-e Nacional NT 009 v1.02 (SE/CGNFS-e, 23/10/2026) · leiaute AnexoVI-LeiautesRN_RTC_IBSCBS v1.04.00.
-- Base regulatória: Resolução CGIBS nº 6 (30/04/2026) e Decreto nº 12.955 (29/04/2026, art. 74 §1º).
-- Fonte oficial: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica ·
--   PDF em docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf (seção 2.12, pág. 14-16). RD-107.
-- Produção: releases 1-3 a partir de 07/12/2026; adequação do ERP (prazo_erp) até 01/01/2027.
--
-- CONTEXTO (ordem da caixa aud8claudeps · Eng. Chefe #db20d800 "NFS-e Nacional NT 009 v1.02"):
-- A NT 009 v1.02 no grupo comExt (NFSe/infNFSe/DPS/infDPS/serv/comExt/):
--   * cria "nFatura", "vFatura" e "nContCambio" (nº/valor da fatura e nº do contrato de câmbio, Decreto 12.955 art. 74 §1º);
--   * amplia "mdPrestacao" com o domínio "5 - Consumo concomitante no território nacional e exterior"
--     (na importação, vServ = só a parcela consumida no país; na exportação, vServ = só a parcela exportada,
--      exigindo 2ª NFS-e para a parcela consumida no país);
--   * renomeia "nDI"→"nDUIMP" e "nRE"→"nDUE" (Declaração Única de Importação/Exportação);
--   * passa a validar "tpMoeda" contra a tabela de moedas do Banco Central;
--   * a partir de 01/01/2027 o domínio "0/00/9 - Desconhecido" NÃO é admitido nas NFS-e compartilhadas ao ADN
--     (p. ex. mdPrestacao e vincPrest) — registrado na observação dos campos.
--
-- "Regra fiscal é PARÂMETRO, não código" (CEO): apenas ACRESCENTA linhas ao catálogo nacional
-- public.fiscal_nfse_rtc_leiaute (criado por 20261208141045). Domínios/regras como referência textual.
--
-- RD-107 (nunca induzir a erro): FONTE é o PDF v1.02 publicado (a_confirmar=false).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * public.fiscal_nfse_rtc_leiaute existe; nenhum dos 13 códigos abaixo existe (0 colisões de PK).
--
-- SEGURANÇA:
--   * Apenas INSERT no catálogo de REFERÊNCIA NACIONAL (sem company_id; RLS/REVOKE anon+PUBLIC já na criação).
--   * ADITIVA e IDEMPOTENTE: seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

INSERT INTO public.fiscal_nfse_rtc_leiaute
  (codigo, secao, tag, caminho, pai, tipo_ele, tipo_dado, ocorrencia, tamanho, descricao,
   dominio, regra, observacao, producao_em, prazo_erp, fonte_url, a_confirmar)
VALUES
 ('comExt','2.12 comExt','comExt','NFSe/infNFSe/DPS/infDPS/serv/','serv','G',NULL,'0-1',NULL,
  'Grupo de informações sobre transações entre residentes ou domiciliados no Brasil com residentes ou domiciliados no exterior.',
  NULL,NULL,'Exigência dos regulamentos do IBS/CBS (Res. CGIBS 6/2026 e Decreto 12.955/2026).',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('mdPrestacao','2.12 comExt','mdPrestacao','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','1-1','1',
  'Modo de prestação do serviço de comércio exterior.',
  '{"0":"Desconhecido (tipo não informado na nota de origem)","1":"Transfronteiriço","2":"Consumo no Brasil","3":"Movimento Temporário de Pessoas Físicas","4":"Consumo no Exterior","5":"Consumo concomitante no território nacional e exterior"}'::jsonb,
  'NT 009 v1.02 acrescenta o valor "5". No valor 5: na importação informar em vServ só a parcela consumida no país; na exportação informar em vServ só a parcela exportada (2ª NFS-e para a parcela consumida no país).',
  'A partir de 01/01/2027 o valor "0 - Desconhecido" não é admitido nas NFS-e compartilhadas ao ADN.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vincPrest','2.12 comExt','vincPrest','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','1-1','1',
  'Vínculo entre as partes no negócio.',
  '{"0":"Sem vínculo com o Tomador/Prestador","1":"Controlada","2":"Controladora","3":"Coligada","4":"Matriz","5":"Filial ou sucursal","6":"Outro vínculo","9":"Desconhecido (tipo não informado na nota de origem)"}'::jsonb,
  NULL,
  'A partir de 01/01/2027 o valor "9 - Desconhecido" não é admitido nas NFS-e compartilhadas ao ADN.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('tpMoeda','2.12 comExt','tpMoeda','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','1-1','3',
  'Código da moeda da transação comercial.',
  NULL,
  'NT 009 v1.02 passa a validar o código informado contra a tabela de moedas do Banco Central do Brasil.',
  NULL,
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('nFatura','2.12 comExt','nFatura','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','0-1','1-20',
  'Número de identificação da fatura de serviços ou do documento que comprove a transação.',
  NULL,'Campo criado pela NT 009 v1.02 (Decreto nº 12.955/2026, art. 74 §1º).',NULL,
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('vFatura','2.12 comExt','vFatura','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','0-1','1-15V2',
  'Valor total da fatura de serviços ou do documento que comprove a transação, na moeda identificada em tpMoeda.',
  NULL,'Campo criado pela NT 009 v1.02 (Decreto nº 12.955/2026, art. 74 §1º).',NULL,
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('mecAFComexP','2.12 comExt','mecAFComexP','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','1-1','2',
  'Mecanismo de apoio/fomento ao Comércio Exterior utilizado pelo PRESTADOR do serviço.',
  '{"00":"Desconhecido (tipo não informado na nota de origem)","01":"Nenhum","02":"ACC - Adiantamento sobre Contrato de Câmbio (redução a zero de IR e IOF)","03":"ACE - Adiantamento sobre Cambiais Entregues (redução a zero de IR e IOF)","04":"BNDES-Exim Pós-Embarque - Serviços","05":"BNDES-Exim Pré-Embarque - Serviços","06":"FGE - Fundo de Garantia à Exportação","07":"PROEX - Equalização","08":"PROEX - Financiamento"}'::jsonb,
  NULL,
  'A partir de 01/01/2027 o valor "00 - Desconhecido" não é admitido nas NFS-e compartilhadas ao ADN.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('mecAFComexT','2.12 comExt','mecAFComexT','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','1-1','2',
  'Mecanismo de apoio/fomento ao Comércio Exterior utilizado pelo TOMADOR do serviço.',
  '{"00":"Desconhecido (tipo não informado na nota de origem)","01":"Nenhum","02":"Adm. Pública e Repr. Internacional","03":"Aluguéis e Arrend. Mercantil de máquinas, equip., embarc. e aeronaves","04":"Arrend. Mercantil de aeronave para empresa de transporte aéreo público","05":"Comissão a agentes externos na exportação","06":"Despesas de armazenagem, mov. e transporte de carga no exterior","07":"Eventos FIFA (subsidiária)","08":"Eventos FIFA","09":"Fretes, arrendamentos de embarcações ou aeronaves e outros","10":"Material Aeronáutico","11":"Promoção de Bens no Exterior","12":"Promoção de Dest. Turísticos Brasileiros","13":"Promoção do Brasil no Exterior","14":"Promoção Serviços no Exterior","15":"RECINE","16":"RECOPA","17":"Registro e Manutenção de marcas, patentes e cultivares","18":"REICOMP","19":"REIDI","20":"REPENEC","21":"REPES","22":"RETAERO","23":"RETID","24":"Royalties, Assistência Técnica, Científica e Assemelhados","25":"Serviços de avaliação da conformidade (Acordos da OMC)","26":"ZPE"}'::jsonb,
  NULL,
  'A partir de 01/01/2027 o valor "00 - Desconhecido" não é admitido nas NFS-e compartilhadas ao ADN.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('movTempBens','2.12 comExt','movTempBens','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','1-1','1',
  'Vínculo da operação à movimentação temporária de bens.',
  '{"0":"Desconhecido (tipo não informado na nota de origem)","1":"Não","2":"Vinculada - Declaração Única de Importação","3":"Vinculada - Declaração Única de Exportação"}'::jsonb,
  NULL,
  'A partir de 01/01/2027 o valor "0 - Desconhecido" não é admitido nas NFS-e compartilhadas ao ADN.',
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('nDUIMP','2.12 comExt','nDUIMP','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','C','0-1','15',
  'Número da Declaração Única de Importação (DUIMP).',
  NULL,'NT 009 v1.02 renomeia o antigo campo "nDI" para "nDUIMP".',NULL,
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('nDUE','2.12 comExt','nDUE','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','C','0-1','14',
  'Número da Declaração Única de Exportação (DU-E).',
  NULL,'NT 009 v1.02 renomeia o antigo campo "nRE" para "nDUE".',NULL,
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('mdic','2.12 comExt','mdic','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','1-1','1',
  'Indica se a NFS-e deverá ser disponibilizada ao MDIC.',
  '{"0":"Não enviar para o MDIC","1":"Enviar para o MDIC"}'::jsonb,
  NULL,NULL,
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 ('nContCambio','2.12 comExt','nContCambio','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','0-1','1-20',
  'Número de identificação do contrato de câmbio ou do documento que comprove o pagamento da operação.',
  NULL,'Campo criado pela NT 009 v1.02 (Decreto nº 12.955/2026, art. 74 §1º — Regulamento da CBS).',NULL,
  DATE '2026-12-07',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false),

 -- Regra de qualidade de dados no compartilhamento ao ADN a partir de 01/01/2027
 -- (consolidada da #7941, fechada como duplicata desta seção 2.12).
 ('comExt_adn_2027_regra','2.12 comExt','comExtADN','NFSe/infNFSe/DPS/infDPS/serv/comExt/','comExt','E','N','-','-',
  'Regra de qualidade de dados no compartilhamento ao Ambiente de Dados Nacional (ADN) a partir de 01/01/2027.',
  NULL,
  'A partir de 01/01/2027, o domínio "Desconhecido (tipo não informado na nota de origem)" de campos do grupo comExt (ex.: mdPrestacao, vincPrest) NÃO será admitido nas NFS-e compartilhadas pelos municípios ao ADN. Toda informação compartilhada deve conter valor válido dentre os domínios definidos para o campo, conforme o layout vigente.',
  'Seção 2.12. Regra de negócio (sem campo novo); registrada como parâmetro de leiaute.',
  DATE '2027-01-01',DATE '2027-01-01','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica',false)
ON CONFLICT (codigo) DO NOTHING;
