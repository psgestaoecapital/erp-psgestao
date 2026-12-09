-- P&M · tela 121 (Equipe) · SÓ-DEMO · RD-38
-- Semeia a DEMO P&M (b0700000-0000-4000-a000-000000000002) com dados demonstráveis de
-- ausências/feriado, uma vaga futura com alocação provisória e habilidades da equipe,
-- para que a carga × capacidade e as abas de Ausências/Habilidades/Vagas tenham o que mostrar.
-- Fecha bab4e98b (vaga com alocação) e apoia 8f3e61b1 (capacidade desconta ausência) e c8e3a963.
--
-- Aditiva e idempotente (ids fixos + ON CONFLICT). Guardada por companies.is_demo = true:
-- em qualquer ambiente onde a empresa não seja DEMO, o seed é ignorado sem erro.
-- Não há DDL de estrutura nem toque em dado de cliente real.
DO $$
DECLARE
  v_company  uuid := 'b0700000-0000-4000-a000-000000000002';
  v_designer uuid := '5f5d93c7-c6ea-45da-9ce8-21de7fba1e31';
  v_social   uuid := '87531d88-5ac0-402c-b586-1fd44332b1ea';
  v_assist   uuid := '60ee7ecc-6d84-4cb6-ad90-a61a3574052a';
  v_diretor  uuid := 'c62c6936-634d-493f-bbcd-b1fbfb2aadb4';
  v_job      uuid := 'defb7419-e7a8-42ba-9bb6-18cbdcd3f130';
BEGIN
  -- trava de segurança: só age na empresa DEMO
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = v_company AND is_demo = true) THEN
    RAISE NOTICE 'empresa % não é DEMO; seed da tela 121 ignorado', v_company;
    RETURN;
  END IF;
  -- a equipe de referência precisa existir (evita FK quebrada em ambiente diferente)
  IF NOT EXISTS (SELECT 1 FROM agency_equipe WHERE id = v_designer AND company_id = v_company) THEN
    RAISE NOTICE 'equipe de referência ausente na DEMO; seed da tela 121 ignorado';
    RETURN;
  END IF;

  -- 2 ausências + 1 feriado (reduzem a capacidade da equipe na janela)
  INSERT INTO agency_ausencia (id, company_id, equipe_id, tipo, data_inicio, data_fim, motivo) VALUES
    ('b0700121-0000-4000-a000-0000000a0001', v_company, v_designer, 'ferias',      CURRENT_DATE + 3, CURRENT_DATE + 9, 'Férias programadas'),
    ('b0700121-0000-4000-a000-0000000a0002', v_company, v_social,   'afastamento', CURRENT_DATE + 1, CURRENT_DATE + 2, 'Afastamento médico'),
    ('b0700121-0000-4000-a000-0000000a0003', v_company, v_assist,   'feriado',     CURRENT_DATE + 5, CURRENT_DATE + 5, 'Feriado municipal')
  ON CONFLICT (id) DO NOTHING;

  -- 1 vaga futura com alocação provisória (reserva num trabalho real da DEMO antes de contratar)
  INSERT INTO agency_vaga_futura (id, company_id, titulo, habilidade, nivel_desejado, data_prevista, status, job_id, observacao) VALUES
    ('b0700121-0000-4000-a000-0000000b0001', v_company, 'Motion Designer', 'Motion / Animação', 3, CURRENT_DATE + 30, 'aberta', v_job,
     'Reserva provisória no job em produção enquanto a contratação não fecha')
  ON CONFLICT (id) DO NOTHING;

  -- habilidades da equipe (nível 1 a 3)
  INSERT INTO agency_equipe_habilidade (id, company_id, equipe_id, habilidade, nivel) VALUES
    ('b0700121-0000-4000-a000-0000000c0001', v_company, v_designer, 'Design gráfico',     3),
    ('b0700121-0000-4000-a000-0000000c0002', v_company, v_designer, 'Motion / Animação',  2),
    ('b0700121-0000-4000-a000-0000000c0003', v_company, v_social,   'Social media',       3),
    ('b0700121-0000-4000-a000-0000000c0004', v_company, v_social,   'Copywriting',        2),
    ('b0700121-0000-4000-a000-0000000c0005', v_company, v_assist,   'Atendimento',        3),
    ('b0700121-0000-4000-a000-0000000c0006', v_company, v_diretor,  'Gestão',             3)
  -- conserto-main: o alvo (id) não cobre o índice único parcial agency_equipe_habilidade_unica_viva
  -- (company_id, equipe_id, lower(habilidade)) WHERE excluido_em IS NULL; a DEMO já tem essas
  -- habilidades para as mesmas pessoas → 23505. ON CONFLICT sem alvo cobre qualquer árbitro.
  ON CONFLICT DO NOTHING;
END $$;
