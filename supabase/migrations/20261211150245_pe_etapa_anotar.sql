-- PE 1B — anotações da reunião por etapa. Quem está preenchendo/facilitando/decidindo registra o que o grupo
-- combinou direto na etapa, mesmo nas etapas cujo editor rico ainda não chegou (roteiro + anotações).
-- Aditiva: função NOVA, com guarda fn__pe_pode(..., 'editar'); grava em pe_etapa.observacao. Idempotente.
create or replace function public.fn_pe_etapa_anotar(p_ciclo_id uuid, p_etapa integer, p_texto text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_company uuid; v_status text; v_texto text;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'erro', 'nao_autenticado'); end if;
  if p_etapa is null or p_etapa not between 0 and 12 then return jsonb_build_object('ok', false, 'erro', 'etapa_invalida'); end if;
  select company_id, status into v_company, v_status from pe_ciclo where id = p_ciclo_id;
  if v_company is null then return jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente'); end if;
  if not public.fn__pe_pode(v_company, 'editar') then return jsonb_build_object('ok', false, 'erro', 'sem_permissao'); end if;
  if v_status in ('aprovado','encerrado') then return jsonb_build_object('ok', false, 'erro', 'ciclo_fechado'); end if;

  v_texto := nullif(btrim(coalesce(p_texto, '')), '');

  insert into pe_etapa (ciclo_id, company_id, etapa, status, observacao, atualizado_em)
  values (p_ciclo_id, v_company, p_etapa, 'em_andamento', v_texto, now())
  on conflict (ciclo_id, etapa) do update set
    observacao   = v_texto,
    status       = case when pe_etapa.status = 'nao_iniciada' then 'em_andamento' else pe_etapa.status end,
    atualizado_em = now();

  return jsonb_build_object('ok', true, 'etapa', p_etapa, 'observacao', v_texto);
end;
$function$;

revoke execute on function public.fn_pe_etapa_anotar(uuid, integer, text) from anon;
grant execute on function public.fn_pe_etapa_anotar(uuid, integer, text) to authenticated;
