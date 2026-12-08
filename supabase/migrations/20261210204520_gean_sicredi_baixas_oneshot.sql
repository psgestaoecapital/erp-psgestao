-- 20261210204520_gean_sicredi_baixas_oneshot.sql
-- NÚCLEO FINANCEIRO / CONCILIAÇÃO · empresa AUTO MECÂNICA GEAN (a462e13f-0f51-4c54-abe8-4474b591633b)
-- Correção one-shot das baixas das vendas no cartão SICREDI (item 2 da spec da sócia).
-- Idempotente · SECURITY DEFINER · sem parâmetros · só service_role · guarda de empresa.
--
-- O QUE FAZ, por título da Gean das vendas Sicredi (35 depósitos do extrato, sem aluguel):
--   * taxa (MDR + antecipação) entra como DESCONTO no título  -> título fecha no LÍQUIDO
--     (desconto = valor - líquido depositado; valor_taxa e valor_liquido preenchidos);
--   * vínculo título <-> linha do extrato (valor_vinculado = líquido);
--   * movimento marcado conciliado + fn_receber_conciliacao_sync -> baixa na DATA DO EXTRATO.
--   * pré-sistema (vendas anteriores ao ERP, sem título): cria 1 cliente genérico e 1 título
--     por comprovante, competência 2026-07-01, já baixado no líquido, vinculado às linhas.
--
-- NÃO TOCA (listado no corpo da PR para a sócia decidir):
--   * 2 depósitos com aluguel embutido (05/10 e 04/11, -R$129 cada; decisão C = só listar);
--   * Fernanda Olivotto (comp 988, R$1.200): título marcado CIELO mas aparece no relatório
--     Sicredi -> ambíguo, aguarda confirmação CIELO×SICREDI;
--   * Marssona 1/3 (titulo f8aa8d2e) já conciliada a um PIX (uma das 31) -> lump fica curto 278,12.
--   * Jordana 4/5: remove o vínculo órfão (Sicredi x mov Cielo, sem baixa) e concilia ao Sicredi.
--
-- Reexecutar não muda nada (vínculos ON CONFLICT, desconto determinístico, títulos por ref_externa).
-- NÃO MERGEAR sem MERGE AUTORIZADO do Gilberto (núcleo). Code: jordana-manual.

CREATE OR REPLACE FUNCTION public.fn__corrigir_gean_sicredi_baixas()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  c_company  constant uuid := 'a462e13f-0f51-4c54-abe8-4474b591633b'::uuid;
  c_generic  constant text := 'Vendas cartão Sicredi — anteriores ao sistema';
  v_cli      uuid;
  v_tid      uuid;
  v_mov      uuid;
  v_conta    uuid;
  r          record;
  v_exp      numeric;
  v_got      numeric;
  v_skip     numeric;
  v_sys      int := 0;
  v_pre      int := 0;
  v_vinc     int := 0;
BEGIN
  PERFORM public.fn__guarda_empresa(c_company);

  -- ---------- planos (VALUES embutidos, gerados do relatório de liquidação) ----------
  -- re-entrante na mesma transação (IF NOT EXISTS + limpa), como fn_receber_conciliacao_sync
  CREATE TEMP TABLE IF NOT EXISTS _sysd (titulo uuid, valor numeric, desconto numeric, single_mov uuid) ON COMMIT DROP;
  DELETE FROM _sysd;
  INSERT INTO _sysd VALUES
    ('685f6d53-4a7e-4727-929e-0e4fb68cdd31'::uuid,644.0,10.24,'eb054f02-398c-4701-897b-17bac63ace49'::uuid),
    ('1dbc5235-c7dc-4732-a626-ebcc2a3761ee'::uuid,306.73,9.96,'99411735-38a4-44bc-a96a-ee74e763a57e'::uuid),
    ('c139b2a2-4c8e-4f6e-90d7-db18df5b612a'::uuid,584.25,24.48,'9111091a-d0e3-4350-aae3-98385ebaa3e9'::uuid),
    ('89c2ec9b-4e24-4a9a-8474-9c9dc96713b5'::uuid,462.33,15.48,'1ed32e48-1326-4304-8204-9310ea434420'::uuid),
    ('548d1536-23f4-406e-afc2-39c6a5ec08fe'::uuid,306.73,9.97,'38c59dc9-890e-421f-b1bf-b6ec5732eb88'::uuid),
    ('fdf9f6ed-f370-44b0-b0a4-12a4e5978a47'::uuid,850.0,9.49,'64a1c331-6265-4411-9d1a-7658edf924fa'::uuid),
    ('38cf3bd8-8fae-44f8-bf17-8c412cc2dde2'::uuid,320.0,9.57,'0febbe78-649b-4c59-acda-caa8946e9ea4'::uuid),
    ('9641fd7c-efbb-4f01-ab97-90d72cf2b9a5'::uuid,584.25,24.48,'3c4bfa58-d2dc-46b5-861f-a2df0c140238'::uuid),
    ('7b67aa8c-b290-4a74-86d8-70b8349b2c02'::uuid,462.33,15.49,'494705b1-52ac-43f8-a25e-ff838f00df95'::uuid),
    ('d4f37dcd-2574-4035-8e26-64033b4a0acd'::uuid,445.0,66.78,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('0ae762e4-6f48-4a2e-90eb-c9cde8bcb826'::uuid,288.33,18.83,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('f47cad3a-5985-435a-ba5c-a0db25d60353'::uuid,445.0,53.92,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('2bc6ef43-18d8-4479-b242-9319ee889ec0'::uuid,445.0,41.06,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('60fe2ab1-101b-46d3-9366-326f8c95cbfb'::uuid,173.5,9.65,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('87729b5a-070b-47e1-876c-813014e22310'::uuid,445.0,29.06,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('1088a4dd-1b9c-40bc-a30c-ee603ee0644f'::uuid,126.25,7.03,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('b1f72f25-9f40-4176-88c7-b2393d3f0f7f'::uuid,126.25,10.8,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('c2a39818-d3dc-40f6-8209-f24bdf21d2bd'::uuid,126.25,14.32,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('d5a3835a-24a7-451b-b358-19b30879fca5'::uuid,584.25,28.39,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('1bd62359-b122-4354-bff6-7a927d676298'::uuid,584.25,45.12,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('ccf97e61-5376-4a9d-ac15-0a63f10ef393'::uuid,584.25,95.33,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('c8209bb7-e1c5-4246-a608-1a5f8a9c5033'::uuid,584.25,113.19,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('64a1324b-4eda-456f-82fe-447ab238e103'::uuid,288.34,26.89,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('3dad52b7-60c5-44ef-b222-b01a0a522b75'::uuid,584.25,78.6,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('51301ce1-7d49-40d1-af91-55fcf7ac4d73'::uuid,584.25,62.42,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid),
    ('d8ba7f61-c253-49ed-bf95-a87c4d1f727f'::uuid,445.0,14.91,'d1b1f32f-0281-4dee-a02f-e2621e26610f'::uuid),
    ('2fc5b733-b1bc-4d3f-9b6f-b9bcaf236244'::uuid,306.74,9.98,'32e4ff4b-f591-4061-9801-9739ba61f8c4'::uuid),
    ('305ad13e-9184-43e1-a7f1-cd62ea47ddfb'::uuid,462.34,15.5,'0df062ae-f2a9-40e0-98ae-fef1aabc41d3'::uuid),
    -- Fernanda comprovante 988 (confirmado pela sócia): venda no cartão Sicredi (Visa, 10x), antecipada
    -- em 12/11; o título estava baixado MANUALMENTE a 1200 e rotulado "Cielo" por engano no cadastro.
    -- valor 1200 bruto; desconto 231.81 = MDR 50.30 + antecipação 181.51 -> líquido depositado 968.19.
    ('91b1729c-8fa4-4f49-9f2d-03eb0ae8cda9'::uuid,1200.0,231.81,'a10a30d6-d0d2-47d0-a2ad-defd7671f7a0'::uuid);

  CREATE TEMP TABLE IF NOT EXISTS _sysv (titulo uuid, mov uuid, liq numeric) ON COMMIT DROP;
  DELETE FROM _sysv;
  INSERT INTO _sysv VALUES
    ('685f6d53-4a7e-4727-929e-0e4fb68cdd31'::uuid,'eb054f02-398c-4701-897b-17bac63ace49'::uuid,633.76),
    ('1dbc5235-c7dc-4732-a626-ebcc2a3761ee'::uuid,'99411735-38a4-44bc-a96a-ee74e763a57e'::uuid,296.77),
    ('c139b2a2-4c8e-4f6e-90d7-db18df5b612a'::uuid,'9111091a-d0e3-4350-aae3-98385ebaa3e9'::uuid,559.77),
    ('89c2ec9b-4e24-4a9a-8474-9c9dc96713b5'::uuid,'1ed32e48-1326-4304-8204-9310ea434420'::uuid,446.85),
    ('548d1536-23f4-406e-afc2-39c6a5ec08fe'::uuid,'38c59dc9-890e-421f-b1bf-b6ec5732eb88'::uuid,296.76),
    ('fdf9f6ed-f370-44b0-b0a4-12a4e5978a47'::uuid,'64a1c331-6265-4411-9d1a-7658edf924fa'::uuid,273.85),
    ('38cf3bd8-8fae-44f8-bf17-8c412cc2dde2'::uuid,'0febbe78-649b-4c59-acda-caa8946e9ea4'::uuid,310.43),
    ('9641fd7c-efbb-4f01-ab97-90d72cf2b9a5'::uuid,'3c4bfa58-d2dc-46b5-861f-a2df0c140238'::uuid,559.77),
    ('7b67aa8c-b290-4a74-86d8-70b8349b2c02'::uuid,'494705b1-52ac-43f8-a25e-ff838f00df95'::uuid,446.84),
    ('d4f37dcd-2574-4035-8e26-64033b4a0acd'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,378.22),
    ('0ae762e4-6f48-4a2e-90eb-c9cde8bcb826'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,269.5),
    ('f47cad3a-5985-435a-ba5c-a0db25d60353'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,391.08),
    ('2bc6ef43-18d8-4479-b242-9319ee889ec0'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,403.94),
    ('60fe2ab1-101b-46d3-9366-326f8c95cbfb'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,163.85),
    ('87729b5a-070b-47e1-876c-813014e22310'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,415.94),
    ('1088a4dd-1b9c-40bc-a30c-ee603ee0644f'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,119.22),
    ('b1f72f25-9f40-4176-88c7-b2393d3f0f7f'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,115.45),
    ('c2a39818-d3dc-40f6-8209-f24bdf21d2bd'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,111.93),
    ('d5a3835a-24a7-451b-b358-19b30879fca5'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,555.86),
    ('1bd62359-b122-4354-bff6-7a927d676298'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,539.13),
    ('ccf97e61-5376-4a9d-ac15-0a63f10ef393'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,488.92),
    ('c8209bb7-e1c5-4246-a608-1a5f8a9c5033'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,471.06),
    ('64a1324b-4eda-456f-82fe-447ab238e103'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,261.45),
    ('3dad52b7-60c5-44ef-b222-b01a0a522b75'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,505.65),
    ('51301ce1-7d49-40d1-af91-55fcf7ac4d73'::uuid,'1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,521.83),
    ('d8ba7f61-c253-49ed-bf95-a87c4d1f727f'::uuid,'d1b1f32f-0281-4dee-a02f-e2621e26610f'::uuid,430.09),
    ('2fc5b733-b1bc-4d3f-9b6f-b9bcaf236244'::uuid,'32e4ff4b-f591-4061-9801-9739ba61f8c4'::uuid,296.76),
    ('305ad13e-9184-43e1-a7f1-cd62ea47ddfb'::uuid,'0df062ae-f2a9-40e0-98ae-fef1aabc41d3'::uuid,446.84),
    -- Fernanda 988: as 10 parcelas caíram no mesmo depósito antecipado (mov a10a30d6) = 968.19 líquido
    ('91b1729c-8fa4-4f49-9f2d-03eb0ae8cda9'::uuid,'a10a30d6-d0d2-47d0-a2ad-defd7671f7a0'::uuid,968.19);

  CREATE TEMP TABLE IF NOT EXISTS _pre (comp text, valor numeric, desconto numeric, liq numeric, venc date, emis date, obs text) ON COMMIT DROP;
  DELETE FROM _pre;
  INSERT INTO _pre VALUES
    ('1000010',541.62,20.52,521.1,'2026-09-11'::date,'2026-07-13'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 1000010. Datas de venda: 2026-07-13.'),
    ('966',1547.37,162.37,1385.0,'2026-09-11'::date,'2026-07-13'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 966. Datas de venda: 2026-07-13.'),
    ('944',439.04,14.26,424.78,'2026-09-14'::date,'2026-04-16'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 944. Datas de venda: 2026-04-16.'),
    ('940',524.52,17.04,507.48,'2026-09-14'::date,'2026-04-15'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 940. Datas de venda: 2026-04-15.'),
    ('2000001',900.0,29.25,870.75,'2026-09-16'::date,'2026-06-18'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 2000001. Datas de venda: 2026-06-18.'),
    ('958',514.98,17.57,497.41,'2026-09-16'::date,'2026-05-19'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 958. Datas de venda: 2026-05-19.'),
    ('972',292.75,9.51,283.24,'2026-09-21'::date,'2026-07-23'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 972. Datas de venda: 2026-07-23.'),
    ('970',2484.0,136.32,2347.68,'2026-09-21'::date,'2026-07-22'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 970. Datas de venda: 2026-07-22.'),
    ('951',1144.48,60.38,1084.1,'2026-09-28'::date,'2026-04-30'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 951. Datas de venda: 2026-04-30.'),
    ('961',556.2,20.59,535.61,'2026-09-28'::date,'2026-05-29'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 961. Datas de venda: 2026-05-29.'),
    ('1000006',402.93,13.1,389.83,'2026-09-28'::date,'2026-04-01'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 1000006. Datas de venda: 2026-04-01.'),
    ('953',2184.0,70.98,2113.02,'2026-10-02'::date,'2026-05-05'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 953. Datas de venda: 2026-05-05.'),
    ('936',219.42,7.13,212.29,'2026-10-06'::date,'2026-04-09'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 936. Datas de venda: 2026-04-09.'),
    ('937',3432.78,158.64,3274.14,'2026-10-07'::date,'2026-04-10'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 937. Datas de venda: 2026-04-10.'),
    ('975',411.5,13.37,398.13,'2026-10-09'::date,'2026-08-10'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 975. Datas de venda: 2026-08-10.'),
    ('955',233.1,7.58,225.52,'2026-11-04'::date,'2026-05-08'::date,'Pré-sistema (venda anterior ao ERP). Comprovante Sicredi 955. Datas de venda: 2026-05-08.');

  CREATE TEMP TABLE IF NOT EXISTS _prev (comp text, mov uuid, liq numeric) ON COMMIT DROP;
  DELETE FROM _prev;
  INSERT INTO _prev VALUES
    ('1000010','155c1d6f-1e5d-4b0f-acc8-1a6db7d8d897'::uuid,173.7),
    ('1000010','b8e69b42-6290-4526-b236-05fbc3a30023'::uuid,173.7),
    ('1000010','689bd572-4ce2-421f-99ce-8a3ac32f33fd'::uuid,173.7),
    ('966','4893f990-ccef-480c-96a1-8ecd446d7b5b'::uuid,165.41),
    ('966','2c2c6150-ef05-4a73-9840-1aa3c826fa9c'::uuid,165.41),
    ('966','7b412cfd-1ad9-4824-a9e7-b2235ecfb7e6'::uuid,165.41),
    ('966','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,135.74),
    ('966','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,145.79),
    ('966','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,140.85),
    ('966','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,155.35),
    ('966','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,150.41),
    ('966','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,160.63),
    ('944','99411735-38a4-44bc-a96a-ee74e763a57e'::uuid,212.39),
    ('944','38c59dc9-890e-421f-b1bf-b6ec5732eb88'::uuid,212.39),
    ('940','26fb4659-97ed-49c4-b02c-a00bc224ab75'::uuid,253.74),
    ('940','2c2c6150-ef05-4a73-9840-1aa3c826fa9c'::uuid,253.74),
    ('2000001','e143fff0-f264-410c-a093-5c80e2c3ed90'::uuid,870.75),
    ('958','4aef11d1-7da8-4234-8337-1d055a1d9160'::uuid,166.08),
    ('958','0febbe78-649b-4c59-acda-caa8946e9ea4'::uuid,166.08),
    ('958','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,165.25),
    ('972','9111091a-d0e3-4350-aae3-98385ebaa3e9'::uuid,283.24),
    ('970','9111091a-d0e3-4350-aae3-98385ebaa3e9'::uuid,480.65),
    ('970','adebcbbb-d21b-46b2-86a4-b138c3504c49'::uuid,480.65),
    ('970','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,476.82),
    ('970','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,461.49),
    ('970','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,448.07),
    ('951','6ddc0d7b-de85-479a-a20a-d98a4af9dbb5'::uuid,275.28),
    ('951','a9006431-419a-4372-8a63-13172c8766da'::uuid,275.28),
    ('951','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,271.16),
    ('951','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,262.38),
    ('961','6ddc0d7b-de85-479a-a20a-d98a4af9dbb5'::uuid,179.37),
    ('961','8dd69157-8ef8-4018-8898-5502faf9c8ce'::uuid,179.37),
    ('961','1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,176.87),
    ('1000006','a6238165-6138-4158-b2ad-eb2126c75603'::uuid,389.83),
    ('953','31a2aa2f-93ee-4785-8a32-7d8a6512735e'::uuid,1056.51),
    ('953','14aab6b7-3889-4c94-a9a5-8bc879be5191'::uuid,1056.51),
    ('936','eb8d293d-f4ea-41e0-99ad-75e740e0a00d'::uuid,212.29),
    ('937','5803662f-1b82-4369-bd88-a3773d0a4c29'::uuid,1100.89),
    ('937','6e02937c-4a93-42b9-9efa-d05efe23de42'::uuid,1100.89),
    ('937','a10a30d6-d0d2-47d0-a2ad-defd7671f7a0'::uuid,1072.36),
    ('975','1e838781-7d88-4159-8ef7-8c50a1c92133'::uuid,398.13),
    ('955','0493f018-4c16-4f6c-afe4-27a4ff2cd8a6'::uuid,225.52);

  CREATE TEMP TABLE IF NOT EXISTS _touch (mov uuid, expected numeric) ON COMMIT DROP;
  DELETE FROM _touch;
  INSERT INTO _touch VALUES
    ('0493f018-4c16-4f6c-afe4-27a4ff2cd8a6'::uuid,225.52),
    ('0df062ae-f2a9-40e0-98ae-fef1aabc41d3'::uuid,446.84),
    ('0febbe78-649b-4c59-acda-caa8946e9ea4'::uuid,476.51),
    ('14aab6b7-3889-4c94-a9a5-8bc879be5191'::uuid,1056.51),
    ('155c1d6f-1e5d-4b0f-acc8-1a6db7d8d897'::uuid,173.7),
    ('1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid,8863.84),
    ('1e838781-7d88-4159-8ef7-8c50a1c92133'::uuid,398.13),
    ('1ed32e48-1326-4304-8204-9310ea434420'::uuid,446.85),
    ('26fb4659-97ed-49c4-b02c-a00bc224ab75'::uuid,253.74),
    ('2c2c6150-ef05-4a73-9840-1aa3c826fa9c'::uuid,419.15),
    ('31a2aa2f-93ee-4785-8a32-7d8a6512735e'::uuid,1056.51),
    ('32e4ff4b-f591-4061-9801-9739ba61f8c4'::uuid,296.76),
    ('38c59dc9-890e-421f-b1bf-b6ec5732eb88'::uuid,509.15),
    ('3c4bfa58-d2dc-46b5-861f-a2df0c140238'::uuid,559.77),
    ('4893f990-ccef-480c-96a1-8ecd446d7b5b'::uuid,165.41),
    ('494705b1-52ac-43f8-a25e-ff838f00df95'::uuid,446.84),
    ('4aef11d1-7da8-4234-8337-1d055a1d9160'::uuid,166.08),
    ('5803662f-1b82-4369-bd88-a3773d0a4c29'::uuid,1100.89),
    ('64a1c331-6265-4411-9d1a-7658edf924fa'::uuid,273.85),
    ('689bd572-4ce2-421f-99ce-8a3ac32f33fd'::uuid,173.7),
    ('6ddc0d7b-de85-479a-a20a-d98a4af9dbb5'::uuid,454.65),
    ('6e02937c-4a93-42b9-9efa-d05efe23de42'::uuid,1100.89),
    ('7b412cfd-1ad9-4824-a9e7-b2235ecfb7e6'::uuid,165.41),
    ('8dd69157-8ef8-4018-8898-5502faf9c8ce'::uuid,179.37),
    ('9111091a-d0e3-4350-aae3-98385ebaa3e9'::uuid,1323.66),
    ('99411735-38a4-44bc-a96a-ee74e763a57e'::uuid,509.16),
    ('a10a30d6-d0d2-47d0-a2ad-defd7671f7a0'::uuid,1072.36),
    ('a6238165-6138-4158-b2ad-eb2126c75603'::uuid,389.83),
    ('a9006431-419a-4372-8a63-13172c8766da'::uuid,275.28),
    ('adebcbbb-d21b-46b2-86a4-b138c3504c49'::uuid,480.65),
    ('b8e69b42-6290-4526-b236-05fbc3a30023'::uuid,173.7),
    ('d1b1f32f-0281-4dee-a02f-e2621e26610f'::uuid,430.09),
    ('e143fff0-f264-410c-a093-5c80e2c3ed90'::uuid,870.75),
    ('eb054f02-398c-4701-897b-17bac63ace49'::uuid,633.76),
    ('eb8d293d-f4ea-41e0-99ad-75e740e0a00d'::uuid,212.29);
  CREATE TEMP TABLE IF NOT EXISTS _premap (comp text, titulo uuid) ON COMMIT DROP;
  DELETE FROM _premap;

  -- guarda: todos os títulos SYS e movimentos são da Gean
  IF EXISTS (SELECT 1 FROM _sysd d JOIN erp_receber er ON er.id=d.titulo WHERE er.company_id <> c_company) THEN
    RAISE EXCEPTION 'título SYS fora da empresa Gean';
  END IF;
  IF EXISTS (SELECT 1 FROM _touch t JOIN conciliacao_movimento m ON m.id=t.mov WHERE m.company_id <> c_company) THEN
    RAISE EXCEPTION 'movimento fora da empresa Gean';
  END IF;

  -- conta bancária do lote (p/ preencher conta_bancaria_id nos títulos)
  SELECT cl.conta_bancaria_id INTO v_conta
    FROM conciliacao_movimento m JOIN conciliacao_lote cl ON cl.id=m.lote_id
   WHERE m.id=(SELECT mov FROM _touch LIMIT 1);

  -- ---------- (0) limpeza: vínculo órfão da Jordana 4/5 (Sicredi x mov Cielo, sem baixa) ----------
  DELETE FROM conciliacao_vinculo WHERE id='998a5c56-de2e-4219-8eaf-fbd1715e7e26'::uuid;

  -- ---------- (0.5) Fernanda 988: estornar a baixa manual errada (idempotente) ----------
  -- A sócia confirmou que a venda foi no SICREDI (comp 988, Visa 10x, antecipada). O título estava
  -- baixado MANUALMENTE a 1200 (bruto) e rotulado "Cielo" por engano. Removemos essa baixa manual,
  -- corrigimos o adquirente para a maquininha SICREDI da Gean e zeramos o valor_pago; o desconto/líquido
  -- e a baixa conciliada (968,19 na data do extrato) são (re)feitos adiante pelos passos SYS + sync.
  -- Só mexe se a baixa manual ainda existir e NÃO estiver conciliada (não toca baixa já de conciliação).
  UPDATE erp_receber_baixa
     SET deleted_at = now(), deleted_by = NULL
   WHERE receber_id = '91b1729c-8fa4-4f49-9f2d-03eb0ae8cda9'::uuid
     AND deleted_at IS NULL AND origem = 'manual' AND movimento_banco_id IS NULL;
  UPDATE erp_receber
     SET valor_pago = 0,
         adquirente_id = '35c833aa-4d17-44b9-9999-a2cfe96edfa3'::uuid,  -- maquininha SICREDI da Gean
         conciliado = false, movimento_banco_id = NULL, updated_at = now()
   WHERE id = '91b1729c-8fa4-4f49-9f2d-03eb0ae8cda9'::uuid
     AND company_id = c_company;

  -- ---------- (1) cliente genérico do pré-sistema (idempotente) ----------
  SELECT id INTO v_cli FROM erp_clientes
    WHERE company_id=c_company AND nome_fantasia=c_generic AND excluido_em IS NULL
    ORDER BY created_at LIMIT 1;
  IF v_cli IS NULL THEN
    INSERT INTO erp_clientes (company_id, nome_fantasia, razao_social, tipo_pessoa, ativo, observacao)
    VALUES (c_company, c_generic, c_generic, 'PJ', true,
            'Cliente agregador das vendas em cartão Sicredi feitas antes do ERP (one-shot de conciliação).')
    RETURNING id INTO v_cli;
  END IF;

  -- ---------- (2) títulos pré-sistema (idempotente por ref_externa) ----------
  FOR r IN SELECT * FROM _pre LOOP
    SELECT id INTO v_tid FROM erp_receber
      WHERE company_id=c_company AND ref_externa_sistema='sicredi_presistema' AND ref_externa_id=r.comp
        AND deleted_at IS NULL LIMIT 1;
    IF v_tid IS NULL THEN
      INSERT INTO erp_receber (company_id, cliente_id, cliente_nome, descricao, categoria, valor,
              desconto, valor_taxa, valor_liquido, data_emissao, data_vencimento, data_competencia,
              forma_pagamento, status, observacoes, ref_externa_sistema, ref_externa_id)
      VALUES (c_company, v_cli, c_generic,
              'Vendas cartão Sicredi (pré-sistema) · comprovante '||r.comp, '1.01.01', r.valor,
              r.desconto, r.desconto, round(r.valor-r.desconto,2), r.emis, r.venc, DATE '2026-07-01',
              'cartao_credito', 'aberto', r.obs, 'sicredi_presistema', r.comp)
      RETURNING id INTO v_tid;
      v_pre := v_pre + 1;
    ELSE
      -- garante os campos (determinístico) caso título já exista de execução anterior
      UPDATE erp_receber SET desconto=r.desconto, valor_taxa=r.desconto, valor_liquido=round(r.valor-r.desconto,2),
             valor=r.valor, data_competencia=DATE '2026-07-01', cliente_id=v_cli
       WHERE id=v_tid;
    END IF;
    INSERT INTO _premap VALUES (r.comp, v_tid);
  END LOOP;

  -- ---------- (3) SYS: desconto/taxa/líquido nos títulos ----------
  FOR r IN SELECT * FROM _sysd LOOP
    UPDATE erp_receber
       SET desconto=r.desconto, valor_taxa=r.desconto, valor_liquido=round(r.valor-r.desconto,2),
           conta_bancaria_id=COALESCE(conta_bancaria_id, v_conta),
           updated_at=now()
     WHERE id=r.titulo;
    v_sys := v_sys + 1;
  END LOOP;

  -- ---------- (4) vínculos (idempotente) ----------
  -- agrega por (titulo,mov): se a MESMA parcela/título cair 2x no mesmo depósito,
  -- o vínculo soma (não sobrescreve) e segue idempotente (EXCLUDED já é a soma completa)
  FOR r IN SELECT titulo, mov, round(sum(liq),2) liq FROM _sysv GROUP BY titulo, mov LOOP
    INSERT INTO conciliacao_vinculo (movimento_id, company_id, lancamento_tabela, lancamento_id, valor_vinculado, criado_por)
    VALUES (r.mov, c_company, 'erp_receber', r.titulo, r.liq, NULL)
    ON CONFLICT (movimento_id, lancamento_tabela, lancamento_id) DO UPDATE SET valor_vinculado=EXCLUDED.valor_vinculado;
    v_vinc := v_vinc + 1;
  END LOOP;
  -- idem para pré-sistema: várias parcelas do MESMO comprovante no MESMO depósito
  -- compartilham UM título -> somam num vínculo só (antes, ON CONFLICT sobrescrevia e perdia liq)
  FOR r IN SELECT p.titulo, v.mov, round(sum(v.liq),2) liq FROM _prev v JOIN _premap p ON p.comp=v.comp GROUP BY p.titulo, v.mov LOOP
    INSERT INTO conciliacao_vinculo (movimento_id, company_id, lancamento_tabela, lancamento_id, valor_vinculado, criado_por)
    VALUES (r.mov, c_company, 'erp_receber', r.titulo, r.liq, NULL)
    ON CONFLICT (movimento_id, lancamento_tabela, lancamento_id) DO UPDATE SET valor_vinculado=EXCLUDED.valor_vinculado;
    v_vinc := v_vinc + 1;
  END LOOP;

  -- ---------- (5) ASSERT: soma dos vínculos por movimento bate com o depósito (menos o skip dos lumps) ----------
  FOR r IN SELECT * FROM _touch LOOP
    SELECT COALESCE(sum(valor_vinculado),0) INTO v_got
      FROM conciliacao_vinculo WHERE movimento_id=r.mov AND lancamento_tabela='erp_receber';
    -- único skip restante: Marssona 1/3 (278,12) já conciliada a um PIX dentro do lump 1dd1e5b2.
    -- a10a30d6 NÃO tem mais skip: a parte da Fernanda (968,19) agora é conciliada aqui também.
    v_skip := CASE r.mov
                WHEN '1dd1e5b2-500c-46c8-9787-b09698762b62'::uuid THEN 278.12
                ELSE 0 END;
    SELECT valor INTO v_exp FROM conciliacao_movimento WHERE id=r.mov;
    IF abs(v_got - round(v_exp - v_skip,2)) > 0.02 THEN
      RAISE EXCEPTION 'ASSERT vínculos: mov % soma % esperado % (skip %)', r.mov, v_got, round(v_exp-v_skip,2), v_skip;
    END IF;
  END LOOP;

  -- ---------- (6) marca os movimentos como conciliados ----------
  UPDATE conciliacao_movimento
     SET status='conciliado', match_origem=COALESCE(match_origem,'sicredi_oneshot'),
         match_aplicado_em=COALESCE(match_aplicado_em, now())
   WHERE id IN (SELECT mov FROM _touch) AND status='pendente';

  -- ---------- (7) sincroniza as baixas (data do extrato, líquido) em cada título ----------
  FOR v_tid IN SELECT titulo FROM _sysd UNION SELECT titulo FROM _premap LOOP
    PERFORM public.fn_receber_conciliacao_sync(v_tid);
  END LOOP;

  -- ---------- (8) marca os títulos como conciliados (flag/representação) ----------
  UPDATE erp_receber t SET conciliado=true, origem_baixa=COALESCE(origem_baixa,'conciliacao'),
         movimento_banco_id=COALESCE(t.movimento_banco_id, d.single_mov), updated_at=now()
    FROM _sysd d WHERE d.titulo=t.id;
  UPDATE erp_receber t SET conciliado=true, origem_baixa=COALESCE(origem_baixa,'conciliacao'), updated_at=now()
    FROM _premap p WHERE p.titulo=t.id;

  RETURN jsonb_build_object(
    'ok', true,
    'titulos_sys', v_sys,
    'titulos_pre', v_pre,
    'vinculos', v_vinc,
    'cliente_generico', v_cli,
    'obs', 'reexecutável; Fernanda 988 trocada p/ Sicredi líquido (sócia OK); não toca aluguel/Marssona-1-3 (listados na PR)'
  );
END $fn$;

REVOKE ALL ON FUNCTION public.fn__corrigir_gean_sicredi_baixas() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn__corrigir_gean_sicredi_baixas() FROM anon;
REVOKE ALL ON FUNCTION public.fn__corrigir_gean_sicredi_baixas() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn__corrigir_gean_sicredi_baixas() TO service_role;

-- roda a correção uma vez no deploy (idempotente; padrão fn__corrigir_*)
SELECT public.fn__corrigir_gean_sicredi_baixas();
