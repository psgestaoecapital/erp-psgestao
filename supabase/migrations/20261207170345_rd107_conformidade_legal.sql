-- RD-107 (CEO 05/12/2026) · Cumprimento legal primeiro e rastreável
-- erp_contexto_projeto 2965e4a6. Tela: /dashboard/conformidade-legal
-- Migration ADITIVA: 2 tabelas de PLATAFORMA (não por empresa) + trilha imutável
-- (só-insert) + função de situação derivada + 2 RPCs SECURITY DEFINER guardadas +
-- gatilho de implantação em erp_dev_entrega + backfill do radar legislativo.
-- RLS: SELECT só para equipe PS (fn_dev_painel_pode_ver); escrita só por RPC.

-- =====================================================================
-- 1) Tabela principal: uma linha por norma
-- =====================================================================
create table if not exists public.erp_conformidade_legal (
  id               uuid primary key default gen_random_uuid(),
  codigo           text not null,
  titulo           text not null,
  orgao            text,
  tipo             text not null default 'outro'
                     check (tipo in ('lei','decreto','resolucao','nt','portaria','instrucao','comunicado','outro')),
  tema             text not null default 'outro'
                     check (tema in ('fiscal','trabalhista','esocial','nr','lgpd','financeiro','setorial','outro')),
  publicado_em     date,
  vigencia         date,
  prazo_erp        date,
  fonte_url        text,
  resumo           text,
  o_que_o_erp_faz  text,
  verticais        text[] not null default '{}',
  modulos          text[] not null default '{}',
  prioridade       text not null default 'media'
                     check (prioridade in ('critica','alta','media','baixa')),
  situacao         text not null default 'acompanhar'
                     check (situacao in ('divulgada','em_analise','em_desenvolvimento','em_revisao',
                                         'implantada','auditada','cumprida','nao_se_aplica','acompanhar')),
  radar_contexto_id uuid,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now()
);

-- UNIQUE(codigo, orgao) — orgao NULL tratado como '' para o upsert funcionar
create unique index if not exists erp_conformidade_legal_codigo_orgao_uk
  on public.erp_conformidade_legal (codigo, coalesce(orgao,''));
create index if not exists erp_conformidade_legal_tema_idx on public.erp_conformidade_legal (tema);
create index if not exists erp_conformidade_legal_situacao_idx on public.erp_conformidade_legal (situacao);
create index if not exists erp_conformidade_legal_prazo_idx on public.erp_conformidade_legal (prazo_erp);
create index if not exists erp_conformidade_legal_radar_idx on public.erp_conformidade_legal (radar_contexto_id);

comment on table public.erp_conformidade_legal is
  'RD-107: normas/legislação acompanhadas pelo ERP (plataforma, não por empresa). Situação = derivada da última etapa da trilha.';

-- =====================================================================
-- 2) Trilha de eventos — SÓ INSERT (imutável)
-- =====================================================================
create table if not exists public.erp_conformidade_legal_evento (
  id              uuid primary key default gen_random_uuid(),
  conformidade_id uuid not null references public.erp_conformidade_legal(id) on delete restrict,
  etapa           text not null
                    check (etapa in ('divulgacao','analise','tarefa','desenvolvimento','revisao',
                                     'implantacao','auditoria','reauditoria','nao_se_aplica','observacao')),
  ocorrido_em     timestamptz not null default now(),
  quem            text,
  descricao       text,
  pr_numero       integer,
  patch_id        text,
  mensagem_id     uuid,
  evidencia       jsonb not null default '{}'::jsonb,
  criado_em       timestamptz not null default now()
);
create index if not exists erp_conformidade_legal_evento_conf_idx
  on public.erp_conformidade_legal_evento (conformidade_id, ocorrido_em);
create index if not exists erp_conformidade_legal_evento_pr_idx
  on public.erp_conformidade_legal_evento (pr_numero);

comment on table public.erp_conformidade_legal_evento is
  'RD-107: trilha imutável (só INSERT) de cada norma. Nada é apagado; só se acrescenta evento.';

-- trava de imutabilidade: bloqueia UPDATE/DELETE
create or replace function public.fn_conformidade_evento_imutavel()
  returns trigger language plpgsql as $$
begin
  raise exception 'erp_conformidade_legal_evento e somente-insercao (trilha RD-107 imutavel): % nao permitido', tg_op;
end;
$$;

drop trigger if exists trg_conformidade_evento_imutavel on public.erp_conformidade_legal_evento;
create trigger trg_conformidade_evento_imutavel
  before update or delete on public.erp_conformidade_legal_evento
  for each row execute function public.fn_conformidade_evento_imutavel();

-- =====================================================================
-- 3) Situação derivada da etapa (função, não digitada à mão)
-- =====================================================================
create or replace function public.fn_conformidade_situacao_da_etapa(p_etapa text)
  returns text language sql immutable as $$
  select case p_etapa
    when 'divulgacao'    then 'divulgada'
    when 'analise'       then 'em_analise'
    when 'tarefa'        then 'em_desenvolvimento'
    when 'desenvolvimento' then 'em_desenvolvimento'
    when 'revisao'       then 'em_revisao'
    when 'implantacao'   then 'implantada'
    when 'auditoria'     then 'auditada'
    when 'reauditoria'   then 'auditada'
    when 'nao_se_aplica' then 'nao_se_aplica'
    else null  -- 'observacao' não muda a situação
  end
$$;

-- =====================================================================
-- 4) RLS + grants (tabela de plataforma: SELECT só equipe PS; escrita só RPC)
-- =====================================================================
alter table public.erp_conformidade_legal enable row level security;
alter table public.erp_conformidade_legal_evento enable row level security;

revoke all on public.erp_conformidade_legal from anon, public;
revoke all on public.erp_conformidade_legal from authenticated;
grant select on public.erp_conformidade_legal to authenticated;

revoke all on public.erp_conformidade_legal_evento from anon, public;
revoke all on public.erp_conformidade_legal_evento from authenticated;
grant select on public.erp_conformidade_legal_evento to authenticated;

drop policy if exists cl_select_ps on public.erp_conformidade_legal;
create policy cl_select_ps on public.erp_conformidade_legal
  for select to authenticated using (public.fn_dev_painel_pode_ver());

drop policy if exists cle_select_ps on public.erp_conformidade_legal_evento;
create policy cle_select_ps on public.erp_conformidade_legal_evento
  for select to authenticated using (public.fn_dev_painel_pode_ver());

-- =====================================================================
-- 5) RPC: registrar/atualizar norma (upsert por codigo+orgao)
-- =====================================================================
create or replace function public.fn_conformidade_registrar(
  p_codigo text,
  p_titulo text,
  p_orgao text default null,
  p_tipo text default 'outro',
  p_tema text default 'outro',
  p_publicado_em date default null,
  p_vigencia date default null,
  p_prazo_erp date default null,
  p_fonte_url text default null,
  p_resumo text default null,
  p_o_que_o_erp_faz text default null,
  p_verticais text[] default '{}',
  p_modulos text[] default '{}',
  p_prioridade text default 'media',
  p_radar_contexto_id uuid default null
) returns uuid
  language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  if not (coalesce(auth.role(),'') = 'service_role' or public.fn_dev_painel_pode_ver()) then
    raise exception 'acesso negado: somente equipe PS';
  end if;
  insert into public.erp_conformidade_legal
    (codigo,titulo,orgao,tipo,tema,publicado_em,vigencia,prazo_erp,fonte_url,resumo,
     o_que_o_erp_faz,verticais,modulos,prioridade,radar_contexto_id)
  values
    (p_codigo,p_titulo,p_orgao,coalesce(p_tipo,'outro'),coalesce(p_tema,'outro'),p_publicado_em,
     p_vigencia,p_prazo_erp,p_fonte_url,p_resumo,p_o_que_o_erp_faz,coalesce(p_verticais,'{}'),
     coalesce(p_modulos,'{}'),coalesce(p_prioridade,'media'),p_radar_contexto_id)
  on conflict (codigo, coalesce(orgao,'')) do update set
    titulo = excluded.titulo,
    tipo = excluded.tipo,
    tema = excluded.tema,
    publicado_em = coalesce(excluded.publicado_em, public.erp_conformidade_legal.publicado_em),
    vigencia = coalesce(excluded.vigencia, public.erp_conformidade_legal.vigencia),
    prazo_erp = coalesce(excluded.prazo_erp, public.erp_conformidade_legal.prazo_erp),
    fonte_url = coalesce(excluded.fonte_url, public.erp_conformidade_legal.fonte_url),
    resumo = coalesce(excluded.resumo, public.erp_conformidade_legal.resumo),
    o_que_o_erp_faz = coalesce(excluded.o_que_o_erp_faz, public.erp_conformidade_legal.o_que_o_erp_faz),
    verticais = excluded.verticais,
    modulos = excluded.modulos,
    prioridade = excluded.prioridade,
    radar_contexto_id = coalesce(excluded.radar_contexto_id, public.erp_conformidade_legal.radar_contexto_id),
    atualizado_em = now()
  returning id into v_id;
  return v_id;
end;
$$;

-- =====================================================================
-- 6) RPC: registrar evento na trilha (e atualizar situação derivada)
-- =====================================================================
create or replace function public.fn_conformidade_evento_registrar(
  p_conformidade_id uuid,
  p_etapa text,
  p_descricao text default null,
  p_quem text default null,
  p_pr_numero integer default null,
  p_patch_id text default null,
  p_mensagem_id uuid default null,
  p_evidencia jsonb default '{}'::jsonb,
  p_ocorrido_em timestamptz default now(),
  p_situacao text default null
) returns uuid
  language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; v_sit text;
begin
  if not (coalesce(auth.role(),'') = 'service_role' or public.fn_dev_painel_pode_ver()) then
    raise exception 'acesso negado: somente equipe PS';
  end if;
  insert into public.erp_conformidade_legal_evento
    (conformidade_id,etapa,ocorrido_em,quem,descricao,pr_numero,patch_id,mensagem_id,evidencia)
  values
    (p_conformidade_id,p_etapa,coalesce(p_ocorrido_em,now()),p_quem,p_descricao,p_pr_numero,
     p_patch_id,p_mensagem_id,coalesce(p_evidencia,'{}'::jsonb))
  returning id into v_id;

  v_sit := coalesce(p_situacao, public.fn_conformidade_situacao_da_etapa(p_etapa));
  if v_sit is not null then
    update public.erp_conformidade_legal
      set situacao = v_sit, atualizado_em = now()
      where id = p_conformidade_id;
  else
    update public.erp_conformidade_legal
      set atualizado_em = now()
      where id = p_conformidade_id;
  end if;
  return v_id;
end;
$$;

-- grants dos RPCs
revoke all on function public.fn_conformidade_situacao_da_etapa(text) from public, anon;
grant execute on function public.fn_conformidade_situacao_da_etapa(text) to authenticated, service_role;

revoke all on function public.fn_conformidade_registrar(text,text,text,text,text,date,date,date,text,text,text,text[],text[],text,uuid) from public, anon;
grant execute on function public.fn_conformidade_registrar(text,text,text,text,text,date,date,date,text,text,text,text[],text[],text,uuid) to authenticated, service_role;

revoke all on function public.fn_conformidade_evento_registrar(uuid,text,text,text,integer,text,uuid,jsonb,timestamptz,text) from public, anon;
grant execute on function public.fn_conformidade_evento_registrar(uuid,text,text,text,integer,text,uuid,jsonb,timestamptz,text) to authenticated, service_role;

-- =====================================================================
-- 7) Gatilho: erp_dev_entrega 'publicada' → evento 'implantacao' na norma ligada
--    Defensivo: nunca quebra o INSERT de erp_dev_entrega (swallow + warning).
-- =====================================================================
create or replace function public.fn_conformidade_gatilho_entrega()
  returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.evento = 'publicada' and new.pr_numero is not null then
    insert into public.erp_conformidade_legal_evento
      (conformidade_id,etapa,ocorrido_em,quem,descricao,pr_numero,evidencia)
    select distinct e.conformidade_id, 'implantacao', coalesce(new.ocorrido_em, now()),
           'esteira', 'Publicacao em producao (PR #'||new.pr_numero||')', new.pr_numero,
           jsonb_build_object('url', new.url, 'sha', new.sha)
    from public.erp_conformidade_legal_evento e
    where e.pr_numero = new.pr_numero
      and e.etapa in ('desenvolvimento','revisao','tarefa')
      and not exists (
        select 1 from public.erp_conformidade_legal_evento i
        where i.conformidade_id = e.conformidade_id and i.etapa = 'implantacao' and i.pr_numero = new.pr_numero);

    update public.erp_conformidade_legal cl
      set situacao = 'implantada', atualizado_em = now()
    where cl.id in (
      select distinct e2.conformidade_id from public.erp_conformidade_legal_evento e2
      where e2.pr_numero = new.pr_numero and e2.etapa = 'implantacao')
      and cl.situacao not in ('auditada','cumprida','nao_se_aplica');
  end if;
  return new;
exception when others then
  raise warning 'fn_conformidade_gatilho_entrega ignorado: %', sqlerrm;
  return new;
end;
$$;

-- função de gatilho: não é rota pública; ninguém a chama por RPC.
revoke all on function public.fn_conformidade_gatilho_entrega() from public, anon;
grant execute on function public.fn_conformidade_gatilho_entrega() to authenticated, service_role;

drop trigger if exists trg_conformidade_entrega on public.erp_dev_entrega;
create trigger trg_conformidade_entrega
  after insert on public.erp_dev_entrega
  for each row execute function public.fn_conformidade_gatilho_entrega();

-- =====================================================================
-- 8) BACKFILL do radar legislativo (idempotente por radar_contexto_id)
--    1 norma por linha do radar (critica/alta/media) + evento 'divulgacao'.
-- =====================================================================
insert into public.erp_conformidade_legal
  (codigo,titulo,orgao,tipo,tema,publicado_em,vigencia,prazo_erp,fonte_url,resumo,
   verticais,modulos,prioridade,situacao,radar_contexto_id)
select
  'RADAR-'||substr(replace(c.id::text,'-',''),1,10) as codigo,
  regexp_replace(c.titulo,'^\[RADAR\]\s*','') as titulo,
  null::text as orgao,
  case
    when c.titulo ~* 'decreto' then 'decreto'
    when c.titulo ~* 'resolu' then 'resolucao'
    when c.titulo ~* '\mNT\M|nota t[eé]cnica' or 'nfe'=any(c.tags) or 'nfse'=any(c.tags) then 'nt'
    when c.titulo ~* 'portaria' then 'portaria'
    when c.titulo ~* 'instru' then 'instrucao'
    when c.titulo ~* 'comunicado' then 'comunicado'
    when c.titulo ~* 'emenda|\mEC \M|\mlei\M' then 'lei'
    else 'outro'
  end as tipo,
  case
    when 'esocial'=any(c.tags) then 'esocial'
    when 'trabalhista'=any(c.tags) then 'trabalhista'
    when 'lgpd'=any(c.tags) then 'lgpd'
    when 'nr'=any(c.tags) then 'nr'
    when c.tags && array['fiscal','nfe','nfse','simples_nacional','ibs_cbs','reforma',
                         'reforma_tributaria','rtc','documentos_fiscais'] then 'fiscal'
    else 'outro'
  end as tema,
  nullif(c.refs->>'publicado_em','')::date as publicado_em,
  (substring(c.refs->>'vigencia' from '\d{4}-\d{2}-\d{2}'))::date as vigencia,
  (substring(c.refs->>'vigencia' from '\d{4}-\d{2}-\d{2}'))::date as prazo_erp,
  c.refs->>'fonte_url' as fonte_url,
  left(c.descricao, 3000) as resumo,
  '{}'::text[] as verticais,
  case when nullif(c.refs->>'modulos','') is not null
       then string_to_array(c.refs->>'modulos', ', ') else '{}'::text[] end as modulos,
  c.prioridade,
  'divulgada' as situacao,
  c.id as radar_contexto_id
from public.erp_contexto_projeto c
where 'radar_legislativo' = any(c.tags)
  -- só NORMA de verdade (RD-107 "só dado real"): linha do radar "[RADAR] ..." com link oficial.
  -- Notas de trabalho com a tag (descoberta/pendência/próximo passo, sem link) NÃO viram norma.
  and c.titulo ilike '[RADAR]%'
  and nullif(c.refs->>'fonte_url','') is not null
  and c.prioridade in ('critica','alta','media')
  and not ('regra_inegociavel' = any(c.tags))
  and not exists (select 1 from public.erp_conformidade_legal x where x.radar_contexto_id = c.id);

-- evento 'divulgacao' para cada norma recém-criada do radar (idempotente)
insert into public.erp_conformidade_legal_evento
  (conformidade_id,etapa,ocorrido_em,quem,descricao,evidencia)
select cl.id, 'divulgacao',
       coalesce(cl.publicado_em::timestamptz, cl.criado_em),
       'radar-legislativo',
       'Divulgacao da norma (radar legislativo)',
       jsonb_build_object('fonte_url', cl.fonte_url, 'radar_contexto_id', cl.radar_contexto_id)
from public.erp_conformidade_legal cl
where cl.radar_contexto_id is not null
  and not exists (select 1 from public.erp_conformidade_legal_evento e
                  where e.conformidade_id = cl.id and e.etapa = 'divulgacao');
