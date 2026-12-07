-- pm · tela 124 (Cobrança · modo profissional liberal/solo) · req 51294e34 · SEED SÓ-DEMO
-- Semeia 1–2 onboardings na DEMO P&M (b0700000-0000-4000-a000-000000000002) com DATA DE KICKOFF,
-- para dar prova ao botão "Enviar para a agenda" (fn_pm_onboarding_agendar_kickoff, #8033) assim que ele publicar.
-- 100% SÓ-DEMO e ADITIVO: toda escrita é guardada por companies.is_demo = true E pelo id da DEMO P&M.
-- Idempotente: ids fixos no namespace b0700000 + ON CONFLICT (id) DO NOTHING. Não toca dado de cliente real.
-- Sem DDL de estrutura, sem RLS/permissão, sem dinheiro. Clientes citados são fictícios da própria DEMO.

do $$
declare
  v_company constant uuid := 'b0700000-0000-4000-a000-000000000002';
  v_is_demo boolean;
begin
  -- trava de segurança: só executa se a empresa for realmente DEMO
  select is_demo into v_is_demo from public.companies where id = v_company;
  if coalesce(v_is_demo, false) is not true then
    raise notice 'pm_onboarding seed: empresa % não é DEMO — nada semeado', v_company;
    return;
  end if;

  -- Onboarding 1: cliente recorrente (Academia Pulso) — questionário respondido, kickoff daqui a 3 dias
  insert into public.pm_onboarding (id, company_id, cliente_id, titulo, respostas, status, reuniao_em, observacao)
  select
    'b0700000-0000-4000-a0b1-000000000001'::uuid,
    v_company,
    '849c2360-501e-4e62-b4d9-879531a5d0ab'::uuid,
    'Onboarding — Academia Pulso',
    jsonb_build_object(
      'marca',         'Academia Pulso — energia e constância',
      'objetivos',     'Crescer matrículas no verão e ativar a base inativa',
      'publico',       'Adultos 25–45 da região, foco em saúde e rotina',
      'concorrentes',  'Academias de bairro e apps de treino',
      'tom_de_voz',    'Motivador, direto, sem jargão fitness exagerado',
      'acessos',       'Redes sociais e site entregues; falta o acesso ao agendador'
    ),
    'respondido',
    (now() + interval '3 days')::date + time '10:00',
    'Reunião de kickoff marcada; confirmar a sala com o cliente.'
  where exists (select 1 from public.companies c where c.id = v_company and c.is_demo = true)
  on conflict (id) do nothing;

  -- Onboarding 2: cliente novo (Café Serra Azul) — ainda respondendo, kickoff daqui a 7 dias
  insert into public.pm_onboarding (id, company_id, cliente_id, titulo, respostas, status, reuniao_em, observacao)
  select
    'b0700000-0000-4000-a0b1-000000000002'::uuid,
    v_company,
    '9c62b44a-c827-48df-9ea4-1037d52909a0'::uuid,
    'Onboarding — Café Serra Azul',
    jsonb_build_object(
      'marca',         'Café Serra Azul — café de origem, clima de serra',
      'objetivos',     'Divulgar o espaço novo e o cardápio de inverno',
      'publico',       'Famílias e turistas de fim de semana',
      'concorrentes',  'Cafeterias da região e padarias gourmet',
      'tom_de_voz',    'Aconchegante, afetivo, próximo',
      'acessos',       'Aguardando o acesso ao perfil e às fotos do espaço'
    ),
    'enviado',
    (now() + interval '7 days')::date + time '14:30',
    'Questionário enviado; cliente ainda respondendo os acessos.'
  where exists (select 1 from public.companies c where c.id = v_company and c.is_demo = true)
  on conflict (id) do nothing;
end $$;
