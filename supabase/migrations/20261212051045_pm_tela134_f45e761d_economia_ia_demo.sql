-- P&M · tela 134 (req f45e761d) · seed SÓ-DEMO — "Mapa de alavancas por etapa": fazer a economia de IA APARECER
--
-- Requisito f45e761d (tela 134 "Ganho de produtividade por IA · meta 4–5×", /dashboard/pm/produtividade-5x):
-- "Mapa de alavancas por etapa (briefing, planejamento, criação, revisão, publicação, relatório): onde a hora
--  ainda é manual e qual recurso de IA a reduz, com a economia em horas e R$ no mês."
--
-- A economia por etapa (fn_pm_pecas_ia_resumo.por_etapa) só aparece numa etapa que tenha base dos DOIS lados —
-- peças feitas COM IA e SEM IA, cada uma dentro de uma etapa cronometrada (medir_tempo) — e em que a hora/peça
-- com IA seja menor que a sem IA (RD-38: nada inventado, vem da duração cronometrada). A DEMO "Agência (P&M) - DEMO"
-- (b0700000-0000-4000-a000-000000000002) tem 2 peças finais do mesmo post, mas o job NÃO tem etapas cronometradas,
-- então toda peça caía em "Sem etapa" com horas nulas e o Mapa mostrava só "Sem base por etapa ainda".
--
-- Esta seed (idempotente) dá a base dos dois lados na etapa "Criação":
--   • etapa "Criação" A (1h cronometrada) com a peça v2 marcada COM IA  → 1,00 h/peça com IA
--   • etapa "Criação" B (3h cronometrada) com a peça v1 marcada SEM IA  → 3,00 h/peça sem IA
-- Resultado por_etapa "Criação": com_ia=1, sem_ia=1, horas/peça 1,00 × 3,00 → economia (3−1)×1 = 2 h no mês.
-- O nome "Criação" casa (sem acento, sem caixa) com a alavanca "Criação" do Mapa.
--
-- Prova (replicando a lógica de fn_pm_pecas_ia_resumo.por_etapa na DEMO, em transação desfeita):
--   etapa_nome "Criação" → com_ia=1 · sem_ia=1 · horas_com=1.00 · horas_sem=3.00
--
-- SÓ-DEMO: toda escrita é guardada pelo id exato da empresa DEMO + companies.is_demo = true (nunca toca dado de
-- cliente real). ADITIVA/IDEMPOTENTE (RD-52/RD-55): não cria/altera estrutura, RLS nem grant; reexecução define os
-- mesmos valores. Supersede a #7912 (que marcava as peças mas sem etapa cronometrada, então sem economia na tela).
-- so-demo.
-- Code: desenvolvedor_5_g

DO $$
DECLARE
  v_company constant uuid := 'b0700000-0000-4000-a000-000000000002';
  v_job     constant uuid := '8d0fe1cd-1bee-4de8-9546-f3a049ad7bb4';
BEGIN
  -- guarda dura: só roda se a empresa é DEMO e o job é dela
  IF NOT EXISTS (
    SELECT 1 FROM public.companies c
    JOIN public.agency_jobs j ON j.company_id = c.id
    WHERE c.id = v_company AND c.is_demo = true AND j.id = v_job
  ) THEN
    RAISE NOTICE 'seed f45e761d ignorada: empresa não-DEMO ou job ausente';
    RETURN;
  END IF;

  -- etapa "Criação" A — 1h cronometrada (lado COM IA)
  INSERT INTO public.agency_job_etapa (id, company_id, job_id, nome, ordem, medir_tempo, situacao, iniciada_em, concluida_em)
  VALUES ('f45e761d-0001-4a00-a000-000000000001', v_company, v_job, 'Criação', 1, true, 'concluida',
          '2026-11-30 00:00:00+00', '2026-11-30 01:00:00+00')
  ON CONFLICT (id) DO UPDATE SET
    nome = EXCLUDED.nome, medir_tempo = EXCLUDED.medir_tempo, situacao = EXCLUDED.situacao,
    iniciada_em = EXCLUDED.iniciada_em, concluida_em = EXCLUDED.concluida_em, atualizado_em = now();

  -- etapa "Criação" B — 3h cronometrada (lado SEM IA)
  INSERT INTO public.agency_job_etapa (id, company_id, job_id, nome, ordem, medir_tempo, situacao, iniciada_em, concluida_em)
  VALUES ('f45e761d-0002-4a00-a000-000000000002', v_company, v_job, 'Criação', 2, true, 'concluida',
          '2026-11-30 02:00:00+00', '2026-11-30 05:00:00+00')
  ON CONFLICT (id) DO UPDATE SET
    nome = EXCLUDED.nome, medir_tempo = EXCLUDED.medir_tempo, situacao = EXCLUDED.situacao,
    iniciada_em = EXCLUDED.iniciada_em, concluida_em = EXCLUDED.concluida_em, atualizado_em = now();

  -- peça v2 "Bom dia com café coado" → COM IA, dentro da etapa A (00:30)
  UPDATE public.agency_job_peca_final
     SET feita_com_ia = true, created_at = '2026-11-30 00:30:00+00'
   WHERE id = '44efbd72-89c2-477e-b9df-ddf53168f309' AND company_id = v_company;

  -- peça v1 "Bom dia com café coado" → SEM IA, dentro da etapa B (03:00)
  UPDATE public.agency_job_peca_final
     SET feita_com_ia = false, created_at = '2026-11-30 03:00:00+00'
   WHERE id = '2d79b0c5-f853-4288-98ef-43fa59df4a81' AND company_id = v_company;
END $$;
