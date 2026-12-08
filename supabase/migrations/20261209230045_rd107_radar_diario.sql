-- RD-107 (CEO 05/12/2026) · item 5 — RADAR DIÁRIO com histórico completo
-- erp_contexto_projeto 2965e4a6. DEPENDE de #7851 (cria erp_conformidade_legal e a trilha), JÁ EM PRODUÇÃO
-- (erp_conformidade_legal, _evento e a coluna radar_contexto_id existem). Renumerada para 20261209230045
-- (acima da última da main) — aditiva, idempotente; a tabela erp_conformidade_radar_varredura ainda não existe.
--
-- O que esta migration faz (ADITIVA, tabela de PLATAFORMA, não por empresa):
--  1) erp_conformidade_radar_varredura: 1 linha por varredura do radar, INCLUSIVE dia sem novidade
--     e varredura que falhou. SÓ INSERÇÃO (UPDATE/DELETE bloqueados por gatilho).
--  2) Gatilho em erp_contexto_projeto: linha nova do radar "[RADAR] ..." com link oficial abre a norma em
--     erp_conformidade_legal e grava o evento 'divulgacao' NA HORA (mesmo dia), sem esperar ninguém.
--  3) fn_conformidade_radar_varredura_registrar(): a rotina do radar chama 1x por varredura. Novidades e
--     itens são CONTADOS no banco (normas cuja linha do radar entrou no dia), nunca digitados.
--  4) fn_conformidade_radar_historico(p_dias): por dia, varreduras, novidades, normas abertas e LACUNA
--     (dia sem nenhuma varredura gravada) — o buraco fica visível, nada é inventado.
-- RLS: SELECT só equipe PS (fn_dev_painel_pode_ver); escrita só por RPC/gatilho.

-- =====================================================================
-- 1) Histórico das varreduras — SÓ INSERT
-- =====================================================================
create table if not exists public.erp_conformidade_radar_varredura (
  id            uuid primary key default gen_random_uuid(),
  dia           date not null default (now() at time zone 'America/Sao_Paulo')::date,
  executada_em  timestamptz not null default now(),
  quem          text not null,
  resultado     text not null check (resultado in ('com_novidade','sem_novidade','falhou')),
  novidades     integer not null default 0 check (novidades >= 0),
  itens         uuid[] not null default '{}',
  fontes        jsonb not null default '[]'::jsonb,
  observacao    text,
  criado_em     timestamptz not null default now()
);
create index if not exists erp_conformidade_radar_varredura_dia_idx
  on public.erp_conformidade_radar_varredura (dia, executada_em);

comment on table public.erp_conformidade_radar_varredura is
  'RD-107: histórico de TODAS as varreduras do radar legislativo, inclusive dias sem novidade e falhas. Só inserção.';

create or replace function public.fn_conformidade_radar_varredura_imutavel()
  returns trigger language plpgsql as $$
begin
  raise exception 'erp_conformidade_radar_varredura e somente-insercao (historico RD-107): % nao permitido', tg_op;
end;
$$;

drop trigger if exists trg_conformidade_radar_varredura_imutavel on public.erp_conformidade_radar_varredura;
create trigger trg_conformidade_radar_varredura_imutavel
  before update or delete on public.erp_conformidade_radar_varredura
  for each row execute function public.fn_conformidade_radar_varredura_imutavel();

alter table public.erp_conformidade_radar_varredura enable row level security;
revoke all on public.erp_conformidade_radar_varredura from anon, public;
revoke all on public.erp_conformidade_radar_varredura from authenticated;
grant select on public.erp_conformidade_radar_varredura to authenticated;

drop policy if exists crv_select_ps on public.erp_conformidade_radar_varredura;
create policy crv_select_ps on public.erp_conformidade_radar_varredura
  for select to authenticated using (public.fn_dev_painel_pode_ver());

revoke all on function public.fn_conformidade_radar_varredura_imutavel() from public, anon;

-- =====================================================================
-- 2) Gatilho: linha nova do radar abre a norma e a divulgação no mesmo dia
--    Mesmo critério do backfill da #7851: "[RADAR] ..." com link oficial, prioridade crítica/alta/média.
--    Defensivo: nunca quebra o INSERT em erp_contexto_projeto (warning); a lacuna aparece no histórico
--    (radar_sem_norma em fn_conformidade_radar_historico).
-- =====================================================================
create or replace function public.fn_conformidade_radar_abrir()
  returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  if not ('radar_legislativo' = any(coalesce(new.tags,'{}')))
     or coalesce(new.titulo,'') not ilike '[RADAR]%'
     or nullif(new.refs->>'fonte_url','') is null
     or coalesce(new.prioridade,'') not in ('critica','alta','media')
     or 'regra_inegociavel' = any(coalesce(new.tags,'{}')) then
    return new;
  end if;

  insert into public.erp_conformidade_legal
    (codigo,titulo,orgao,tipo,tema,publicado_em,vigencia,prazo_erp,fonte_url,resumo,
     verticais,modulos,prioridade,situacao,radar_contexto_id)
  values (
    'RADAR-'||substr(replace(new.id::text,'-',''),1,10),
    regexp_replace(new.titulo,'^\[RADAR\]\s*',''),
    null,
    case
      when new.titulo ~* 'decreto' then 'decreto'
      when new.titulo ~* 'resolu' then 'resolucao'
      when new.titulo ~* '\mNT\M|nota t[eé]cnica' or 'nfe'=any(new.tags) or 'nfse'=any(new.tags) then 'nt'
      when new.titulo ~* 'portaria' then 'portaria'
      when new.titulo ~* 'instru' then 'instrucao'
      when new.titulo ~* 'comunicado' then 'comunicado'
      when new.titulo ~* 'emenda|\mEC \M|\mlei\M' then 'lei'
      else 'outro'
    end,
    case
      when 'esocial'=any(new.tags) then 'esocial'
      when 'trabalhista'=any(new.tags) then 'trabalhista'
      when 'lgpd'=any(new.tags) then 'lgpd'
      when 'nr'=any(new.tags) then 'nr'
      when new.tags && array['fiscal','nfe','nfse','simples_nacional','ibs_cbs','reforma',
                             'reforma_tributaria','rtc','documentos_fiscais'] then 'fiscal'
      else 'outro'
    end,
    case when new.refs->>'publicado_em' ~ '^\d{4}-\d{2}-\d{2}$' then (new.refs->>'publicado_em')::date end,
    (substring(new.refs->>'vigencia' from '\d{4}-\d{2}-\d{2}'))::date,
    (substring(new.refs->>'vigencia' from '\d{4}-\d{2}-\d{2}'))::date,
    new.refs->>'fonte_url',
    left(new.descricao, 3000),
    '{}'::text[],
    case when nullif(new.refs->>'modulos','') is not null
         then string_to_array(new.refs->>'modulos', ', ') else '{}'::text[] end,
    new.prioridade,
    'divulgada',
    new.id)
  on conflict do nothing
  returning id into v_id;

  if v_id is not null then
    insert into public.erp_conformidade_legal_evento
      (conformidade_id,etapa,ocorrido_em,quem,descricao,evidencia)
    values (v_id, 'divulgacao', now(), 'radar-legislativo',
            'Divulgacao da norma (radar legislativo) — item aberto no mesmo dia da varredura',
            jsonb_build_object('fonte_url', new.refs->>'fonte_url',
                               'publicado_em', new.refs->>'publicado_em',
                               'radar_contexto_id', new.id));
  end if;
  return new;
exception when others then
  raise warning 'fn_conformidade_radar_abrir ignorado (contexto %): %', new.id, sqlerrm;
  return new;
end;
$$;

-- função de gatilho: não é rota pública; ninguém a chama por RPC.
revoke all on function public.fn_conformidade_radar_abrir() from public, anon;
grant execute on function public.fn_conformidade_radar_abrir() to authenticated, service_role;

drop trigger if exists trg_conformidade_radar_abrir on public.erp_contexto_projeto;
create trigger trg_conformidade_radar_abrir
  after insert on public.erp_contexto_projeto
  for each row execute function public.fn_conformidade_radar_abrir();

-- =====================================================================
-- 3) RPC: registrar uma varredura (a rotina do radar chama 1x por varredura, com ou sem novidade)
--    novidades/itens = normas abertas pelo radar no dia (contadas no banco, não digitadas).
-- =====================================================================
create or replace function public.fn_conformidade_radar_varredura_registrar(
  p_quem text,
  p_fontes jsonb default '[]'::jsonb,
  p_observacao text default null,
  p_falhou boolean default false
) returns jsonb
  language plpgsql security definer set search_path to 'public' as $$
declare
  v_dia date := (now() at time zone 'America/Sao_Paulo')::date;
  v_itens uuid[];
  v_res text;
  v_id uuid;
begin
  if not (coalesce(auth.role(),'') = 'service_role' or coalesce(public.fn_dev_painel_pode_ver(), false)) then
    raise exception 'acesso negado: somente equipe PS';
  end if;
  if nullif(btrim(coalesce(p_quem,'')),'') is null then
    raise exception 'quem e obrigatorio (identificador da rotina do radar)';
  end if;

  select coalesce(array_agg(cl.id order by cl.criado_em), '{}')
    into v_itens
  from public.erp_conformidade_legal cl
  join public.erp_contexto_projeto c on c.id = cl.radar_contexto_id
  where (c.criado_em at time zone 'America/Sao_Paulo')::date = v_dia;  -- radar do DIA (a carga inicial não conta)

  v_res := case when coalesce(p_falhou,false) then 'falhou'
                when cardinality(v_itens) > 0 then 'com_novidade'
                else 'sem_novidade' end;

  insert into public.erp_conformidade_radar_varredura
    (dia,quem,resultado,novidades,itens,fontes,observacao)
  values (v_dia, p_quem, v_res, cardinality(v_itens), v_itens,
          coalesce(p_fontes,'[]'::jsonb), p_observacao)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'dia', v_dia, 'resultado', v_res,
                            'novidades', cardinality(v_itens), 'itens', to_jsonb(v_itens));
end;
$$;

revoke all on function public.fn_conformidade_radar_varredura_registrar(text,jsonb,text,boolean) from public, anon;
grant execute on function public.fn_conformidade_radar_varredura_registrar(text,jsonb,text,boolean) to authenticated, service_role;

-- =====================================================================
-- 4) Histórico por dia (para a tela e para a fiscalização): mostra a LACUNA, não a esconde.
-- =====================================================================
create or replace function public.fn_conformidade_radar_historico(p_dias integer default 30)
  returns table (dia date, varreduras integer, ultima_em timestamptz, resultado text,
                 novidades integer, normas_abertas integer, radar_sem_norma integer, lacuna boolean)
  language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not (coalesce(auth.role(),'') = 'service_role' or coalesce(public.fn_dev_painel_pode_ver(), false)) then
    raise exception 'acesso negado: somente equipe PS';
  end if;
  return query
  with dias as (
    select generate_series((now() at time zone 'America/Sao_Paulo')::date - (least(greatest(coalesce(p_dias,30),1),366) - 1),
                           (now() at time zone 'America/Sao_Paulo')::date, interval '1 day')::date as dia
  ), v as (
    select r.dia, count(*)::int as n, max(r.executada_em) as ultima,
           (array_agg(r.resultado order by r.executada_em desc))[1] as resultado,
           max(r.novidades)::int as novidades
    from public.erp_conformidade_radar_varredura r
    where r.dia >= (select min(d.dia) from dias d)
    group by r.dia
  ), n as (
    select (cl.criado_em at time zone 'America/Sao_Paulo')::date as dia, count(*)::int as abertas
    from public.erp_conformidade_legal cl
    where cl.radar_contexto_id is not null
      and cl.criado_em >= now() - make_interval(days => least(greatest(coalesce(p_dias,30),1),366) + 1)
    group by 1
  ), s as (
    select (c.criado_em at time zone 'America/Sao_Paulo')::date as dia, count(*)::int as sem
    from public.erp_contexto_projeto c
    where 'radar_legislativo' = any(c.tags)
      and c.titulo ilike '[RADAR]%'
      and nullif(c.refs->>'fonte_url','') is not null
      and c.prioridade in ('critica','alta','media')
      and not ('regra_inegociavel' = any(c.tags))
      and c.criado_em >= now() - make_interval(days => least(greatest(coalesce(p_dias,30),1),366) + 1)
      and not exists (select 1 from public.erp_conformidade_legal x where x.radar_contexto_id = c.id)
    group by 1
  )
  select d.dia, coalesce(v.n,0), v.ultima, v.resultado, coalesce(v.novidades,0),
         coalesce(n.abertas,0), coalesce(s.sem,0), (v.n is null)
  from dias d
  left join v on v.dia = d.dia
  left join n on n.dia = d.dia
  left join s on s.dia = d.dia
  order by d.dia desc;
end;
$$;

revoke all on function public.fn_conformidade_radar_historico(integer) from public, anon;
grant execute on function public.fn_conformidade_radar_historico(integer) to authenticated, service_role;
