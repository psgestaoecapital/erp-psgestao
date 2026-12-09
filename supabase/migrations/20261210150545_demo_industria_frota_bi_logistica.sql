-- Auditoria diária 08/12 (Eng. Chefe) — Indústria, parte 3.
-- Sintoma: /dashboard/inteligencia/logistica da DEMO Indústria vinha VAZIO porque não havia rastreador
-- (0 dispositivos, 0 posições) embora a frota tenha 3 veículos cadastrados em erp_hub_frota_veiculo.
-- Esta migration semeia frota de rastreio SÓ-DEMO para a empresa Demonstração Indústria
-- (b0700000-0000-4000-a000-000000000005), para o BI de logística exibir dado de verdade.
--
-- Prova RD-38 (service_role, transação com ROLLBACK, antes/depois do fn_frota_rastreio_painel):
--   ANTES : kpis.total = 0, veiculos = []  (0 dispositivos)
--   DEPOIS: kpis = {total:3, em_movimento:1, ligado_parado:1, parado:1, sem_sinal:0, cadastrados:3,
--                   km_30d:271, km_hoje:159, custo_30d:1800}, divergencias.casados = 3, veiculos = 3
--
-- Aditiva, idempotente (ON CONFLICT / NOT EXISTS) e guardada por companies.is_demo = true: nunca toca
-- empresa real. Pareia os 3 dispositivos aos 3 veículos pela PLACA (fn_frota_rastreio_casamento,
-- método 'placa'), então o painel mostra os 3 como cadastrados/casados, sem divergência.

DO $$
DECLARE
  v_cid uuid := 'b0700000-0000-4000-a000-000000000005';
  v_ontem date := (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1;
BEGIN
  -- Trava de segurança: só semeia se a empresa for DEMO.
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_cid AND is_demo IS TRUE) THEN
    RAISE NOTICE 'Empresa % não é DEMO — seed de frota ignorado.', v_cid;
    RETURN;
  END IF;

  -- 1) Dispositivos de rastreio (placa casa com os veículos DEM1A01/DEM2B02/DEM3C03 da DEMO).
  INSERT INTO public.frota_rastreio_dispositivo (company_id, imei, nome, placa, tipo, ativado_em, visto_em, criado_em) VALUES
    (v_cid, 'DEMOIND000000001', 'Furgão frigorífico DEM1A01', 'DEM1A01', 'caminhao',    now() - interval '120 days', now(), now()),
    (v_cid, 'DEMOIND000000002', 'Furgão de entrega DEM2B02',  'DEM2B02', 'caminhao',    now() - interval '120 days', now(), now()),
    (v_cid, 'DEMOIND000000003', 'Caminhonete DEM3C03',        'DEM3C03', 'caminhonete', now() - interval '120 days', now(), now())
  ON CONFLICT (company_id, imei) DO NOTHING;

  -- 2) Posição atual de cada dispositivo (variedade: em movimento, ligado parado, parado).
  --    Só insere se a DEMO ainda não tem posições dos dispositivos semeados (idempotente por re-aplicação).
  IF NOT EXISTS (SELECT 1 FROM public.frota_rastreio_posicao WHERE company_id = v_cid AND imei LIKE 'DEMOIND%') THEN
    INSERT INTO public.frota_rastreio_posicao
      (company_id, imei, gps_em, servidor_em, latitude, longitude, velocidade_kmh, curso, ignicao, odometro, km_hoje, motorista, recebido_em) VALUES
      (v_cid, 'DEMOIND000000001', now() - interval '4 min',  now() - interval '4 min',  -23.5218, -46.5540, 46, 120, true,  184200, 83, 'Motorista Demo 1', now()),
      (v_cid, 'DEMOIND000000002', now() - interval '32 min', now() - interval '32 min', -23.5461, -46.6388,  0,   0, true,   98250, 54, 'Motorista Demo 2', now()),
      (v_cid, 'DEMOIND000000003', now() - interval '18 min', now() - interval '18 min', -23.5012, -46.4790,  0,   0, false,  47110, 22, 'Motorista Demo 3', now());
  END IF;

  -- 3) Km do dia anterior por dispositivo (alimenta km_30d / custo por km do painel).
  INSERT INTO public.frota_km_dia (company_id, imei, dia, km, fonte) VALUES
    (v_cid, 'DEMOIND000000001', v_ontem, 132, 'demo'),
    (v_cid, 'DEMOIND000000002', v_ontem,  88, 'demo'),
    (v_cid, 'DEMOIND000000003', v_ontem,  51, 'demo')
  ON CONFLICT (company_id, imei, dia) DO NOTHING;

  -- 4) Configuração do rastreio (cadência e última sincronização) — deixa o cabeçalho do painel coerente.
  INSERT INTO public.frota_rastreio_config (company_id, cadencia_min, copia_diaria_habilitada, ultima_sync_em, ultima_sync_ok_em, ultimo_status)
  VALUES (v_cid, 10, true, now(), now(), 'ok')
  ON CONFLICT (company_id) DO NOTHING;
END $$;
