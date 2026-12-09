-- Gestão Empresarial · Fiscal · RADAR RD-107 · NT 2026.011 v1.00 (Eventos da NF-e/NFC-e no RTC) ·
--   CATÁLOGO NACIONAL — 2ª fatia: eventos EXISTENTES que a NT 2026.011 ALTERA ou cuja DESCRIÇÃO muda.
-- Norma: Ato Técnico Conjunto RFB/SUFIS/CGIBS/Diretoria-Executiva nº 14, de 03/12/2026 (DOU extra 04/12/2026),
--   art. 1º, I, "b" — NT 2026.011 v1.00 (Eventos da NF-e/NFC-e). A NT 2026.011 substitui a parte de EVENTOS
--   da NT 2025.002. Envio INDIVIDUAL (sem lote). Autorizador SVRS.
-- Link oficial: https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf
-- Conformidade: NT-NFE-2026.011 (066ea998-46bb-40eb-8616-fc895777a666) · RD-107.
--
-- CONTEXTO (ordem da caixa aud8claudeps, Eng. Chefe #5426c57c / #f7f3083d item 3):
--   "siga com catálogo/regras; o que tocar emissor, mande para o code-desenvolvedor-3 com a especificação
--   pronta." A 1ª fatia (migration 20261210060045) catalogou os 14 eventos NOVOS da NT. Esta fatia completa
--   o catálogo com os eventos EXISTENTES que a NT 2026.011 ALTERA (11) e aqueles cuja DESCRIÇÃO muda (7),
--   para o ERP enxergar TODO o impacto da NT por tpEvento ao planejar as ondas. SÓ CATÁLOGO (referência
--   consultável); a geração/validação dos eventos no emissor é NÚCLEO (code-desenvolvedor-3).
--
-- O QUE A NT 2026.011 TOCA (trecho oficial transcrito na ordem da caixa):
--   * 14 eventos NOVOS — já na main (migration 20261210060045).
--   * ALTERA 11 EXISTENTES: 110001, 112110, 112130, 112150, 211110, 211124, 211128, 211130, 211140,
--     211150, 212120.
--   * ALTERA A DESCRIÇÃO de 7: 112120, 112140, 211140, 211150, 212110, 412120, 412130.
--   (211140 e 211150 aparecem nas duas listas; prevalece 'alterado' por ser mudança mais ampla.)
--   Cronograma das alterações = ONDA 2 da NT (disponibilização: testes 08/03/2027, produção 05/04/2027).
--
-- RD-107 (não induzir a erro):
--   * Fonte = ATC 14/2026 (trecho oficial transcrito na ordem da caixa, que lista EXATAMENTE os tpEvento
--     alterados). O texto LITERAL da NT 2026.011 (o que muda em cada evento, novas rejeições/gatilhos) e os
--     XSD da onda 2 ainda NÃO estão no repo. Logo cada linha entra com a_confirmar = true, schema_xsd = NULL
--     e descricao/observacao SEM inventar a regra — apenas registra o tpEvento, a natureza da mudança
--     ('alterado'/'descricao_alterada') e a onda. Nada de rejeição/alíquota/efeito é cravado.
--   * PRAZO ERP: alterações na onda 2 (até 08/03/2027, testes). NÃO é para 14/12 — o P0 de 14/12
--     (NT 2025.002 v1.60) vem antes. Esta fatia é a continuação do catálogo "depois do P0 14/12".
--
-- PROVA (RD-38, lida no banco ANTES desta migration via MCP execute_sql, read-only):
--   SELECT count(*) FROM public.fiscal_nfe_evento_rtc                                 -> 14 (só os novos)
--   JOIN dos 16 tpEvento alvo contra a tabela                                         -> 0 já existem
--   ausentes = 110001,112110,112120,112130,112140,112150,211110,211124,211128,211130,
--              211140,211150,212110,212120,412120,412130 (todos os 16)
--   Esperado após esta migration: 14 + 16 = 30 linhas.
--
-- SEGURANÇA:
--   * ADITIVA e IDEMPOTENTE: NENHUMA DDL. Apenas INSERT ... ON CONFLICT (tp_evento) DO NOTHING na tabela
--     de REFERÊNCIA NACIONAL já existente (fiscal_nfe_evento_rtc). RLS/REVOKE/policies/função foram
--     definidos na 1ª fatia (20261210060045) e NÃO são tocados aqui. Sem company_id (referência global),
--     sem dado de cliente. RD-100: nenhum nome de sistema de terceiro.

-- ── Seed idempotente: eventos EXISTENTES alterados pela NT 2026.011 (onda 2) ──────────────────────────
INSERT INTO public.fiscal_nfe_evento_rtc
  (tp_evento, descricao, autor, autorizador, tipo_efeito, cancelavel, onda, teste_em, producao_em,
   schema_xsd, mudanca, observacao, a_confirmar, fonte_url)
VALUES
 -- ALTERADOS (11) — a NT 2026.011 modifica o evento existente; regra/efeito literais a confirmar
 ('110001','Evento existente alterado pela NT 2026.011 (110001)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2). Texto literal da alteração e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('112110','Evento existente alterado pela NT 2026.011 (112110)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2). Texto literal da alteração e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('112130','Evento existente alterado pela NT 2026.011 (112130)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2). Texto literal da alteração e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('112150','Evento existente alterado pela NT 2026.011 (112150)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2). Texto literal da alteração e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211110','Evento existente alterado pela NT 2026.011 (211110)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2). Texto literal da alteração e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211124','Evento existente alterado pela NT 2026.011 (211124)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2). Texto literal da alteração e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211128','Evento existente alterado pela NT 2026.011 (211128)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2). Texto literal da alteração e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211130','Evento existente alterado pela NT 2026.011 (211130)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2). Texto literal da alteração e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211140','Evento existente alterado pela NT 2026.011 (211140)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2); também na lista de descrição alterada — prevalece ''alterado''. Texto literal e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('211150','Evento existente alterado pela NT 2026.011 (211150)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2); também na lista de descrição alterada — prevalece ''alterado''. Texto literal e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('212120','Evento existente alterado pela NT 2026.011 (212120)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'alterado','Evento existente ALTERADO pela NT 2026.011 (onda 2). Texto literal da alteração e XSD a confirmar — não constam do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 -- DESCRIÇÃO ALTERADA (5 que só mudam de descrição; 211140 e 211150 já entraram como 'alterado')
 ('112120','Evento existente com descrição alterada pela NT 2026.011 (112120)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'descricao_alterada','Evento existente cuja DESCRIÇÃO foi alterada pela NT 2026.011 (onda 2). Nova descrição literal a confirmar — não consta do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('112140','Evento existente com descrição alterada pela NT 2026.011 (112140)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'descricao_alterada','Evento existente cuja DESCRIÇÃO foi alterada pela NT 2026.011 (onda 2). Nova descrição literal a confirmar — não consta do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('212110','Evento existente com descrição alterada pela NT 2026.011 (212110)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'descricao_alterada','Evento existente cuja DESCRIÇÃO foi alterada pela NT 2026.011 (onda 2). Nova descrição literal a confirmar — não consta do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('412120','Evento existente com descrição alterada pela NT 2026.011 (412120)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'descricao_alterada','Evento existente cuja DESCRIÇÃO foi alterada pela NT 2026.011 (onda 2). Nova descrição literal a confirmar — não consta do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf'),
 ('412130','Evento existente com descrição alterada pela NT 2026.011 (412130)',
  'a confirmar','SVRS','a confirmar',NULL,2,DATE '2027-03-08',DATE '2027-04-05',
  NULL,'descricao_alterada','Evento existente cuja DESCRIÇÃO foi alterada pela NT 2026.011 (onda 2). Nova descrição literal a confirmar — não consta do trecho oficial transcrito na ordem da caixa.',
  true,'https://www.cgibs.gov.br/upload/arquivos/202612/05073640-ato-tecnico-conjunto-atc-14.pdf')
ON CONFLICT (tp_evento) DO NOTHING;
