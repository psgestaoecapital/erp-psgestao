-- Permutas · leitor de contrato: SALVAR COM DADOS FALTANDO (CEO/Eng. Chefe 05/12, URGENTE Tryo Gesso).
-- Separa FALTA (pendência, NÃO bloqueia) de ERRO (bloqueio, como hoje). Grava a permuta "Incompleta",
-- guarda a lista de pendências e deixa completar depois — sem título para parcela sem data.
-- Tudo ADITIVO e idempotente; guarda por empresa mantida; nada retroativo (as existentes ficam 'completa').
-- Code: code-desenvolvedor-3

begin;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1) hub_permuta: situação de preenchimento + lista de pendências (aditivas; existentes ficam 'completa'/[])
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.hub_permuta
  add column if not exists situacao   text  not null default 'completa',
  add column if not exists pendencias jsonb not null default '[]'::jsonb;

alter table public.hub_permuta drop constraint if exists hub_permuta_situacao_chk;
alter table public.hub_permuta add constraint hub_permuta_situacao_chk check (situacao in ('completa', 'incompleta'));

comment on column public.hub_permuta.situacao   is 'completa | incompleta — há dado faltando (pendências). Recalculada por fn__permuta_situacao_sync.';
comment on column public.hub_permuta.pendencias is 'faltas [{codigo,campo,rotulo}] — selo "Incompleta · faltam X". NUNCA inclui ERRO (contradição); só FALTA.';

-- 2) parcela pode ficar "aguardando data": vencimento passa a aceitar null (as existentes já têm data).
alter table public.hub_permuta_parcela alter column vencimento drop not null;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3) recomputo das pendências a partir do que está GRAVADO — fonte única do selo e do "completar depois".
--    Só FALTA de dado (campo vazio); ERRO (conta que não fecha) continua sendo alerta/bloqueio, nunca pendência.
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fn__permuta_pendencias(p_permuta_id uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  with h as (select * from public.hub_permuta where id = p_permuta_id and deleted_at is null),
  pend as (
    select 'numero_contrato'::text codigo, 'numero_contrato'::text campo, 'Número do contrato'::text rotulo, 1 ord
      from h where coalesce(btrim(numero_contrato), '') = ''
    union all
    select 'valor_total', 'valor_total', 'Valor total do contrato', 2
      from h where valor_total is null or valor_total <= 0
    union all
    select 'prazo_execucao_inicio', 'prazo_execucao_inicio', 'Início da execução', 3
      from h where prazo_execucao_inicio is null
    union all
    select 'prazo_execucao_fim', 'prazo_execucao_fim', 'Fim da execução', 4
      from h where prazo_execucao_fim is null
    union all
    select 'entrega_imovel_prevista', 'entrega_imovel_prevista', 'Entrega do imóvel', 5
      from h where entrega_imovel_prevista is null
    union all
    select 'indice_incompleto', 'indice_base_valor', 'Índice no mês-base (quantidade e valor)', 6
      from h where (valor_total_em_indice is not null) <> (indice_base_valor is not null)
    union all
    select 'parcela_sem_vencimento', 'parcelas',
           (select count(*) from public.hub_permuta_parcela x
             where x.permuta_id = h.id and x.deleted_at is null and x.vencimento is null)::text
             || ' parcela(s) aguardando data', 7
      from h where exists (select 1 from public.hub_permuta_parcela x
                            where x.permuta_id = h.id and x.deleted_at is null and x.vencimento is null)
    union all
    select 'unidade_sem_valor', 'unidades',
           (select count(*) from public.hub_permuta_unidade x
             where x.permuta_id = h.id and x.deleted_at is null and x.valor is null)::text
             || ' imóvel(is) sem valor', 8
      from h where exists (select 1 from public.hub_permuta_unidade x
                           where x.permuta_id = h.id and x.deleted_at is null and x.valor is null)
  )
  select coalesce(jsonb_agg(jsonb_build_object('codigo', codigo, 'campo', campo, 'rotulo', rotulo) order by ord), '[]'::jsonb)
    from pend;
$$;

create or replace function public.fn__permuta_situacao_sync(p_permuta_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_pend jsonb; v_sit text; v_company uuid;
begin
  -- confere o acesso à empresa do REGISTRO antes de gravar (SECURITY DEFINER). Em gatilho/sistema
  -- (auth.uid() nulo) e admin o guarda retorna sem erro; usuário logado só mexe na própria empresa.
  select company_id into v_company from public.hub_permuta where id = p_permuta_id;
  if v_company is null then return; end if;
  perform public.fn__guarda_empresa(v_company);
  v_pend := public.fn__permuta_pendencias(p_permuta_id);
  v_sit  := case when jsonb_array_length(v_pend) > 0 then 'incompleta' else 'completa' end;
  update public.hub_permuta
     set pendencias = v_pend, situacao = v_sit
   where id = p_permuta_id
     and (pendencias is distinct from v_pend or situacao is distinct from v_sit);
end;
$$;

-- gatilhos que mantêm o selo vivo ("quando tudo for preenchido, o selo some sozinho") em QUALQUER caminho de edição.
-- Dois gatilhos enxutos (a permuta e seus itens têm colunas diferentes) para nunca referenciar campo inexistente.
create or replace function public.fn__permuta_situacao_trg_permuta()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  -- durante a carga em lote (aplicar leitura) o sync roda UMA vez no fim; evita recomputo por linha (RD prod 03/10).
  if coalesce(current_setting('permuta.bulk', true), '') = '1' then return null; end if;
  perform public.fn__permuta_situacao_sync(coalesce(new.id, old.id));
  return null;
end;
$$;

create or replace function public.fn__permuta_situacao_trg_item()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(current_setting('permuta.bulk', true), '') = '1' then return null; end if;
  perform public.fn__permuta_situacao_sync(coalesce(new.permuta_id, old.permuta_id));
  return null;
end;
$$;

drop trigger if exists trg_permuta_situacao on public.hub_permuta;
create trigger trg_permuta_situacao
  after update of numero_contrato, valor_total, valor_total_em_indice, indice_base_valor,
                  prazo_execucao_inicio, prazo_execucao_fim, entrega_imovel_prevista
  on public.hub_permuta for each row execute function public.fn__permuta_situacao_trg_permuta();

drop trigger if exists trg_permuta_parcela_situacao on public.hub_permuta_parcela;
create trigger trg_permuta_parcela_situacao
  after insert or delete or update of vencimento, valor, deleted_at
  on public.hub_permuta_parcela for each row execute function public.fn__permuta_situacao_trg_item();

drop trigger if exists trg_permuta_unidade_situacao on public.hub_permuta_unidade;
create trigger trg_permuta_unidade_situacao
  after insert or delete or update of valor, deleted_at
  on public.hub_permuta_unidade for each row execute function public.fn__permuta_situacao_trg_item();

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4) parcela SEM vencimento NÃO gera título (nem previsto): o vínculo financeiro nasce só quando a data existir.
--    Quando a data for preenchida depois (update), o vínculo nasce normalmente (ON CONFLICT mantém idempotente).
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fn__permuta_vinculo_nasce()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
DECLARE v_tipo text; v_permuta uuid; v_valor numeric;
BEGIN
  IF TG_TABLE_NAME = 'hub_permuta' THEN
    v_tipo := 'chaves'; v_permuta := NEW.id; v_valor := NULL;
  ELSIF TG_TABLE_NAME = 'hub_permuta_movimento' THEN
    v_tipo := 'movimento'; v_permuta := NEW.permuta_id; v_valor := NEW.valor;
  ELSIF TG_TABLE_NAME = 'hub_permuta_parcela' THEN
    -- parcela sem data de vencimento fica "aguardando data": não nasce título nem previsto.
    IF NEW.vencimento IS NULL THEN RETURN NEW; END IF;
    v_tipo := 'parcela'; v_permuta := NEW.permuta_id; v_valor := NEW.valor;
  ELSIF TG_TABLE_NAME = 'hub_permuta_aditivo' THEN
    v_tipo := 'aditivo'; v_permuta := NEW.permuta_id; v_valor := NEW.valor;
  ELSIF TG_TABLE_NAME = 'hub_permuta_reajuste' THEN
    v_tipo := 'reajuste'; v_permuta := NEW.permuta_id; v_valor := NEW.valor_reajuste;
  ELSE
    RETURN NEW;
  END IF;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  VALUES (NEW.company_id, v_permuta, v_tipo, NEW.id, v_valor)
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  RETURN NEW;
END $function$;

drop trigger if exists trg_permuta_vinculo_nasce_data on public.hub_permuta_parcela;
create trigger trg_permuta_vinculo_nasce_data
  after update of vencimento on public.hub_permuta_parcela
  for each row when (old.vencimento is null and new.vencimento is not null)
  execute function public.fn__permuta_vinculo_nasce();

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 5) validação: FALTA vira 'pendencia' (não conta em bloqueios); ERRO (conta que não fecha) continua 'bloqueio'.
--    Espelho EXATO de validarPayload em src/lib/permutas/leituraContrato.ts (gate check-permuta-leitura-contrato).
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fn_permuta_leitura_validar(p_payload jsonb)
 returns jsonb language plpgsql immutable set search_path to 'public' as $function$
DECLARE
  p jsonb := COALESCE(p_payload -> 'permuta', '{}'::jsonb);
  v_total numeric := public.fn__permuta_num(p -> 'valor_total');
  v_perm numeric := COALESCE(public.fn__permuta_num(p -> 'valor_permuta'), 0);
  v_din numeric := COALESCE(public.fn__permuta_num(p -> 'valor_dinheiro'), 0);
  v_ind numeric := public.fn__permuta_num(p -> 'valor_total_em_indice');
  v_base numeric := public.fn__permuta_num(p -> 'indice_base_valor');
  v_pnota numeric := public.fn__permuta_num(p -> 'pct_permuta_por_nota');
  v_dnota numeric := public.fn__permuta_num(p -> 'pct_dinheiro_por_nota');
  v_ass date := public.fn__permuta_data(p -> 'data_assinatura');
  v_ini date := public.fn__permuta_data(p -> 'prazo_execucao_inicio');
  v_fim date := public.fn__permuta_data(p -> 'prazo_execucao_fim');
  v_ent date := public.fn__permuta_data(p -> 'entrega_imovel_prevista');
  v_soma_parc numeric := 0; v_n_parc_din int := 0; v_soma_un numeric := 0; v_n_un_valor int := 0; v_n_un_sem int := 0;
  v_probs jsonb := '[]'::jsonb; r jsonb; v_venc date; v_val numeric; v_vi numeric; i int := 0;
  v_ant date; v_fora int := 0; v_sem_venc int := 0; v_campo text;
BEGIN
  -- 1) valor total — FALTA (pendência, não trava); se tem total mas Σ partes não fecha → ERRO (bloqueio).
  IF v_total IS NULL OR v_total <= 0 THEN
    v_probs := v_probs || jsonb_build_object('codigo','valor_total_ausente','severidade','pendencia','campo','valor_total',
      'porque','O contrato ficou sem o valor total.',
      'o_que_fazer','Preencha o valor total do contrato (está na cláusula de preço/valor).');
  ELSIF abs((v_perm + v_din) - v_total) > 0.05 THEN
    v_probs := v_probs || jsonb_build_object('codigo','soma_partes','severidade','bloqueio',
      'porque', format('Permuta R$ %s + dinheiro R$ %s = R$ %s, mas o total é R$ %s (diferença R$ %s).',
        public.fn__permuta_brl(v_perm), public.fn__permuta_brl(v_din),
        public.fn__permuta_brl(v_perm+v_din), public.fn__permuta_brl(v_total),
        public.fn__permuta_brl(abs(v_perm+v_din-v_total))),
      'o_que_fazer','Confira no contrato quanto é pago em imóvel e quanto em dinheiro; a soma tem de fechar o total.');
  END IF;

  -- 3) Σ parcelas em dinheiro = parte em dinheiro; vencimentos válidos e em ordem
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'parcelas', '[]'::jsonb)) x LOOP
    i := i + 1;
    v_val := public.fn__permuta_num(r -> 'valor_dinheiro');
    v_venc := public.fn__permuta_data(r -> 'vencimento');
    IF v_val IS NOT NULL AND v_val > 0 THEN v_soma_parc := v_soma_parc + v_val; v_n_parc_din := v_n_parc_din + 1; END IF;
    IF v_venc IS NULL THEN v_sem_venc := v_sem_venc + 1;
    ELSE
      IF extract(year FROM v_venc) NOT BETWEEN 1990 AND 2100 THEN v_fora := v_fora + 1; END IF;
      IF v_ant IS NOT NULL AND v_venc < v_ant AND COALESCE(r ->> 'tipo','') NOT IN ('chaves','reforco','balao','final','permuta') THEN
        v_fora := v_fora + 1; END IF;
      IF COALESCE(r ->> 'tipo','') NOT IN ('chaves','reforco','balao','final','permuta') THEN v_ant := v_venc; END IF;
    END IF;
    v_vi := public.fn__permuta_num(r -> 'valor_em_indice');
    IF v_vi IS NOT NULL AND v_base IS NOT NULL AND v_base > 0 AND COALESCE(v_val, 0) > 0
       AND abs(v_vi * v_base - v_val) > 0.005 * v_val THEN
      v_probs := v_probs || jsonb_build_object('codigo','parcela_indice_x_cotacao','severidade','atencao',
        'porque', format('Parcela %s: %s no índice × %s = R$ %s, mas a parcela diz R$ %s.', COALESCE(r ->> 'numero', i::text),
          replace(v_vi::text,'.',','), replace(v_base::text,'.',','), public.fn__permuta_brl(round(v_vi*v_base,2)), public.fn__permuta_brl(v_val)),
        'o_que_fazer','Confira a quantidade em índice e o valor da parcela no cronograma do contrato.');
    END IF;
  END LOOP;
  -- parcela sem vencimento = FALTA (fica "aguardando data"); não trava e não vira título até a data existir.
  IF v_sem_venc > 0 THEN
    v_probs := v_probs || jsonb_build_object('codigo','parcela_sem_vencimento','severidade','pendencia','campo','parcelas',
      'porque', v_sem_venc || ' parcela(s) ficaram sem data de vencimento.',
      'o_que_fazer','Preencha o vencimento quando souber; a parcela fica aguardando data e não gera título até lá.');
  END IF;
  IF v_n_parc_din > 0 AND abs(v_soma_parc - v_din) > 0.05 THEN
    v_probs := v_probs || jsonb_build_object('codigo','soma_parcelas_dinheiro','severidade','bloqueio',
      'porque', format('As %s parcelas em dinheiro somam R$ %s, mas a parte em dinheiro é R$ %s (diferença R$ %s).', v_n_parc_din,
        public.fn__permuta_brl(v_soma_parc), public.fn__permuta_brl(v_din),
        public.fn__permuta_brl(abs(v_soma_parc-v_din))),
      'o_que_fazer','Confira o cronograma: falta ou sobra parcela, ou o valor de alguma está errado.');
  END IF;

  -- 4) valor em índice × cotação base ≈ valor em R$ (ERRO: conta que não fecha, > 0,5%)
  IF v_ind IS NOT NULL AND v_base IS NOT NULL AND v_total IS NOT NULL AND v_total > 0
     AND abs(v_ind * v_base - v_total) > 0.005 * v_total THEN
    v_probs := v_probs || jsonb_build_object('codigo','indice_x_cotacao','severidade','bloqueio',
      'porque', format('%s no índice × cotação base %s = R$ %s, longe do total de R$ %s (mais de 0,5%%).', replace(v_ind::text,'.',','), replace(v_base::text,'.',','),
        public.fn__permuta_brl(round(v_ind*v_base,2)), public.fn__permuta_brl(v_total)),
      'o_que_fazer','Confira a quantidade em índice e o valor do índice no mês-base (ex.: INCC-M fev/24 = 1.090,871).');
  END IF;
  -- só um dos dois (quantidade em índice OU valor no mês-base) = FALTA do par
  IF (v_ind IS NOT NULL) <> (v_base IS NOT NULL) THEN
    v_probs := v_probs || jsonb_build_object('codigo','indice_incompleto','severidade','pendencia','campo','indice_base_valor',
      'porque','O contrato tem só um dos dois: a quantidade em índice ou o valor do índice no mês-base.',
      'o_que_fazer','Preencha os dois (ou nenhum) para o sistema conferir a conta e corrigir o saldo.');
  END IF;

  -- unidades: índice × base por imóvel (ERRO) · soma dos imóveis × parte em permuta (atenção) · imóvel sem valor (FALTA)
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'unidades', '[]'::jsonb)) x LOOP
    v_val := public.fn__permuta_num(r -> 'valor');
    v_vi := public.fn__permuta_num(r -> 'valor_em_indice');
    IF v_val IS NOT NULL THEN v_soma_un := v_soma_un + v_val; v_n_un_valor := v_n_un_valor + 1; ELSE v_n_un_sem := v_n_un_sem + 1; END IF;
    IF v_vi IS NOT NULL AND v_base IS NOT NULL AND v_base > 0 AND COALESCE(v_val,0) > 0 AND abs(v_vi * v_base - v_val) > 0.005 * v_val THEN
      v_probs := v_probs || jsonb_build_object('codigo','unidade_indice_x_cotacao','severidade','bloqueio',
        'porque', format('Imóvel %s: %s no índice × %s = R$ %s, mas o valor do imóvel é R$ %s.', COALESCE(r ->> 'unidade','?'), replace(v_vi::text,'.',','), replace(v_base::text,'.',','),
          public.fn__permuta_brl(round(v_vi*v_base,2)), public.fn__permuta_brl(v_val)),
        'o_que_fazer','Confira o valor do imóvel e a quantidade em índice na cláusula do imóvel.');
    END IF;
  END LOOP;
  IF v_n_un_sem > 0 THEN
    v_probs := v_probs || jsonb_build_object('codigo','unidade_sem_valor','severidade','pendencia','campo','unidades',
      'porque', v_n_un_sem || ' imóvel(is) ficaram sem valor.',
      'o_que_fazer','Preencha o valor de cada imóvel quando souber.');
  END IF;
  IF v_n_un_valor > 0 AND v_perm > 0 AND abs(v_soma_un - v_perm) > 0.05 THEN
    v_probs := v_probs || jsonb_build_object('codigo','soma_imoveis','severidade','atencao',
      'porque', format('Os imóveis somam R$ %s e a parte em permuta é R$ %s (diferença R$ %s).',
        public.fn__permuta_brl(v_soma_un), public.fn__permuta_brl(v_perm), public.fn__permuta_brl(abs(v_soma_un-v_perm))),
      'o_que_fazer','Pode ser torna, saldo para aditivo futuro ou erro do contrato. Confira e anote o motivo antes de confirmar.');
  END IF;

  -- regra por nota: % permuta + % dinheiro = 100 (ERRO)
  IF v_pnota IS NOT NULL AND v_dnota IS NOT NULL AND abs(v_pnota + v_dnota - 100) > 0.1 THEN
    v_probs := v_probs || jsonb_build_object('codigo','pct_por_nota','severidade','bloqueio',
      'porque', format('Por nota: %s%% em permuta + %s%% em dinheiro = %s%%, não 100%%.', replace(v_pnota::text,'.',','), replace(v_dnota::text,'.',','), replace((v_pnota + v_dnota)::text,'.',',')),
      'o_que_fazer','Confira a cláusula da forma de pagamento de cada nota/medição.');
  END IF;

  -- 5) datas coerentes — data digitada que não existe no calendário é ERRO (digitação); data vazia é FALTA (acima).
  FOREACH v_campo IN ARRAY ARRAY['data_assinatura','prazo_execucao_inicio','prazo_execucao_fim','entrega_imovel_prevista','indice_base_mes'] LOOP
    IF COALESCE(p ->> v_campo, '') <> '' AND public.fn__permuta_data(p -> v_campo) IS NULL THEN
      v_probs := v_probs || jsonb_build_object('codigo','data_invalida','severidade','bloqueio','campo',v_campo,
        'porque', format('A data "%s" (%s) não existe no calendário.', p ->> v_campo, replace(v_campo,'_',' ')),
        'o_que_fazer','Confira a data no contrato (pode ser erro de digitação dele, ex.: 39/09/2031) e corrija aqui.');
    END IF;
  END LOOP;
  -- datas de execução/entrega VAZIAS = FALTA (pendência)
  IF v_ini IS NULL THEN
    v_probs := v_probs || jsonb_build_object('codigo','prazo_execucao_inicio','severidade','pendencia','campo','prazo_execucao_inicio',
      'porque','Não foi informado o início da execução.', 'o_que_fazer','Preencha a data de início da obra/serviço quando souber.');
  END IF;
  IF v_fim IS NULL THEN
    v_probs := v_probs || jsonb_build_object('codigo','prazo_execucao_fim','severidade','pendencia','campo','prazo_execucao_fim',
      'porque','Não foi informado o fim da execução.', 'o_que_fazer','Preencha a data de fim da obra/serviço quando souber.');
  END IF;
  IF v_ent IS NULL THEN
    v_probs := v_probs || jsonb_build_object('codigo','entrega_imovel_prevista','severidade','pendencia','campo','entrega_imovel_prevista',
      'porque','Não foi informada a entrega do imóvel.', 'o_que_fazer','Preencha a data prevista de entrega (chaves) quando souber.');
  END IF;
  -- número do contrato VAZIO = FALTA (pendência)
  IF COALESCE(btrim(p ->> 'numero_contrato'), '') = '' THEN
    v_probs := v_probs || jsonb_build_object('codigo','numero_contrato','severidade','pendencia','campo','numero_contrato',
      'porque','O contrato ficou sem número.', 'o_que_fazer','Preencha o número do contrato quando tiver.');
  END IF;

  IF v_ini IS NOT NULL AND v_fim IS NOT NULL AND v_fim < v_ini THEN
    v_probs := v_probs || jsonb_build_object('codigo','datas_execucao','severidade','bloqueio',
      'porque','O fim da execução está antes do início.', 'o_que_fazer','Confira as datas de início e fim da obra/serviço.');
  END IF;
  IF v_ass IS NOT NULL AND v_ent IS NOT NULL AND v_ent < v_ass THEN
    v_probs := v_probs || jsonb_build_object('codigo','datas_entrega','severidade','bloqueio',
      'porque','A entrega do imóvel está antes da assinatura do contrato.', 'o_que_fazer','Confira a data de entrega (chaves).');
  END IF;
  IF v_ass IS NOT NULL AND v_fim IS NOT NULL AND v_fim < v_ass THEN
    v_probs := v_probs || jsonb_build_object('codigo','datas_assinatura','severidade','atencao',
      'porque','O fim da execução está antes da assinatura.', 'o_que_fazer','Confira se o contrato foi assinado depois de executado (regularização).');
  END IF;
  IF v_fora > 0 THEN
    v_probs := v_probs || jsonb_build_object('codigo','parcelas_fora_de_ordem','severidade','atencao',
      'porque', v_fora || ' parcela(s) com vencimento fora de ordem ou fora de 1990–2100.',
      'o_que_fazer','Confira o cronograma de parcelas.');
  END IF;

  RETURN jsonb_build_object('ok', true,
    'bloqueios', (SELECT count(*) FROM jsonb_array_elements(v_probs) e WHERE e ->> 'severidade' = 'bloqueio'),
    'pendencias', (SELECT count(*) FROM jsonb_array_elements(v_probs) e WHERE e ->> 'severidade' = 'pendencia'),
    'problemas', v_probs);
END $function$;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 6) aplicar leitura: aceita FALTA (grava "Incompleta"); parcela sem data é PERSISTIDA (aguardando data), sem
--    título; situação recalculada uma vez no fim (sem recomputo por linha). ERRO continua travando como hoje.
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fn_permuta_aplicar_leitura(p_documento_id uuid, p_payload jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
DECLARE
  v_doc record; v_val jsonb; v_bloq int; v_conf boolean := COALESCE((p_payload ->> 'confirmar_divergencias')::boolean, false);
  v_just text := NULLIF(btrim(COALESCE(p_payload ->> 'justificativa','')), '');
  p jsonb := COALESCE(p_payload -> 'permuta', '{}'::jsonb);
  v_id uuid; v_perm numeric; v_din numeric; v_total numeric; v_tipo text; v_ativo text; v_u1 jsonb; v_vinc uuid;
  r jsonb; v_papel text; v_doc_parte text; v_ptipo text; v_n jsonb := '{}'::jsonb; v_k int; v_pend int := 0; v_ordem int := 0;
  v_sentido text; v_amort text;
BEGIN
  SELECT id, company_id, status, tipo_doc, permuta_id INTO v_doc
    FROM public.hub_permuta_documento WHERE id = p_documento_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN public.fn__permuta_leitor_erro('documento_nao_encontrado', 'O contrato lido não foi encontrado.', 'Envie o contrato de novo.');
  END IF;
  PERFORM public.fn__guarda_empresa(v_doc.company_id);
  IF v_doc.status = 'aplicado' THEN
    RETURN public.fn__permuta_leitor_erro('ja_aplicado', 'Este contrato já preencheu uma permuta.',
      'Abra a ficha da permuta que ele criou.', jsonb_build_object('permuta_id', v_doc.permuta_id));
  END IF;
  IF v_doc.status <> 'lido' THEN
    RETURN public.fn__permuta_leitor_erro('leitura_nao_concluida', 'O contrato ainda não foi lido (situação: ' || v_doc.status || ').',
      'Espere a leitura terminar ou clique em "Ler de novo".');
  END IF;
  IF v_doc.tipo_doc = 'aditivo' THEN
    RETURN public.fn__permuta_leitor_erro('use_aditivo', 'Este arquivo é um aditivo, não um contrato novo.',
      'Abra a ficha da permuta e use "Subir aditivo/anexo" para comparar e aplicar as mudanças.');
  END IF;

  -- valida ANTES de gravar: só ERRO (bloqueio) trava; FALTA (pendência) grava "Incompleta".
  v_val := public.fn_permuta_leitura_validar(p_payload);
  v_bloq := COALESCE((v_val ->> 'bloqueios')::int, 0);
  IF v_bloq > 0 AND NOT v_conf THEN
    RETURN public.fn__permuta_leitor_erro('validacao',
      v_bloq || ' conferência(s) não fecharam: ' || (SELECT string_agg(e ->> 'porque', ' ') FROM jsonb_array_elements(v_val -> 'problemas') e WHERE e ->> 'severidade' = 'bloqueio'),
      'Corrija os campos marcados na prévia. Se o próprio contrato tem a divergência, marque "Confirmar mesmo assim" e escreva o motivo.',
      jsonb_build_object('problemas', v_val -> 'problemas'));
  END IF;
  IF v_bloq > 0 AND (v_just IS NULL OR length(v_just) < 10) THEN
    RETURN public.fn__permuta_leitor_erro('justificativa_obrigatoria',
      'Para gravar com divergência é preciso dizer o motivo.',
      'Escreva em uma frase por que o contrato está assim (ex.: "diferença de R$ 2.040 é torna paga à parte").');
  END IF;

  v_total := public.fn__permuta_num(p -> 'valor_total');
  v_perm := COALESCE(public.fn__permuta_num(p -> 'valor_permuta'), 0);
  v_din := COALESCE(public.fn__permuta_num(p -> 'valor_dinheiro'), 0);
  v_tipo := CASE WHEN v_din = 0 AND v_perm > 0 THEN '100_permuta' WHEN v_perm = 0 AND v_din > 0 THEN '100_dinheiro' ELSE 'misto' END;
  v_u1 := (p_payload -> 'unidades') -> 0;
  v_ativo := COALESCE(public.fn__permuta_txt(p -> 'ativo_descr', 300),
                      NULLIF(btrim(concat_ws(' ', public.fn__permuta_txt(v_u1 -> 'unidade', 80), public.fn__permuta_txt(v_u1 -> 'edificio', 120))), ''),
                      public.fn__permuta_txt(p -> 'numero_contrato', 120), 'Contrato lido em ' || to_char(now(), 'DD/MM/YYYY'));
  v_sentido := CASE WHEN p ->> 'sentido' IN ('recebemos_imovel','compramos_imovel') THEN p ->> 'sentido' END;
  v_amort := CASE WHEN upper(COALESCE(p ->> 'sistema_amortizacao','')) IN ('SAC','PRICE') THEN upper(p ->> 'sistema_amortizacao')
                  WHEN p ->> 'sistema_amortizacao' = 'nenhum' THEN 'nenhum' END;
  v_vinc := CASE WHEN COALESCE(p ->> 'contrato_vinculado_id','') ~ '^[0-9a-f-]{36}$' THEN (p ->> 'contrato_vinculado_id')::uuid END;
  IF v_vinc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hub_permuta WHERE id = v_vinc AND company_id = v_doc.company_id AND deleted_at IS NULL) THEN
    RETURN public.fn__permuta_leitor_erro('vinculado_invalido', 'O contrato vinculado escolhido não é desta empresa.',
      'Escolha o contrato vinculado na lista da prévia (ou deixe em branco).');
  END IF;

  -- carga em lote: sync de situação roda UMA vez no fim (RD prod 03/10 — nada de função por linha em volume).
  PERFORM set_config('permuta.bulk', '1', true);

  INSERT INTO public.hub_permuta (
    company_id, contratante, ativo_descr, tipo_contrato, pct_permuta, valor_permuta, valor_dinheiro, indice_reajuste, data_base,
    status, contrato_anexo, criado_por, unidade_edificio, unidade_numero, data_prevista_chaves,
    numero_contrato, data_assinatura, sentido, valor_total, valor_total_em_indice, indice_base_valor, indice_base_mes,
    indice_pos_chaves, so_variacao_positiva, juros_pos_chaves_pct_am, sistema_amortizacao, pct_permuta_por_nota,
    pct_dinheiro_por_nota, multa_mora_pct, juros_mora_pct_am, honorarios_pct, multa_rescisao_pct, prazo_execucao_inicio,
    prazo_execucao_fim, entrega_imovel_prevista, tolerancia_entrega_dias, contrato_vinculado_id, tabela_precos_congelada, foro,
    documento_id)
  VALUES (
    v_doc.company_id, public.fn__permuta_txt(p -> 'contratante', 300), v_ativo, v_tipo,
    CASE WHEN v_total > 0 THEN round(v_perm / v_total * 100, 4) END, v_perm, v_din,
    public.fn__permuta_txt(p -> 'indice_reajuste', 40), public.fn__permuta_data(p -> 'indice_base_mes'),
    'a_iniciar', NULL, auth.uid(),
    public.fn__permuta_txt(v_u1 -> 'edificio', 200), public.fn__permuta_txt(v_u1 -> 'unidade', 80),
    COALESCE(public.fn__permuta_data(p -> 'entrega_imovel_prevista'), public.fn__permuta_data(v_u1 -> 'entrega_prevista')),
    public.fn__permuta_txt(p -> 'numero_contrato', 120), public.fn__permuta_data(p -> 'data_assinatura'), v_sentido, v_total,
    public.fn__permuta_num(p -> 'valor_total_em_indice'), public.fn__permuta_num(p -> 'indice_base_valor'),
    public.fn__permuta_data(p -> 'indice_base_mes'), public.fn__permuta_txt(p -> 'indice_pos_chaves', 60),
    COALESCE((p ->> 'so_variacao_positiva')::boolean, true), public.fn__permuta_num(p -> 'juros_pos_chaves_pct_am'), v_amort,
    public.fn__permuta_num(p -> 'pct_permuta_por_nota'), public.fn__permuta_num(p -> 'pct_dinheiro_por_nota'),
    public.fn__permuta_num(p -> 'multa_mora_pct'), public.fn__permuta_num(p -> 'juros_mora_pct_am'),
    public.fn__permuta_num(p -> 'honorarios_pct'), public.fn__permuta_num(p -> 'multa_rescisao_pct'),
    public.fn__permuta_data(p -> 'prazo_execucao_inicio'), public.fn__permuta_data(p -> 'prazo_execucao_fim'),
    public.fn__permuta_data(p -> 'entrega_imovel_prevista'), public.fn__permuta_num(p -> 'tolerancia_entrega_dias')::int,
    v_vinc, (p ->> 'tabela_precos_congelada')::boolean, public.fn__permuta_txt(p -> 'foro', 200), p_documento_id)
  RETURNING id INTO v_id;

  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'partes', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'nome', 300) IS NULL;
    v_papel := lower(COALESCE(public.fn__permuta_txt(r -> 'papel', 40), 'outro'));
    v_doc_parte := regexp_replace(COALESCE(public.fn__permuta_txt(r -> 'cnpj_cpf', 40), ''), '\D', '', 'g');
    INSERT INTO public.hub_permuta_parte (permuta_id, company_id, papel, nome, documento, obs, criado_por,
                                          papel_contrato, representante, email, telefone, documento_id)
    VALUES (v_id, v_doc.company_id,
            CASE v_papel WHEN 'contratante' THEN 'contratante' WHEN 'interveniente' THEN 'interveniente'
                         WHEN 'permutante' THEN 'proprietario' WHEN 'vendedora' THEN 'proprietario'
                         WHEN 'proprietario' THEN 'proprietario' WHEN 'procurador' THEN 'procurador' ELSE 'outro' END,
            public.fn__permuta_txt(r -> 'nome', 300),
            CASE WHEN length(v_doc_parte) = 14 THEN v_doc_parte END, NULL, auth.uid(),
            v_papel, public.fn__permuta_txt(r -> 'representante', 300), public.fn__permuta_txt(r -> 'email', 200),
            public.fn__permuta_txt(r -> 'telefone', 60), p_documento_id);
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('partes', v_k);

  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'unidades', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'unidade', 80) IS NULL AND public.fn__permuta_txt(r -> 'edificio', 200) IS NULL
              AND public.fn__permuta_txt(r -> 'endereco', 300) IS NULL;
    INSERT INTO public.hub_permuta_unidade (company_id, permuta_id, edificio, endereco, unidade, vagas, area_privativa_m2, valor,
                                            valor_em_indice, entrega_prevista, observacao, documento_id, criado_por)
    VALUES (v_doc.company_id, v_id, public.fn__permuta_txt(r -> 'edificio', 200), public.fn__permuta_txt(r -> 'endereco', 300),
            public.fn__permuta_txt(r -> 'unidade', 80), public.fn__permuta_txt(r -> 'vagas', 120),
            public.fn__permuta_num(r -> 'area_privativa_m2'), public.fn__permuta_num(r -> 'valor'),
            public.fn__permuta_num(r -> 'valor_em_indice'), public.fn__permuta_data(r -> 'entrega_prevista'),
            public.fn__permuta_txt(r -> 'observacao', 500), p_documento_id, auth.uid());
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('unidades', v_k);

  -- parcelas: valor = parte em DINHEIRO; a parte abatida por permuta fica em valor_permuta. Parcela SEM vencimento
  -- é PERSISTIDA "aguardando data" (vencimento null) e NÃO gera título — o vínculo nasce quando a data for preenchida.
  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'parcelas', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_num(r -> 'valor_dinheiro') IS NULL
              AND public.fn__permuta_num(r -> 'valor_permuta') IS NULL
              AND public.fn__permuta_data(r -> 'vencimento') IS NULL
              AND public.fn__permuta_num(r -> 'numero') IS NULL;
    v_ptipo := lower(COALESCE(r ->> 'tipo', 'mensal'));
    INSERT INTO public.hub_permuta_parcela (permuta_id, company_id, tipo, numero, descricao, vencimento, valor, criado_por,
                                            total_parcelas, valor_indice, valor_permuta, tipo_contrato_original, documento_id)
    VALUES (v_id, v_doc.company_id,
            CASE v_ptipo WHEN 'entrada' THEN 'entrada' WHEN 'mensal' THEN 'mensal' WHEN 'chaves' THEN 'chaves'
                         WHEN 'reforco' THEN 'balao' WHEN 'balao' THEN 'balao' ELSE 'outro' END,
            public.fn__permuta_num(r -> 'numero')::int, public.fn__permuta_txt(r -> 'descricao', 300),
            public.fn__permuta_data(r -> 'vencimento'), COALESCE(public.fn__permuta_num(r -> 'valor_dinheiro'), 0), auth.uid(),
            public.fn__permuta_num(r -> 'total_parcelas')::int, public.fn__permuta_num(r -> 'valor_em_indice'),
            public.fn__permuta_num(r -> 'valor_permuta'), v_ptipo, p_documento_id);
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('parcelas', v_k);

  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'precos', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'descricao', 500) IS NULL;
    v_ordem := v_ordem + 1;
    INSERT INTO public.hub_permuta_preco_item (company_id, permuta_id, descricao, unidade, quantidade_estimada, preco_unitario,
                                               total, desconto_pct, congelado, ordem, documento_id, criado_por)
    VALUES (v_doc.company_id, v_id, public.fn__permuta_txt(r -> 'descricao', 500), public.fn__permuta_txt(r -> 'unidade', 20),
            public.fn__permuta_num(r -> 'quantidade'), public.fn__permuta_num(r -> 'preco_unitario'), public.fn__permuta_num(r -> 'total'),
            CASE WHEN public.fn__permuta_num(r -> 'desconto_pct') IS NOT NULL THEN LEAST(GREATEST(public.fn__permuta_num(r -> 'desconto_pct'), 0), 100) END,
            COALESCE((r ->> 'congelada')::boolean, (p ->> 'tabela_precos_congelada')::boolean, false), v_ordem, p_documento_id, auth.uid());
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('precos', v_k);

  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'obrigacoes', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'descricao', 1000) IS NULL;
    INSERT INTO public.hub_permuta_obrigacao (company_id, permuta_id, lado, tipo, descricao, clausula_ref, data_limite, recorrencia,
                                              antecedencia_alerta_dias, documento_id, criado_por)
    VALUES (v_doc.company_id, v_id,
            CASE WHEN r ->> 'lado' = 'deles' THEN 'deles' ELSE 'nossa' END,
            CASE WHEN r ->> 'tipo' IN ('pagamento','entrega_servico','entrega_imovel','documento','medicao','nota_fiscal','producao_minima',
                                       'garantia','cessao','escritura','multa') THEN r ->> 'tipo' ELSE 'outro' END,
            public.fn__permuta_txt(r -> 'descricao', 1000), public.fn__permuta_txt(r -> 'clausula', 60),
            public.fn__permuta_data(r -> 'data_limite'),
            CASE WHEN COALESCE(r ->> 'recorrencia','') ~ '^(mensal:([1-9]|[12][0-9]|3[01])|semanal:[1-7]|anual:(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$'
                 THEN r ->> 'recorrencia' END,
            CASE WHEN public.fn__permuta_num(r -> 'antecedencia_alerta_dias') IS NULL THEN 7 ELSE LEAST(GREATEST(public.fn__permuta_num(r -> 'antecedencia_alerta_dias')::int, 0), 365) END, p_documento_id, auth.uid());
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('obrigacoes', v_k);

  -- alertas: os da leitura (conferidos) + os de ERRO/atenção da validação + as divergências confirmadas com o motivo.
  -- FALTA (pendência) NÃO vira alerta: fica na lista de pendências da permuta (selo "Incompleta").
  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'alertas', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'descricao', 1000) IS NULL;
    INSERT INTO public.hub_permuta_alerta (company_id, permuta_id, documento_id, severidade, origem, descricao, clausula_ref, criado_por)
    VALUES (v_doc.company_id, v_id, p_documento_id,
            CASE WHEN r ->> 'severidade' IN ('info','atencao','critico') THEN r ->> 'severidade' ELSE 'atencao' END, 'leitura',
            public.fn__permuta_txt(r -> 'descricao', 1000), public.fn__permuta_txt(r -> 'clausula', 60), auth.uid());
    v_k := v_k + 1;
  END LOOP;
  FOR r IN SELECT e FROM jsonb_array_elements(v_val -> 'problemas') e LOOP
    CONTINUE WHEN r ->> 'severidade' = 'pendencia';
    INSERT INTO public.hub_permuta_alerta (company_id, permuta_id, documento_id, severidade, origem, descricao, nota, criado_por)
    VALUES (v_doc.company_id, v_id, p_documento_id,
            CASE WHEN r ->> 'severidade' = 'bloqueio' THEN 'critico' ELSE 'atencao' END, 'validacao',
            (r ->> 'porque') || ' ' || (r ->> 'o_que_fazer'),
            CASE WHEN r ->> 'severidade' = 'bloqueio' THEN 'Confirmado com divergência: ' || v_just END, auth.uid());
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('alertas', v_k);

  -- amarra o documento (e os anexos lidos junto) à permuta
  UPDATE public.hub_permuta_documento
     SET permuta_id = v_id, status = 'aplicado', aplicado_em = now(), aplicado_por = auth.uid(), atualizado_em = now()
   WHERE id = p_documento_id
      OR (documento_principal_id = p_documento_id AND deleted_at IS NULL AND status IN ('enviado','lendo','lido'));

  -- fim da carga: calcula a situação (completa/incompleta + pendências) UMA vez.
  PERFORM set_config('permuta.bulk', '', true);
  PERFORM public.fn__permuta_situacao_sync(v_id);

  -- itens aguardando o financeiro (tabela da Permutas 2.0; 0 enquanto ela não existir)
  IF to_regclass('public.hub_permuta_vinculo_fin') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.hub_permuta_vinculo_fin WHERE permuta_id = $1 AND decisao = ''pendente''' INTO v_pend USING v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'permuta_id', v_id, 'criados', v_n, 'financeiro_pendente', v_pend,
                            'situacao', (SELECT situacao FROM public.hub_permuta WHERE id = v_id),
                            'pendencias', (SELECT pendencias FROM public.hub_permuta WHERE id = v_id),
                            'problemas', v_val -> 'problemas');
END $function$;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 7) completar depois: preencher as FALTAS da permuta (campos do leitor) e a data da parcela "aguardando data".
--    Guardadas por empresa; aditivas; SELECT/EXECUTE só para authenticated (REVOKE anon/PUBLIC — RD-52/Supabase).
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fn_permuta_pendencia_preencher(p_permuta_id uuid, p_campos jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  UPDATE public.hub_permuta SET
    numero_contrato         = CASE WHEN p_campos ? 'numero_contrato'         THEN NULLIF(btrim(p_campos ->> 'numero_contrato'),'') ELSE numero_contrato END,
    valor_total             = CASE WHEN p_campos ? 'valor_total'             THEN public.fn__permuta_num(p_campos -> 'valor_total')             ELSE valor_total END,
    valor_total_em_indice   = CASE WHEN p_campos ? 'valor_total_em_indice'   THEN public.fn__permuta_num(p_campos -> 'valor_total_em_indice')   ELSE valor_total_em_indice END,
    indice_base_valor       = CASE WHEN p_campos ? 'indice_base_valor'       THEN public.fn__permuta_num(p_campos -> 'indice_base_valor')       ELSE indice_base_valor END,
    indice_base_mes         = CASE WHEN p_campos ? 'indice_base_mes'         THEN public.fn__permuta_data(p_campos -> 'indice_base_mes')        ELSE indice_base_mes END,
    prazo_execucao_inicio   = CASE WHEN p_campos ? 'prazo_execucao_inicio'   THEN public.fn__permuta_data(p_campos -> 'prazo_execucao_inicio')  ELSE prazo_execucao_inicio END,
    prazo_execucao_fim      = CASE WHEN p_campos ? 'prazo_execucao_fim'      THEN public.fn__permuta_data(p_campos -> 'prazo_execucao_fim')     ELSE prazo_execucao_fim END,
    entrega_imovel_prevista = CASE WHEN p_campos ? 'entrega_imovel_prevista' THEN public.fn__permuta_data(p_campos -> 'entrega_imovel_prevista') ELSE entrega_imovel_prevista END,
    atualizado_em = now()
  WHERE id = p_permuta_id;
  PERFORM public.fn__permuta_situacao_sync(p_permuta_id);
  RETURN jsonb_build_object('ok', true, 'situacao', (SELECT situacao FROM public.hub_permuta WHERE id = p_permuta_id),
                            'pendencias', (SELECT pendencias FROM public.hub_permuta WHERE id = p_permuta_id));
END $function$;

create or replace function public.fn_permuta_parcela_definir_vencimento(p_id uuid, p_vencimento date, p_valor numeric default null)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
DECLARE v_company uuid; v_perm uuid;
BEGIN
  SELECT company_id, permuta_id INTO v_company, v_perm FROM public.hub_permuta_parcela WHERE id = p_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'parcela_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF p_vencimento IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'data_obrigatoria'); END IF;
  UPDATE public.hub_permuta_parcela
     SET vencimento = p_vencimento, valor = COALESCE(p_valor, valor), atualizado_em = now()
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'permuta_id', v_perm);
END $function$;

-- mapa {permuta_id: {situacao, pendencias, parcelas_sem_data}} para o selo na lista e o "completar" na ficha,
-- sem mexer no painel/obter (financeiro). parcelas_sem_data traz as parcelas "aguardando data" (id/numero/valor).
create or replace function public.fn_permuta_situacao_mapa(p_company_ids uuid[])
 returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select coalesce(jsonb_object_agg(h.id, jsonb_build_object(
           'situacao', h.situacao, 'pendencias', h.pendencias,
           'parcelas_sem_data', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'numero', x.numero, 'valor', x.valor)
                                                             order by x.numero nulls last, x.criado_em)
                                            from public.hub_permuta_parcela x
                                           where x.permuta_id = h.id and x.deleted_at is null and x.vencimento is null), '[]'::jsonb))), '{}'::jsonb)
    from public.hub_permuta h
   where h.deleted_at is null
     and (public.is_admin() or h.company_id in (select public.get_user_company_ids()))
     and h.company_id = any (coalesce(p_company_ids, '{}'));
$function$;

revoke all on function public.fn_permuta_situacao_mapa(uuid[]) from public, anon;
grant execute on function public.fn_permuta_situacao_mapa(uuid[]) to authenticated;
revoke all on function public.fn__permuta_pendencias(uuid) from public, anon;
revoke all on function public.fn__permuta_situacao_sync(uuid) from public, anon;
revoke all on function public.fn_permuta_pendencia_preencher(uuid, jsonb) from public, anon;
revoke all on function public.fn_permuta_parcela_definir_vencimento(uuid, date, numeric) from public, anon;
grant execute on function public.fn_permuta_pendencia_preencher(uuid, jsonb) to authenticated;
grant execute on function public.fn_permuta_parcela_definir_vencimento(uuid, date, numeric) to authenticated;
-- SECURITY DEFINER recriadas nesta migration: REVOKE anon/PUBLIC (RD-52/Supabase). As de gatilho não
-- recebem GRANT (rodam no contexto do gatilho); a RPC de aplicar leitura continua para authenticated.
revoke all on function public.fn__permuta_situacao_trg_permuta() from public, anon;
revoke all on function public.fn__permuta_situacao_trg_item() from public, anon;
revoke all on function public.fn__permuta_vinculo_nasce() from public, anon;
revoke all on function public.fn_permuta_aplicar_leitura(uuid, jsonb) from public, anon;
grant execute on function public.fn_permuta_aplicar_leitura(uuid, jsonb) to authenticated;

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 8) RD-95: "?" dos textos novos da prévia/ficha (chave nova = linha nova em erp_ajuda_campo). Idempotente.
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
insert into public.erp_ajuda_campo (chave, rota, grupo, vertical, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum) values
  ('ge.permutas.leitor.pendencias', '/dashboard/gestao-empresarial/permutas', 'Salvar com dados faltando', 'gestao_empresarial', 430,
   'Faltam informações',
   'Nada aqui: é só a lista do que o contrato ainda não trouxe (datas, número, valor de parcela).',
   'Mostra o que falta para você decidir salvar assim e completar depois — isso não impede de gravar.',
   'Faltam 3 informações: início da execução, entrega do imóvel e o vencimento de 1 parcela.',
   'Confundir com erro: aqui é só o que falta; erro (conta que não fecha) aparece em vermelho e pede confirmação.'),
  ('ge.permutas.leitor.salvar_incompleto', '/dashboard/gestao-empresarial/permutas', 'Salvar com dados faltando', 'gestao_empresarial', 431,
   'Salvar e completar depois',
   'Nada: é o botão que grava a permuta mesmo com dados faltando.',
   'Grava a permuta como "Incompleta"; você completa pela ficha quando tiver a informação, sem ficar travado.',
   'Salvou sem as datas de execução; depois abriu a ficha e preencheu — o selo "Incompleta" sumiu sozinho.',
   'Deixar para depois um ERRO (conta que não fecha): esse continua pedindo correção ou confirmação com motivo.'),
  ('ge.permutas.ficha.situacao', '/dashboard/gestao-empresarial/permutas', 'Salvar com dados faltando', 'gestao_empresarial', 432,
   'Incompleta · faltam X',
   'Nada: é o selo que mostra quantos dados ainda faltam no contrato.',
   'Enquanto houver dado faltando o selo aparece; clique em cada aviso para ir ao campo. Preenchido tudo, o selo some sozinho.',
   'Incompleta · faltam 2 — clicou em "Entrega do imóvel", informou a data e o selo baixou para "faltam 1".',
   'Achar que a permuta está errada: "Incompleta" só quer dizer que ainda falta preencher algo.'),
  ('ge.permutas.ficha.completar', '/dashboard/gestao-empresarial/permutas', 'Salvar com dados faltando', 'gestao_empresarial', 433,
   'Completar dados faltando',
   'O dado que faltava na leitura (número, datas, valor); e, na parcela, o vencimento que você ainda não tinha.',
   'Preenche aqui o que faltava. Parcela sem data fica aguardando — ao informar o vencimento, ela passa a gerar o título normalmente.',
   'Informou o vencimento de uma parcela que estava aguardando data: o título nasceu na hora.',
   'Inventar uma data só para "fechar": parcela sem data certa deve ficar aguardando, nunca com data falsa.')
on conflict (chave) do update
  set rotulo = excluded.rotulo, o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
      exemplo = excluded.exemplo, erro_comum = excluded.erro_comum, grupo = excluded.grupo, ordem = excluded.ordem;

commit;
