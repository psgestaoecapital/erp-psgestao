-- pm · tela 4 · propostas: MODELOS DE ORÇAMENTO (req ff96f033 — quote-to-cash: modelos de orçamento)
-- Permite salvar um conjunto de itens + condições como MODELO reutilizável e aplicá-lo numa nova proposta,
-- sem redigitar. Banco apenas (a tela é fatia separada). 100% ADITIVO: cria 1 tabela nova e 3 RPCs novas.
-- NÃO toca agency_propostas / agency_proposta_itens nem qualquer dado de cliente. Não grava financeiro (GE):
-- um modelo é só um rascunho de itens da proposta; o dinheiro continua por evento na GE.
-- Segurança: RLS por company_id, REVOKE anon/PUBLIC, guarda de empresa (get_user_company_ids) em toda RPC.

-- 1) Tabela de modelos de orçamento (reutilizáveis por empresa)
create table if not exists public.agency_proposta_modelo (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null,
  nome               text not null,
  descricao          text,
  itens              jsonb not null default '[]'::jsonb,   -- mesmo formato de agency_propostas.itens
  condicao_pagamento text,
  observacoes        text,
  validade_dias      integer,                               -- validade padrão sugerida, em dias (opcional)
  ativo              boolean not null default true,
  criado_por         uuid,
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now(),
  deleted_at         timestamptz
);

create index if not exists idx_agency_proposta_modelo_company
  on public.agency_proposta_modelo (company_id)
  where deleted_at is null;

comment on table public.agency_proposta_modelo is
  'Modelos de orçamento reutilizáveis por empresa (tela 4 · propostas). Aplicar o modelo gera os itens de uma nova proposta, sem redigitar.';

-- 2) RLS: só a própria empresa; nada para anon/PUBLIC
alter table public.agency_proposta_modelo enable row level security;
alter table public.agency_proposta_modelo force row level security;

revoke all on table public.agency_proposta_modelo from anon, public;
grant select on table public.agency_proposta_modelo to authenticated;

drop policy if exists agency_proposta_modelo_sel on public.agency_proposta_modelo;
create policy agency_proposta_modelo_sel on public.agency_proposta_modelo
  for select to authenticated
  using (company_id in (select get_user_company_ids()));

-- (escrita só pelas RPCs SECURITY DEFINER abaixo)

-- 3) RPC: listar modelos ativos da empresa
create or replace function public.fn_pm_proposta_modelo_listar(p_company_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_modelos jsonb;
begin
  if p_company_id is null or p_company_id not in (select get_user_company_ids()) then
    return jsonb_build_object('ok', false, 'erro', 'Sem permissão para esta empresa.');
  end if;

  select coalesce(jsonb_agg(m order by m.atualizado_em desc), '[]'::jsonb) into v_modelos
  from (
    select id, nome, descricao, itens, condicao_pagamento, observacoes, validade_dias, atualizado_em
    from public.agency_proposta_modelo
    where company_id = p_company_id and deleted_at is null and ativo
  ) m;

  return jsonb_build_object('ok', true, 'modelos', v_modelos);
end;
$$;

-- 4) RPC: salvar (criar ou atualizar) um modelo — idempotente por id
create or replace function public.fn_pm_proposta_modelo_salvar(
  p_company_id        uuid,
  p_nome              text,
  p_itens             jsonb,
  p_descricao         text default null,
  p_condicao_pagamento text default null,
  p_observacoes       text default null,
  p_validade_dias     integer default null,
  p_modelo_id         uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if p_company_id is null or p_company_id not in (select get_user_company_ids()) then
    return jsonb_build_object('ok', false, 'erro', 'Sem permissão para esta empresa.');
  end if;
  if coalesce(btrim(p_nome), '') = '' then
    raise exception 'Informe um nome para o modelo de orçamento.' using errcode = 'P0001';
  end if;

  if p_modelo_id is not null then
    -- atualizar um modelo existente da mesma empresa (idempotente)
    update public.agency_proposta_modelo
       set nome = p_nome,
           descricao = p_descricao,
           itens = coalesce(p_itens, '[]'::jsonb),
           condicao_pagamento = p_condicao_pagamento,
           observacoes = p_observacoes,
           validade_dias = p_validade_dias,
           ativo = true,
           deleted_at = null,
           atualizado_em = now()
     where id = p_modelo_id and company_id = p_company_id
     returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false, 'erro', 'Modelo não encontrado nesta empresa.');
    end if;
  else
    insert into public.agency_proposta_modelo
      (company_id, nome, descricao, itens, condicao_pagamento, observacoes, validade_dias, criado_por)
    values
      (p_company_id, p_nome, p_descricao, coalesce(p_itens, '[]'::jsonb),
       p_condicao_pagamento, p_observacoes, p_validade_dias, v_uid)
    returning id into v_id;
  end if;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- 5) RPC: excluir (soft delete) um modelo da empresa
create or replace function public.fn_pm_proposta_modelo_excluir(p_company_id uuid, p_modelo_id uuid)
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

  update public.agency_proposta_modelo
     set ativo = false, deleted_at = now(), atualizado_em = now()
   where id = p_modelo_id and company_id = p_company_id and deleted_at is null
   returning id into v_id;

  if v_id is null then
    return jsonb_build_object('ok', false, 'erro', 'Modelo não encontrado nesta empresa.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.fn_pm_proposta_modelo_listar(uuid)        from anon, public;
revoke all on function public.fn_pm_proposta_modelo_salvar(uuid, text, jsonb, text, text, text, integer, uuid) from anon, public;
revoke all on function public.fn_pm_proposta_modelo_excluir(uuid, uuid) from anon, public;
grant execute on function public.fn_pm_proposta_modelo_listar(uuid)        to authenticated;
grant execute on function public.fn_pm_proposta_modelo_salvar(uuid, text, jsonb, text, text, text, integer, uuid) to authenticated;
grant execute on function public.fn_pm_proposta_modelo_excluir(uuid, uuid) to authenticated;

-- 6) RD-95: chaves de ajuda "?" dos campos novos da tela (aditivo e idempotente)
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.propostas.modelos', '/dashboard/pm/propostas', 'Proposta', 'Modelos de orçamento',
   'Nada a preencher: é a lista dos modelos de orçamento salvos desta empresa.',
   'Guarda conjuntos de itens e condições que você repete em várias propostas (ex.: "Gestão de redes", "Tráfego pago"), para montar uma proposta nova em segundos, sem redigitar.',
   'Salve uma proposta boa como modelo e, na próxima, use o modelo e ajuste só o que muda.',
   'Modelo não é proposta: aplicar o modelo cria uma proposta nova em rascunho, que você ainda revisa e envia.',
   'pm', 19, 1, 'publicado'),
  ('pm.propostas.modelo_nome', '/dashboard/pm/propostas', 'Proposta', 'Nome do modelo',
   'Dê um nome curto e claro para reconhecer o modelo depois.',
   'Identifica o modelo na lista de modelos de orçamento.',
   'Ex.: "Social media mensal" ou "Lançamento de campanha".',
   'Sem nome o modelo não salva — a tela avisa qual campo falta.',
   'pm', 20, 1, 'publicado'),
  ('pm.propostas.usar_modelo', '/dashboard/pm/propostas', 'Proposta', 'Usar modelo',
   'Nada a preencher: é a ação de aplicar um modelo na proposta atual.',
   'Copia os itens e as condições do modelo para a proposta, para você só ajustar o que muda neste cliente.',
   'Escolha o modelo, confira os itens e troque valores/quantidades conforme o caso.',
   'Aplicar o modelo substitui os itens em edição — salve antes se não quiser perder o que já montou.',
   'pm', 21, 1, 'publicado'),
  ('pm.propostas.salvar_como_modelo', '/dashboard/pm/propostas', 'Proposta', 'Salvar como modelo',
   'Nada a preencher: é a ação de guardar os itens/condições atuais como um modelo reutilizável.',
   'Transforma a proposta atual num modelo de orçamento, para reaproveitar em propostas futuras.',
   'Montou uma proposta que serve de base? Salve como modelo e dê um nome.',
   'O modelo guarda itens e condições, não o cliente nem os valores aprovados da proposta.',
   'pm', 22, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, status = excluded.status,
  atualizado_em = now();
