-- pm · tela 124 (Cobrança · modo profissional liberal/solo) · req 51294e34 · FATIA 3 (banco)
-- A reunião de kickoff do onboarding vira um EVENTO NA AGENDA com origem_modulo='pm'.
-- REAPROVEITA a agenda genérica do núcleo (public.erp_agendamento): NÃO altera a tabela nem suas funções.
-- 100% ADITIVO: 1 coluna nova na tabela PM-owned pm_onboarding (ponteiro para o evento) + 1 RPC nova
-- (agendar/reagendar idempotente) + 1 chave de ajuda "?". A RPC de listar passa a devolver o id do evento.
-- Segurança: função SECURITY DEFINER valida a empresa (get_user_company_ids) e o id recebido; REVOKE anon/PUBLIC.
-- Sem UPDATE/DELETE em dado de cliente: só cria/atualiza o evento da própria empresa e o ponteiro no onboarding.

-- 1) Ponteiro do onboarding para o evento de agenda (idempotência: não duplica o kickoff)
alter table public.pm_onboarding
  add column if not exists agenda_evento_id uuid;

comment on column public.pm_onboarding.agenda_evento_id is
  'Evento de agenda (erp_agendamento, origem_modulo=pm) criado a partir da reunião de kickoff. NULL = ainda não enviado para a agenda.';

-- 2) Listar passa a expor o ponteiro do evento (sem mudar a assinatura: continua jsonb)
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
    select id, cliente_id, titulo, respostas, status, reuniao_em, observacao, agenda_evento_id, atualizado_em
    from public.pm_onboarding
    where company_id = p_company_id and deleted_at is null
  ) o;

  return jsonb_build_object('ok', true, 'itens', v_itens);
end;
$$;

-- Guarda da função de leitura (SECURITY DEFINER): fecha anon/PUBLIC e mantém só o usuário logado.
revoke all on function public.fn_pm_onboarding_listar(uuid) from anon, public;
grant execute on function public.fn_pm_onboarding_listar(uuid) to authenticated;

-- 3) Enviar a reunião de kickoff para a agenda (criar ou reagendar — idempotente por onboarding)
create or replace function public.fn_pm_onboarding_agendar_kickoff(
  p_company_id uuid,
  p_id         uuid
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid       uuid := auth.uid();
  v_onb       public.pm_onboarding%rowtype;
  v_cli_nome  text;
  v_resp_id   uuid;
  v_ev_id     uuid;
  v_data      date;
  v_hora      time;
  v_titulo    text;
  v_acao      text;
begin
  if p_company_id is null or p_company_id not in (select get_user_company_ids()) then
    return jsonb_build_object('ok', false, 'erro', 'Sem permissão para esta empresa.');
  end if;

  select * into v_onb
  from public.pm_onboarding
  where id = p_id and company_id = p_company_id and deleted_at is null;

  if not found then
    return jsonb_build_object('ok', false, 'erro', 'Onboarding não encontrado nesta empresa.');
  end if;

  if v_onb.reuniao_em is null then
    return jsonb_build_object('ok', false,
      'erro', 'Marque a data da reunião de kickoff no onboarding antes de enviar para a agenda.');
  end if;

  v_data   := (v_onb.reuniao_em at time zone 'America/Sao_Paulo')::date;
  v_hora   := (v_onb.reuniao_em at time zone 'America/Sao_Paulo')::time;
  v_titulo := 'Kickoff — ' || coalesce(nullif(btrim(v_onb.titulo), ''), 'Onboarding');

  -- nome e responsável do cliente (quando informado) — sempre da mesma empresa
  if v_onb.cliente_id is not null then
    select coalesce(nullif(btrim(c.nome_fantasia), ''), c.nome), c.responsavel_id
      into v_cli_nome, v_resp_id
    from public.agency_clientes c
    where c.id = v_onb.cliente_id and c.company_id = p_company_id;
  end if;

  -- idempotência: se já há evento vivo (não cancelado), reagenda; senão cria
  if v_onb.agenda_evento_id is not null
     and exists (
       select 1 from public.erp_agendamento a
       where a.id = v_onb.agenda_evento_id
         and a.company_id = p_company_id
         and a.status <> 'cancelado'
     ) then
    update public.erp_agendamento
       set titulo        = v_titulo,
           cliente_id    = v_onb.cliente_id,
           cliente_nome  = v_cli_nome,
           responsavel_id = coalesce(v_resp_id, responsavel_id),
           data          = v_data,
           hora_inicio   = v_hora,
           dados         = coalesce(dados, '{}'::jsonb)
                             || jsonb_build_object('onboarding_id', v_onb.id, 'origem', 'onboarding-kickoff')
     where id = v_onb.agenda_evento_id and company_id = p_company_id
     returning id into v_ev_id;
    v_acao := 'atualizado';
  else
    insert into public.erp_agendamento(
      company_id, origem_modulo, titulo, cliente_id, cliente_nome,
      responsavel_id, data, hora_inicio, dados, observacao, created_by
    ) values (
      p_company_id, 'pm', v_titulo, v_onb.cliente_id, v_cli_nome,
      v_resp_id, v_data, v_hora,
      jsonb_build_object('onboarding_id', v_onb.id, 'origem', 'onboarding-kickoff'),
      'Reunião de kickoff do onboarding do cliente.', v_uid
    ) returning id into v_ev_id;

    update public.pm_onboarding
       set agenda_evento_id = v_ev_id, atualizado_em = now()
     where id = v_onb.id and company_id = p_company_id;
    v_acao := 'criado';
  end if;

  return jsonb_build_object('ok', true, 'evento_id', v_ev_id, 'acao', v_acao, 'data', v_data);
end;
$$;

revoke all on function public.fn_pm_onboarding_agendar_kickoff(uuid, uuid) from anon, public;
grant execute on function public.fn_pm_onboarding_agendar_kickoff(uuid, uuid) to authenticated;

-- 4) RD-95: ajuda "?" do botão "Enviar para a agenda" (aditivo e idempotente)
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.cobranca.onboarding_agenda', '/dashboard/pm/cobranca', 'Onboarding', 'Enviar para a agenda',
   'Nada a preencher: clique para levar a reunião de kickoff deste onboarding para a sua agenda.',
   'Cria o compromisso de kickoff na agenda (módulo P&M) sem redigitar nada. Clicar de novo reagenda o mesmo evento, nunca duplica.',
   'Marcou o kickoff para terça às 10h? Clique em "Enviar para a agenda" e ele aparece na sua agenda.',
   'Enviar sem antes marcar a data da reunião de kickoff — a tela avisa que falta a data.',
   'pm', 53, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, status = excluded.status,
  atualizado_em = now();
