-- pm · tela 124 (Cobrança · modo profissional liberal/solo) · req 51294e34
-- INTAKE / QUESTIONÁRIO DE ONBOARDING + agendamento de reunião de kickoff.
-- Fatia 1 (banco): registro de onboarding por cliente — o questionário de entrada (marca, objetivos, público,
-- concorrentes, tom de voz, acessos) + a data da reunião de kickoff. É PM-OWNED e aditivo: NÃO toca a agenda
-- núcleo (a criação do evento com origem_modulo='pm' fica para a fatia seguinte, que reaproveita a agenda).
-- 100% ADITIVO: 1 tabela nova + 3 RPCs (salvar/listar/excluir) + ajuda "?". Sem UPDATE/DELETE em dado de cliente.
-- Segurança: RLS por company_id, REVOKE anon/PUBLIC, guarda de empresa (get_user_company_ids) em toda RPC.

-- 1) Tabela de onboarding (um registro por cliente da empresa)
create table if not exists public.pm_onboarding (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null,
  cliente_id     uuid,                                   -- agency_clientes (pode começar sem cliente definido)
  titulo         text not null,
  respostas      jsonb not null default '{}'::jsonb,     -- respostas do questionário (livre/estruturado)
  status         text not null default 'rascunho'
                   check (status in ('rascunho','enviado','respondido','concluido')),
  reuniao_em     timestamptz,                            -- reunião de kickoff agendada (fatia 2 cria o evento na agenda)
  observacao     text,
  criado_por     uuid,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  deleted_at     timestamptz
);

create index if not exists idx_pm_onboarding_company
  on public.pm_onboarding (company_id)
  where deleted_at is null;

comment on table public.pm_onboarding is
  'Onboarding do cliente (tela 124 · solo): questionário de entrada + reunião de kickoff. PM-owned; a fatia 2 cria o evento na agenda com origem_modulo=pm.';

-- 2) RLS: só a própria empresa; nada para anon/PUBLIC
alter table public.pm_onboarding enable row level security;
alter table public.pm_onboarding force row level security;

revoke all on table public.pm_onboarding from anon, public;
grant select on table public.pm_onboarding to authenticated;

drop policy if exists pm_onboarding_sel on public.pm_onboarding;
create policy pm_onboarding_sel on public.pm_onboarding
  for select to authenticated
  using (company_id in (select get_user_company_ids()));
-- (escrita só pelas RPCs SECURITY DEFINER abaixo)

-- 3) RPC: listar onboardings ativos da empresa
create or replace function public.fn_pm_onboarding_listar(p_company_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_itens jsonb;
begin
  if p_company_id is null or p_company_id not in (select get_user_company_ids()) then
    return jsonb_build_object('ok', false, 'erro', 'Sem permissão para esta empresa.');
  end if;

  select coalesce(jsonb_agg(o order by o.atualizado_em desc), '[]'::jsonb) into v_itens
  from (
    select id, cliente_id, titulo, respostas, status, reuniao_em, observacao, atualizado_em
    from public.pm_onboarding
    where company_id = p_company_id and deleted_at is null
  ) o;

  return jsonb_build_object('ok', true, 'itens', v_itens);
end;
$$;

-- 4) RPC: salvar (criar ou atualizar) — idempotente por id
create or replace function public.fn_pm_onboarding_salvar(
  p_company_id uuid,
  p_titulo     text,
  p_cliente_id uuid     default null,
  p_respostas  jsonb    default null,
  p_status     text     default null,
  p_reuniao_em timestamptz default null,
  p_observacao text     default null,
  p_id         uuid     default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid    uuid := auth.uid();
  v_id     uuid;
  v_status text := coalesce(nullif(btrim(p_status), ''), 'rascunho');
begin
  if p_company_id is null or p_company_id not in (select get_user_company_ids()) then
    return jsonb_build_object('ok', false, 'erro', 'Sem permissão para esta empresa.');
  end if;
  if coalesce(btrim(p_titulo), '') = '' then
    return jsonb_build_object('ok', false, 'erro', 'Informe um título para o onboarding.');
  end if;
  if v_status not in ('rascunho','enviado','respondido','concluido') then
    return jsonb_build_object('ok', false, 'erro', 'Situação do onboarding inválida.');
  end if;
  -- o cliente, quando informado, tem de ser da mesma empresa
  if p_cliente_id is not null
     and not exists (select 1 from public.agency_clientes c where c.id = p_cliente_id and c.company_id = p_company_id) then
    return jsonb_build_object('ok', false, 'erro', 'Cliente não encontrado nesta empresa.');
  end if;

  if p_id is not null then
    update public.pm_onboarding
       set titulo = p_titulo,
           cliente_id = p_cliente_id,
           respostas = coalesce(p_respostas, '{}'::jsonb),
           status = v_status,
           reuniao_em = p_reuniao_em,
           observacao = p_observacao,
           deleted_at = null,
           atualizado_em = now()
     where id = p_id and company_id = p_company_id
     returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false, 'erro', 'Onboarding não encontrado nesta empresa.');
    end if;
  else
    insert into public.pm_onboarding
      (company_id, cliente_id, titulo, respostas, status, reuniao_em, observacao, criado_por)
    values
      (p_company_id, p_cliente_id, p_titulo, coalesce(p_respostas, '{}'::jsonb), v_status, p_reuniao_em, p_observacao, v_uid)
    returning id into v_id;
  end if;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- 5) RPC: excluir (soft delete)
create or replace function public.fn_pm_onboarding_excluir(p_company_id uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_id uuid;
begin
  if p_company_id is null or p_company_id not in (select get_user_company_ids()) then
    return jsonb_build_object('ok', false, 'erro', 'Sem permissão para esta empresa.');
  end if;

  update public.pm_onboarding
     set deleted_at = now(), atualizado_em = now()
   where id = p_id and company_id = p_company_id and deleted_at is null
   returning id into v_id;

  if v_id is null then
    return jsonb_build_object('ok', false, 'erro', 'Onboarding não encontrado nesta empresa.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.fn_pm_onboarding_listar(uuid) from anon, public;
revoke all on function public.fn_pm_onboarding_salvar(uuid, text, uuid, jsonb, text, timestamptz, text, uuid) from anon, public;
revoke all on function public.fn_pm_onboarding_excluir(uuid, uuid) from anon, public;
grant execute on function public.fn_pm_onboarding_listar(uuid) to authenticated;
grant execute on function public.fn_pm_onboarding_salvar(uuid, text, uuid, jsonb, text, timestamptz, text, uuid) to authenticated;
grant execute on function public.fn_pm_onboarding_excluir(uuid, uuid) to authenticated;

-- 6) RD-95: chaves de ajuda "?" do bloco novo (aditivo e idempotente)
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.cobranca.onboarding', '/dashboard/pm/cobranca', 'Onboarding', 'Onboarding do cliente',
   'Nada a preencher: é a lista de onboardings de clientes desta empresa.',
   'Organiza a entrada de cada cliente novo: o questionário inicial e a reunião de kickoff, para começar o trabalho sem perder nada.',
   'Fechou um cliente? Crie o onboarding, mande o questionário e marque a reunião de kickoff.',
   'Onboarding não é proposta nem contrato: é o combinado inicial para começar bem o trabalho.',
   'pm', 50, 1, 'publicado'),
  ('pm.cobranca.onboarding_titulo', '/dashboard/pm/cobranca', 'Onboarding', 'Título',
   'Dê um nome curto para reconhecer o onboarding (ex.: o nome do cliente).',
   'Identifica o onboarding na lista.',
   'Ex.: "Onboarding — Loja X".',
   'Sem título o onboarding não salva — a tela avisa qual campo falta.',
   'pm', 51, 1, 'publicado'),
  ('pm.cobranca.onboarding_reuniao', '/dashboard/pm/cobranca', 'Onboarding', 'Reunião de kickoff',
   'Data e hora da reunião de início com o cliente.',
   'Marca o kickoff do trabalho; na próxima fatia essa reunião vai para a sua agenda.',
   'Ex.: próxima terça às 10h.',
   'Marcar a reunião antes de o cliente confirmar disponibilidade.',
   'pm', 52, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, status = excluded.status,
  atualizado_em = now();
