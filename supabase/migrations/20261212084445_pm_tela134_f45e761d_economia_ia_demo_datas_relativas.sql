-- P&M · tela 134 (req f45e761d) · manutenção SÓ-DEMO — "Mapa de alavancas por etapa": datas RELATIVAS
--
-- A seed #8369 (20261212051045) deu a base dos dois lados (COM IA × SEM IA) na etapa "Criação" da DEMO
-- "Agência (P&M) - DEMO" com datas FIXAS em 2026-11-30. O painel /dashboard/pm/produtividade-5x filtra as peças
-- por janela (fn_pm_pecas_ia_resumo: created_at::date entre p_desde e p_ate; presets 30 dias / Este mês / 90 dias /
-- 12 meses). Com as datas cravadas em 30/11, a partir de 31/12 o preset "30 dias" perde a base e o Mapa volta a
-- mostrar "Sem base por etapa ainda" (rodada 66 do Eng. Chefe, 10/12).
--
-- Esta migração reancora as MESMAS 2 etapas e 2 peças a uma data recente RELATIVA ao momento da aplicação
-- (date_trunc('day', now()) - 2 dias), mantendo a janela de tempo das etapas coerente com o created_at das peças
-- (a peça precisa cair dentro de [iniciada_em, concluida_em] da etapa para ser creditada — LATERAL de
-- fn_pm_pecas_ia_resumo). Assim a economia volta a aparecer em TODOS os presets (30 dias, Este mês e 90 dias).
--   • etapa "Criação" A (1h cronometrada, base+09:00..+10:00) · peça v2 COM IA em base+09:30 → 1,00 h/peça com IA
--   • etapa "Criação" B (3h cronometrada, base+11:00..+14:00) · peça v1 SEM IA em base+12:00 → 3,00 h/peça sem IA
-- Resultado por_etapa "Criação": com_ia=1 · sem_ia=1 · horas_com=1,00 · horas_sem=3,00 → economia (3−1)×1 = 2 h.
--
-- Prova (replicando por_etapa de fn_pm_pecas_ia_resumo na DEMO, janela dos últimos 30 dias, em transação desfeita):
--   etapa_nome "Criação" → com_ia=1 · sem_ia=1 · horas_peca_com=1.00 · horas_peca_sem=3.00
--
-- SÓ-DEMO: toda escrita é guardada pelo id exato da empresa DEMO + companies.is_demo = true (nunca toca dado de
-- cliente real). ADITIVA/IDEMPOTENTE (RD-52/RD-55): não cria/altera estrutura, RLS nem grant; reexecução reancora
-- aos mesmos offsets relativos. Mesmos ids da #8369 (atualiza no lugar). so-demo.
-- Code: desenvolvedor_5_g

DO $$
DECLARE
  v_company constant uuid := 'b0700000-0000-4000-a000-000000000002';
  v_job     constant uuid := '8d0fe1cd-1bee-4de8-9546-f3a049ad7bb4';
  v_base    timestamptz := date_trunc('day', now()) - interval '2 days';
BEGIN
  -- guarda dura: só roda se a empresa é DEMO e o job é dela
  IF NOT EXISTS (
    SELECT 1 FROM public.companies c
    JOIN public.agency_jobs j ON j.company_id = c.id
    WHERE c.id = v_company AND c.is_demo = true AND j.id = v_job
  ) THEN
    RAISE NOTICE 'seed f45e761d (datas relativas) ignorada: empresa não-DEMO ou job ausente';
    RETURN;
  END IF;

  -- etapa "Criação" A — 1h cronometrada (lado COM IA), base+09:00..+10:00
  INSERT INTO public.agency_job_etapa (id, company_id, job_id, nome, ordem, medir_tempo, situacao, iniciada_em, concluida_em)
  VALUES ('f45e761d-0001-4a00-a000-000000000001', v_company, v_job, 'Criação', 1, true, 'concluida',
          v_base + interval '9 hours', v_base + interval '10 hours')
  ON CONFLICT (id) DO UPDATE SET
    nome = EXCLUDED.nome, medir_tempo = EXCLUDED.medir_tempo, situacao = EXCLUDED.situacao,
    iniciada_em = EXCLUDED.iniciada_em, concluida_em = EXCLUDED.concluida_em, atualizado_em = now();

  -- etapa "Criação" B — 3h cronometrada (lado SEM IA), base+11:00..+14:00
  INSERT INTO public.agency_job_etapa (id, company_id, job_id, nome, ordem, medir_tempo, situacao, iniciada_em, concluida_em)
  VALUES ('f45e761d-0002-4a00-a000-000000000002', v_company, v_job, 'Criação', 2, true, 'concluida',
          v_base + interval '11 hours', v_base + interval '14 hours')
  ON CONFLICT (id) DO UPDATE SET
    nome = EXCLUDED.nome, medir_tempo = EXCLUDED.medir_tempo, situacao = EXCLUDED.situacao,
    iniciada_em = EXCLUDED.iniciada_em, concluida_em = EXCLUDED.concluida_em, atualizado_em = now();

  -- peça v2 "Bom dia com café coado" → COM IA, dentro da etapa A (base+09:30)
  UPDATE public.agency_job_peca_final
     SET feita_com_ia = true, created_at = v_base + interval '9 hours 30 minutes'
   WHERE id = '44efbd72-89c2-477e-b9df-ddf53168f309' AND company_id = v_company;

  -- peça v1 "Bom dia com café coado" → SEM IA, dentro da etapa B (base+12:00)
  UPDATE public.agency_job_peca_final
     SET feita_com_ia = false, created_at = v_base + interval '12 hours'
   WHERE id = '2d79b0c5-f853-4288-98ef-43fa59df4a81' AND company_id = v_company;
END $$;
