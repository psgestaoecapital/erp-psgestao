-- Norma: RD-107 (CEO 05/12/2026) · item 5 — radar diário: histórico completo e item aberto no mesmo dia
-- erp_contexto_projeto 2965e4a6. Migration ADITIVA, SÓ LEITURA (uma função nova, nenhuma tabela, nenhum gatilho).
--
-- Desde 07/12 a rotina do radar já grava uma linha "[RADAR] …" por varredura, inclusive o dia sem
-- novidade (tag historico_diario), e registra a norma em erp_conformidade_legal no mesmo dia
-- (fn_conformidade_registrar). Esta função PROVA isso a partir do dado gravado, dia a dia, e
-- mostra o buraco quando ele existe:
--   varreduras      = linhas "[RADAR]" do dia (novidade ou "nada novo")
--   novidades       = linhas "[RADAR]" com link oficial que não são o registro de "nada novo"
--   abertas_no_dia  = novidades cuja norma (radar_contexto_id) foi aberta no MESMO dia (horário de Brasília)
--   sem_norma       = novidades com prioridade crítica/alta/média ainda sem norma ligada
--   lacuna          = dia sem nenhuma linha do radar (a varredura não foi registrada)
-- Nada é estimado: tudo sai de erp_contexto_projeto e erp_conformidade_legal.

create or replace function public.fn_conformidade_radar_historico(p_dias integer default 30)
  returns table (dia date, varreduras integer, nada_novo integer, novidades integer,
                 abertas_no_dia integer, sem_norma integer, lacuna boolean)
  language plpgsql stable security definer set search_path to 'public' as $$
declare v_n integer := least(greatest(coalesce(p_dias, 30), 1), 366);
begin
  -- guarda: service_role OU sessão de serviço (auth.uid() nulo) OU equipe PS
  -- (mesmo padrão de fn_conformidade_registrar, migration 20261208180045)
  if not (coalesce(auth.role(),'') = 'service_role' or auth.uid() is null
          or coalesce(public.fn_dev_painel_pode_ver(), false)) then
    raise exception 'acesso negado: somente equipe PS';
  end if;
  return query
  with dias as (
    select generate_series((now() at time zone 'America/Sao_Paulo')::date - (v_n - 1),
                           (now() at time zone 'America/Sao_Paulo')::date, interval '1 day')::date as dia
  ), r as (
    select c.id,
           (c.criado_em at time zone 'America/Sao_Paulo')::date as dia,
           ('historico_diario' = any(c.tags)) as eh_nada_novo,
           nullif(c.refs->>'fonte_url','') is not null as tem_link,
           c.prioridade in ('critica','alta','media') as relevante
    from public.erp_contexto_projeto c
    where 'radar_legislativo' = any(c.tags)
      and c.titulo ilike '[RADAR]%'
      and not ('regra_inegociavel' = any(c.tags))
      and c.criado_em >= now() - make_interval(days => v_n + 1)
  ), x as (
    select r.dia,
           count(*)::int as varreduras,
           count(*) filter (where r.eh_nada_novo)::int as nada_novo,
           count(*) filter (where not r.eh_nada_novo and r.tem_link)::int as novidades,
           count(*) filter (where not r.eh_nada_novo and r.tem_link and exists (
             select 1 from public.erp_conformidade_legal cl
             where cl.radar_contexto_id = r.id
               and (cl.criado_em at time zone 'America/Sao_Paulo')::date = r.dia))::int as abertas_no_dia,
           count(*) filter (where not r.eh_nada_novo and r.tem_link and r.relevante and not exists (
             select 1 from public.erp_conformidade_legal cl where cl.radar_contexto_id = r.id))::int as sem_norma
    from r
    group by r.dia
  )
  select d.dia, coalesce(x.varreduras,0), coalesce(x.nada_novo,0), coalesce(x.novidades,0),
         coalesce(x.abertas_no_dia,0), coalesce(x.sem_norma,0), (x.dia is null)
  from dias d left join x on x.dia = d.dia
  order by d.dia desc;
end;
$$;

revoke all on function public.fn_conformidade_radar_historico(integer) from public, anon;
grant execute on function public.fn_conformidade_radar_historico(integer) to authenticated, service_role;
