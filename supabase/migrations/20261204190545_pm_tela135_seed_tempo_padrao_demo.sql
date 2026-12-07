-- pm · tela 135 · item 5 (tempo padrão aprendido em 4 semanas)
-- SÓ-DEMO · aditiva (INSERT-only) · idempotente
--
-- Problema: a DEMO P&M (b0700000-...0002) tinha 24 etapas e 0 concluídas, então
-- fn_pm_servico_etapa_tempo_padrao devolvia tudo imaturo (sem amostra) e o item 5
-- ("tempo padrão aprendido em 4 semanas") não podia ser demonstrado nem auditado.
--
-- Esta migration semeia 5 jobs históricos JÁ CONCLUÍDOS do serviço "Post feed" na
-- DEMO, com as 6 etapas concluídas dentro das últimas 4 semanas. Cada etapa-modelo
-- passa a ter 5 amostras -> `maduro = true`, com mediana de horas realista por etapa.
--
-- Segurança:
--  * Guardada por companies.is_demo = true (nunca toca empresa real / agência piloto).
--  * Jobs entram com status 'concluida' (status inativo): o gatilho trg_pm_bot_job_evento
--    NÃO emite aviso para job já concluído, então não gera ruído no bot da DEMO.
--  * agency_job_etapa não tem gatilho; só PK + FKs.
--  * INSERT-only, sem DDL, sem ALTER, sem UPDATE/DELETE em dado existente.
--  * Idempotente: se o 1º job-semente já existe, não faz nada.
--
-- Prova RD-38 (BEGIN/ROLLBACK na DEMO, antes do merge):
--   réplica da lógica de fn_pm_servico_etapa_tempo_padrao (por servico_etapa, 4 semanas):
--     Briefing            amostras=5 mediana=1.83h maduro=true
--     Criação             amostras=5 mediana=4.33h maduro=true
--     Revisão interna     amostras=5 mediana=1.33h maduro=true
--     Aprovação do cliente amostras=5 mediana=3.33h maduro=true
--     Ajustes finais      amostras=5 mediana=1.83h maduro=true
--     Publicação          amostras=5 mediana=0.83h maduro=true

DO $$
DECLARE
  v_company constant uuid := 'b0700000-0000-4000-a000-000000000002'; -- DEMO P&M
  v_servico constant uuid := '55af32b9-7b65-4ff6-ab2f-410d348a8d98'; -- serviço "Post feed" (6 etapas)
  v_is_demo boolean;
BEGIN
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_company;
  IF NOT COALESCE(v_is_demo, false) THEN
    RAISE NOTICE 'empresa % não é DEMO; seed de tempo padrão ignorado', v_company;
    RETURN;
  END IF;

  -- idempotência: se o 1º job-semente já existe, nada a fazer
  IF EXISTS (SELECT 1 FROM public.agency_jobs WHERE id = 'b0730135-0000-4000-a000-000000000001') THEN
    RETURN;
  END IF;

  -- confere que o serviço e as 6 etapas-modelo existem nesta DEMO (caso contrário, não semeia)
  IF NOT EXISTS (
    SELECT 1 FROM public.agency_servico s
     WHERE s.id = v_servico AND s.company_id = v_company
  ) THEN
    RAISE NOTICE 'serviço % não existe na DEMO %; seed ignorado', v_servico, v_company;
    RETURN;
  END IF;

  INSERT INTO public.agency_jobs
    (id, company_id, servico_id, titulo, status, data_inicio, data_prazo, data_entrega)
  VALUES
   ('b0730135-0000-4000-a000-000000000001', v_company, v_servico, 'Post feed — campanha novembro #1', 'concluida', date '2026-11-10', date '2026-11-11', date '2026-11-11'),
   ('b0730135-0000-4000-a000-000000000002', v_company, v_servico, 'Post feed — campanha novembro #2', 'concluida', date '2026-11-14', date '2026-11-15', date '2026-11-15'),
   ('b0730135-0000-4000-a000-000000000003', v_company, v_servico, 'Post feed — campanha novembro #3', 'concluida', date '2026-11-19', date '2026-11-20', date '2026-11-20'),
   ('b0730135-0000-4000-a000-000000000004', v_company, v_servico, 'Post feed — campanha novembro #4', 'concluida', date '2026-11-24', date '2026-11-25', date '2026-11-25'),
   ('b0730135-0000-4000-a000-000000000005', v_company, v_servico, 'Post feed — campanha novembro #5', 'concluida', date '2026-11-28', date '2026-11-29', date '2026-11-29')
  ON CONFLICT (id) DO NOTHING;

  -- 6 etapas concluídas por job (janela realista, variação leve de duração por job)
  INSERT INTO public.agency_job_etapa
    (company_id, job_id, servico_etapa_id, nome, ordem, medir_tempo, situacao, iniciada_em, concluida_em)
  SELECT v_company, j.job_id, se.id, se.nome, se.ordem, true, 'concluida',
         j.base + se.off_ini,
         j.base + se.off_ini + se.dur + ((j.idx - 1) * interval '10 min')
  FROM (VALUES
     ('b0730135-0000-4000-a000-000000000001'::uuid, 1, timestamptz '2026-11-10 09:00:00+00'),
     ('b0730135-0000-4000-a000-000000000002'::uuid, 2, timestamptz '2026-11-14 09:00:00+00'),
     ('b0730135-0000-4000-a000-000000000003'::uuid, 3, timestamptz '2026-11-19 09:00:00+00'),
     ('b0730135-0000-4000-a000-000000000004'::uuid, 4, timestamptz '2026-11-24 09:00:00+00'),
     ('b0730135-0000-4000-a000-000000000005'::uuid, 5, timestamptz '2026-11-28 09:00:00+00')
  ) AS j(job_id, idx, base)
  CROSS JOIN (VALUES
     ('d450c916-3bf4-4375-8b83-da4bdce4a999'::uuid, 'Briefing',             1, interval '0 h',  interval '1.5 h'),
     ('b0874f1e-ad3f-4a45-bdf3-492a7db84d2b'::uuid, 'Criação',              2, interval '2 h',  interval '4 h'),
     ('7d6fa493-aa5c-46d6-bccb-a603beb39dba'::uuid, 'Revisão interna',      3, interval '7 h',  interval '1 h'),
     ('de94d684-772e-405a-940c-eb0db5c0d626'::uuid, 'Aprovação do cliente', 4, interval '24 h', interval '3 h'),
     ('8caa49c0-a767-4195-b478-0ec307effe98'::uuid, 'Ajustes finais',       5, interval '28 h', interval '1.5 h'),
     ('0fab8aa2-05e3-462f-9aa0-5aa9e7e7ec90'::uuid, 'Publicação',           6, interval '30 h', interval '0.5 h')
  ) AS se(id, nome, ordem, off_ini, dur);
END $$;
