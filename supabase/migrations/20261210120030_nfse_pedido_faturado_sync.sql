-- SPEC (CEO/Eng. Chefe) — Sincronizar emissão de NFS-e com o status do Pedido (Vender e Faturar). NÚCLEO COMPARTILHADO.
-- Causa-raiz PROVADA (RD-38): NÃO há trigger em erp_nfse_emitidas nem em erp_pedidos; autorizar/cancelar a nota não
-- reflete no pedido (ex.: R.R PED-ORC-2026-0010, nota 68 autorizada, pedido seguia 'aberto'). Fix: função + trigger
-- que espelha o status/campos nf_* do PEDIDO a partir das NFS-e vinculadas (pedido_id). Aditivo e idempotente.
--
-- Não cria caminho paralelo ao GE: o financeiro (erp_receber, estoque, CMV) continua do fluxo GE
-- (fn_faturar / fn_faturar_efetivar). Esta sync mexe SÓ no cabeçalho do pedido (status + nf_*), que é o que o kanban lê.
--
-- Decisão RD-38 (o dado contradiz o modelo ingênuo do chamado):
--   • Nenhuma função de faturamento grava erp_pedidos.nf_emitida — logo nf_emitida=true passa a ser o marcador
--     EXCLUSIVO de "faturado POR nota" desta sync; todo pedido já faturado pelo GE tem nf_emitida=false e fica protegido.
--   • PED-ORC-2026-0004 já estava 'faturado' pelo GE (antes da nota 448) — promover/forçar nf_emitida nele deixaria um
--     faturado-do-kanban reversível por cancelamento de nota, o que a própria SPEC proíbe. Por isso a promoção só atua em
--     pedidos em estado PRÉ-faturado (aberto/em_separacao/expedido/entregue); nunca em faturamento_parcial/faturado/
--     cancelado/revertido. (Backfill company-wide: 4 pedidos 'aberto' — 0010, 0029, 0031 e +1 — exatamente os pendentes.)

-- Helper (reusado pelo trigger e pelo backfill): recalcula UM pedido a partir das NFS-e vinculadas. Idempotente.
-- ci-sem-guarda: fn_pedido_sync_por_nfse — função interna de sistema, chamada SÓ pelo trigger trg_nfse_sync_pedido
-- (e pelo backfill único deste arquivo); EXECUTE revogado de public/anon/authenticated. Não há sessão/auth.uid no
-- contexto do trigger, e a função atua sempre sobre o pedido vinculado à PRÓPRIA nota que disparou (mesmo tenant por
-- construção) — conferir empresa aqui quebraria a sincronização automática. A emissão/cancelamento da NFS-e que dispara
-- o trigger já é guardada na origem.
create or replace function public.fn_pedido_sync_por_nfse(p_pedido_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_num   text;
  v_chave text;
  v_dt    timestamptz;
begin
  if p_pedido_id is null then return; end if;

  -- NFS-e autorizada e NÃO cancelada mais recente vinculada ao pedido (a "válida")
  select n.numero, coalesce(n.codigo_verificacao, n.provider_reference), n.data_emissao
    into v_num, v_chave, v_dt
    from public.erp_nfse_emitidas n
   where n.pedido_id = p_pedido_id
     and n.status = 'autorizada'
     and n.cancelado_em is null
   order by n.data_emissao desc nulls last, n.numero desc nulls last
   limit 1;

  if v_num is not null or v_dt is not null then
    -- PROMOVER/ATUALIZAR: só pedidos ainda não faturados (pré-faturado) OU já promovidos por esta sync (nf_emitida=true).
    -- NUNCA toca faturamento_parcial / faturado-pelo-GE (nf_emitida=false) / cancelado / revertido.
    update public.erp_pedidos p set
        status           = 'faturado',
        nf_emitida       = true,
        nf_numero        = v_num,
        nf_chave         = v_chave,
        nf_emitida_em    = v_dt,
        data_faturamento = coalesce(p.data_faturamento, v_dt::date),
        updated_at       = now()
     where p.id = p_pedido_id
       and (p.status in ('aberto','em_separacao','expedido','entregue') or p.nf_emitida is true)
       and (p.status is distinct from 'faturado'
            or p.nf_emitida is distinct from true
            or p.nf_numero is distinct from v_num
            or p.nf_chave is distinct from v_chave
            or p.nf_emitida_em is distinct from v_dt
            or p.data_faturamento is distinct from coalesce(p.data_faturamento, v_dt::date));
  else
    -- REVERTER: sem nenhuma NFS-e autorizada válida vinculada. Só desfaz o que ESTA sync fez (nf_emitida=true);
    -- pedido faturado manualmente/pelo GE (nf_emitida=false) nunca é rebaixado por cancelamento de nota.
    update public.erp_pedidos p set
        status           = 'aberto',
        nf_emitida       = false,
        nf_numero        = null,
        nf_chave         = null,
        nf_emitida_em    = null,
        data_faturamento = null,
        updated_at       = now()
     where p.id = p_pedido_id
       and p.nf_emitida is true
       and (p.status is distinct from 'aberto'
            or p.nf_numero is not null
            or p.nf_chave is not null
            or p.nf_emitida_em is not null
            or p.data_faturamento is not null);
  end if;
end;
$$;

revoke all on function public.fn_pedido_sync_por_nfse(uuid) from public, anon, authenticated;

-- Função do trigger: recalcula o pedido da linha afetada (e o pedido antigo, se o pedido_id mudou).
create or replace function public.fn_nfse_sync_pedido_trg()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.fn_pedido_sync_por_nfse(new.pedido_id);
  if tg_op = 'UPDATE' and old.pedido_id is distinct from new.pedido_id then
    perform public.fn_pedido_sync_por_nfse(old.pedido_id);
  end if;
  return null; -- AFTER trigger
end;
$$;

revoke all on function public.fn_nfse_sync_pedido_trg() from public, anon, authenticated;

drop trigger if exists trg_nfse_sync_pedido on public.erp_nfse_emitidas;
create trigger trg_nfse_sync_pedido
  after insert or update of status, cancelado_em, pedido_id on public.erp_nfse_emitidas
  for each row execute function public.fn_nfse_sync_pedido_trg();

-- BACKFILL idempotente: aplica a MESMA regra (helper) a todo pedido que já tem NFS-e vinculada. O helper só grava
-- quando algum campo muda, então rodar de novo é no-op. Promove os pendentes (0010/0029/0031/+1) e deixa 0004 (GE) intacto.
do $$
declare r record;
begin
  for r in select distinct pedido_id from public.erp_nfse_emitidas where pedido_id is not null loop
    perform public.fn_pedido_sync_por_nfse(r.pedido_id);
  end loop;
end $$;
