-- P&M · tela 135 (relógio / tempo padrão) · SÓ-DEMO · RD-38
-- Semeia etapas CONCLUÍDAS do serviço "Post feed" na DEMO P&M (b0700000-…0002) para que o
-- tempo padrão aprendido (fn_pm_servico_etapa_tempo_padrao, mediana por etapa madura em 4 semanas)
-- deixe de voltar vazio e possa ser demonstrado na previsão de estouro (#7328) e no preço sugerido.
-- 5 jobs reais da DEMO × 6 etapas padrão = 5 amostras por etapa (≥4 = maduro).
--
-- Aditiva e idempotente (NOT EXISTS por job+servico_etapa). Guardada por companies.is_demo = true;
-- durações fixas por etapa (medianas estáveis), concluídas dentro da janela de 4 semanas.
-- Sem DDL de estrutura e sem toque em dado de cliente real.
DO $$
DECLARE v_company uuid := 'b0700000-0000-4000-a000-000000000002';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = v_company AND is_demo = true) THEN
    RAISE NOTICE 'empresa % não é DEMO; seed de etapas concluídas ignorado', v_company;
    RETURN;
  END IF;
  -- os jobs e as etapas padrão de referência precisam existir
  IF NOT EXISTS (SELECT 1 FROM agency_servico_etapa WHERE id = 'd450c916-3bf4-4375-8b83-da4bdce4a999' AND company_id = v_company) THEN
    RAISE NOTICE 'etapas padrão de referência ausentes na DEMO; seed ignorado';
    RETURN;
  END IF;

  -- iniciada_em/concluida_em escolhidos para que (concluída − iniciada) = a duração-alvo em horas;
  -- cada job concluído em um dia diferente dos últimos ~4 semanas; dur[idx] é a duração daquele job.
  INSERT INTO agency_job_etapa (company_id, job_id, servico_etapa_id, nome, ordem, medir_tempo, situacao, iniciada_em, concluida_em)
  SELECT v_company, j.job_id, et.se_id, et.nome, et.ordem, true, 'concluida',
         (now() - make_interval(days => j.dias)) - make_interval(mins => round(et.dur[j.idx] * 60)::int),
         (now() - make_interval(days => j.dias))
  FROM (VALUES
    ('eb8da13a-abdb-4702-a986-08380deb63df'::uuid, 1,  3),
    ('4f1d2e04-f5c4-48ad-9506-49254664694b'::uuid, 2,  7),
    ('193181c5-91b0-4b35-ba07-38653cfe5c27'::uuid, 3, 11),
    ('f9f8a1d3-1260-414c-ae74-8ae9e2be6754'::uuid, 4, 15),
    ('05ed82e8-1b70-4311-8d4b-85ece06da761'::uuid, 5, 19)
  ) AS j(job_id, idx, dias)
  CROSS JOIN (VALUES
    ('d450c916-3bf4-4375-8b83-da4bdce4a999'::uuid, 'Briefing',             1, ARRAY[1.0, 1.5, 1.5, 2.0, 1.5]),
    ('b0874f1e-ad3f-4a45-bdf3-492a7db84d2b'::uuid, 'Criação',              2, ARRAY[3.5, 4.0, 4.0, 4.5, 4.0]),
    ('7d6fa493-aa5c-46d6-bccb-a603beb39dba'::uuid, 'Revisão interna',      3, ARRAY[0.75, 1.0, 1.0, 1.25, 1.0]),
    ('de94d684-772e-405a-940c-eb0db5c0d626'::uuid, 'Aprovação do cliente', 4, ARRAY[1.5, 2.0, 2.0, 2.5, 2.0]),
    ('8caa49c0-a767-4195-b478-0ec307effe98'::uuid, 'Ajustes finais',       5, ARRAY[1.0, 1.5, 1.5, 2.0, 1.5]),
    ('0fab8aa2-05e3-462f-9aa0-5aa9e7e7ec90'::uuid, 'Publicação',           6, ARRAY[0.25, 0.5, 0.5, 0.75, 0.5])
  ) AS et(se_id, nome, ordem, dur)
  WHERE NOT EXISTS (
    SELECT 1 FROM agency_job_etapa e2 WHERE e2.job_id = j.job_id AND e2.servico_etapa_id = et.se_id
  );
END $$;
