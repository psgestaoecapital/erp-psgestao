-- SÓ-DEMO · P&M tela 127 (Quadro branco) · req 16ef3723
-- Semeia notas no quadro branco da DEMO P&M para o recurso sair de "0 notas" e
-- poder ser provado ponta a ponta (geral / por cliente / por job), com 1 nota
-- já virada tarefa (mesmo efeito de fn_agency_whiteboard_virar_tarefa).
--
-- Aditivo e idempotente (ids fixos + ON CONFLICT DO NOTHING). TODA escrita é
-- guardada por companies.is_demo = true na empresa DEMO P&M
-- (b0700000-0000-4000-a000-000000000002). Não toca estrutura nem dado real.
-- RD-38: prova de antes/depois no corpo da PR.

DO $$
DECLARE
  v_demo    uuid := 'b0700000-0000-4000-a000-000000000002';
  v_cli_a   uuid := '9c62b44a-c827-48df-9ea4-1037d52909a0'; -- Café Serra Azul
  v_cli_b   uuid := '849c2360-501e-4e62-b4d9-879531a5d0ab'; -- Academia Pulso
  v_job     uuid := '9b4685d3-cf02-4ffb-b5ee-8a2f992cfe50'; -- Bom dia com café coado
  v_tarefa  uuid := 'c1d70127-0000-4000-9001-000000000001';
BEGIN
  -- trava SÓ-DEMO: só roda se a empresa alvo for mesmo DEMO
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_demo AND is_demo = true) THEN
    RAISE NOTICE 'empresa % não é DEMO — seed ignorado', v_demo;
    RETURN;
  END IF;

  -- confere que os vínculos existem na DEMO (não inventa id; cliente_id → agency_clientes)
  IF NOT EXISTS (SELECT 1 FROM public.agency_clientes WHERE id = v_cli_a AND company_id = v_demo)
     OR NOT EXISTS (SELECT 1 FROM public.agency_clientes WHERE id = v_cli_b AND company_id = v_demo)
     OR NOT EXISTS (SELECT 1 FROM public.agency_jobs WHERE id = v_job  AND company_id = v_demo) THEN
    RAISE NOTICE 'vínculos da DEMO ausentes — seed ignorado';
    RETURN;
  END IF;

  -- 5 notas: 2 geral, 2 por cliente, 1 por job
  INSERT INTO public.agency_whiteboard_nota (id, company_id, texto, cor, pos_x, pos_y, cliente_id, job_id)
  VALUES
    ('c1d70127-0000-4000-9000-000000000001', v_demo,
     'Ideias da semana: testar carrossel curto (até 5 cards) nos clientes de varejo.',
     'amarelo', 40,  40,  NULL,    NULL),
    ('c1d70127-0000-4000-9000-000000000002', v_demo,
     'Combinar com o time: toda peça aprovada vira post agendado no mesmo dia.',
     'laranja', 300, 60,  NULL,    NULL),
    ('c1d70127-0000-4000-9000-000000000003', v_demo,
     'Café Serra Azul: fotografar o novo grão para os stories de lançamento.',
     'azul',    60,  240, v_cli_a, NULL),
    ('c1d70127-0000-4000-9000-000000000004', v_demo,
     'Academia Pulso: planejar série de vídeos curtos de treino para o Reels.',
     'verde',   320, 260, v_cli_b, NULL),
    ('c1d70127-0000-4000-9000-000000000005', v_demo,
     'Bom dia com café coado: revisar legenda e marcar a @ do parceiro antes de subir.',
     'rosa',    120, 440, NULL,    v_job)
  ON CONFLICT (id) DO NOTHING;

  -- a nota do job (…005) vira tarefa — mesmo efeito de fn_agency_whiteboard_virar_tarefa
  INSERT INTO public.agency_tarefas (id, company_id, job_id, titulo, descricao, status)
  VALUES (v_tarefa, v_demo, v_job,
          left('Bom dia com café coado: revisar legenda e marcar a @ do parceiro antes de subir.', 200),
          'Bom dia com café coado: revisar legenda e marcar a @ do parceiro antes de subir.',
          'pendente')
  ON CONFLICT (id) DO NOTHING;

  UPDATE public.agency_whiteboard_nota
     SET tarefa_id = v_tarefa, atualizado_em = now()
   WHERE id = 'c1d70127-0000-4000-9000-000000000005'
     AND company_id = v_demo
     AND tarefa_id IS NULL;
END $$;
