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

-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 9) financeiro × parcela "aguardando data" (revisão Eng. Chefe 05/12): parcela sem vencimento NÃO vira título.
--    a) sincronizar não cria vínculo para parcela sem data; b) decidir recusa com "parcela_sem_vencimento";
--    c) painel/cronograma não quebram (ano "sem_data" em vez de chave null; atraso NULL-safe; order by NULLS LAST).
--    Cópia INTEGRAL da produção (pg_get_functiondef) com mudança só nas linhas marcadas; REVOKE anon/PUBLIC mantido.
-- ──────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_vinculo_sincronizar(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n int := 0; v_k int;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__permuta_pode_financeiro(p_company_id) THEN
    RETURN public.fn__permuta_erro('sem_permissao_financeiro',
      'Só quem tem acesso ao financeiro desta empresa decide o que vai para o financeiro.',
      'Peça ao responsável da empresa para liberar a área Financeiro no seu acesso (Acessos › Funções).');
  END IF;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  SELECT h.company_id, h.id, 'chaves', h.id, NULL FROM public.hub_permuta h
   WHERE h.company_id = p_company_id AND h.deleted_at IS NULL
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  SELECT m.company_id, m.permuta_id, 'movimento', m.id, m.valor FROM public.hub_permuta_movimento m
    JOIN public.hub_permuta h ON h.id = m.permuta_id AND h.deleted_at IS NULL
   WHERE m.company_id = p_company_id AND m.deleted_at IS NULL
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  SELECT p.company_id, p.permuta_id, 'parcela', p.id, p.valor FROM public.hub_permuta_parcela p
    JOIN public.hub_permuta h ON h.id = p.permuta_id AND h.deleted_at IS NULL
   WHERE p.company_id = p_company_id AND p.deleted_at IS NULL
     AND p.vencimento IS NOT NULL   -- parcela "aguardando data" não entra na fila do financeiro (nasce quando a data existir)
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  SELECT a.company_id, a.permuta_id, 'aditivo', a.id, a.valor FROM public.hub_permuta_aditivo a
    JOIN public.hub_permuta h ON h.id = a.permuta_id AND h.deleted_at IS NULL
   WHERE a.company_id = p_company_id AND a.deleted_at IS NULL
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  SELECT r.company_id, r.permuta_id, 'reajuste', r.id, r.valor_reajuste FROM public.hub_permuta_reajuste r
    JOIN public.hub_permuta h ON h.id = r.permuta_id AND h.deleted_at IS NULL
   WHERE r.company_id = p_company_id
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  RETURN jsonb_build_object('ok', true, 'novos_pendentes', v_n);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_permuta_vinculo_decidir(p_id uuid, p_decisao text, p_motivo text DEFAULT NULL::text, p_titulo_tipo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v   public.hub_permuta_vinculo_fin%ROWTYPE;
  h   public.hub_permuta%ROWTYPE;
  m   public.hub_permuta_movimento%ROWTYPE;
  pc  public.hub_permuta_parcela%ROWTYPE;
  ad  public.hub_permuta_aditivo%ROWTYPE;
  rj  public.hub_permuta_reajuste%ROWTYPE;
  v_motivo text := NULLIF(btrim(COALESCE(p_motivo,'')), '');
  v_lado text; v_unid text; v_desc text; v_ref text; v_venc date; v_valor numeric; v_status text;
  v_titulo uuid; v_tab text; v_rec record; v_n int; v_res jsonb; v_email text;
  v_pago numeric; v_novo_pago numeric; v_hist jsonb;
BEGIN
  SELECT * INTO v FROM public.hub_permuta_vinculo_fin WHERE id = p_id FOR UPDATE;
  IF v.id IS NULL THEN
    RETURN public.fn__permuta_erro('vinculo_nao_encontrado', 'Este item não está mais na lista do financeiro.',
      'Atualize a tela; se o item foi excluído da permuta, ele saiu da fila.');
  END IF;
  PERFORM public.fn__guarda_empresa(v.company_id);
  IF NOT public.fn__permuta_pode_financeiro(v.company_id) THEN
    RETURN public.fn__permuta_erro('sem_permissao_financeiro',
      'Só quem tem acesso ao financeiro desta empresa decide o que vai para o financeiro.',
      'Peça ao responsável da empresa para liberar a área Financeiro no seu acesso (Acessos › Funções).');
  END IF;
  IF p_decisao NOT IN ('pendente','vinculado','nao_vincular') THEN
    RETURN public.fn__permuta_erro('decisao_invalida', 'A decisão precisa ser: enviar ao financeiro, não vincular ou desfazer.',
      'Use um dos botões do item.');
  END IF;
  IF p_titulo_tipo IS NOT NULL AND p_titulo_tipo NOT IN ('receber','pagar') THEN
    RETURN public.fn__permuta_erro('lado_invalido', 'O título só pode ser a receber ou a pagar.', 'Escolha "a receber" ou "a pagar".');
  END IF;
  SELECT * INTO h FROM public.hub_permuta WHERE id = v.permuta_id;
  IF h.id IS NULL OR h.deleted_at IS NOT NULL THEN
    RETURN public.fn__permuta_erro('permuta_excluida', 'A permuta deste item foi excluída.', 'Nada a decidir: o item saiu da fila.');
  END IF;
  v_unid  := public.fn__permuta_unidade_rotulo(h.id);
  v_email := public.fn_user_email_atual();

  -- mesma decisão de novo = nada muda (idempotente)
  IF p_decisao = v.decisao THEN
    RETURN jsonb_build_object('ok', true, 'id', v.id, 'decisao', v.decisao, 'titulo_tipo', v.titulo_tipo,
      'titulo_id', v.titulo_id, 'idempotente', true);
  END IF;

  -- ── NÃO VINCULAR ────────────────────────────────────────────────────────────────────────────────────────────────────
  IF p_decisao = 'nao_vincular' THEN
    IF v.decisao = 'vinculado' THEN
      RETURN public.fn__permuta_erro('desfaca_antes', 'Este item já gerou um lançamento no financeiro.',
        'Primeiro clique em "Desfazer" (estorna o lançamento) e depois marque "Não vincular".');
    END IF;
    IF v_motivo IS NULL THEN
      RETURN public.fn__permuta_erro('motivo_obrigatorio', 'Para não levar um item ao financeiro é preciso dizer o motivo.',
        'Escreva o motivo (ex.: "já lançado à mão no financeiro", "histórico anterior ao sistema").');
    END IF;
    UPDATE public.hub_permuta_vinculo_fin SET decisao = 'nao_vincular', motivo = v_motivo, titulo_tipo = NULL,
      titulo_id = NULL, decidido_por = auth.uid(), decidido_em = now(),
      historico = historico || jsonb_build_array(jsonb_build_object('em', now(), 'por', auth.uid(), 'email', v_email,
        'de', v.decisao, 'para', 'nao_vincular', 'motivo', v_motivo))
     WHERE id = v.id;
    RETURN jsonb_build_object('ok', true, 'id', v.id, 'decisao', 'nao_vincular');
  END IF;

  -- ── DESFAZER (volta a pendente) ─────────────────────────────────────────────────────────────────────────────────────
  IF p_decisao = 'pendente' THEN
    IF v_motivo IS NULL THEN
      RETURN public.fn__permuta_erro('motivo_obrigatorio', 'Desfazer uma decisão do financeiro exige o motivo (fica no histórico).',
        'Escreva por que está desfazendo (ex.: "valor errado na nota").');
    END IF;
    IF v.decisao = 'vinculado' THEN
      IF v.titulo_tipo = 'baixa_por_permuta' THEN
        -- estorna SÓ a parte baixada por permuta; o título continua existindo (RD-30)
        SELECT * INTO v_rec FROM public.erp_receber WHERE id = v.titulo_id FOR UPDATE;
        IF v_rec.id IS NULL OR v_rec.deleted_at IS NOT NULL OR v_rec.status = 'cancelado' THEN
          RETURN public.fn__permuta_erro('titulo_indisponivel', 'A nota a receber desta baixa foi excluída ou cancelada no financeiro.',
            'Restaure a nota em Receitas a Receber ou fale com o financeiro antes de desfazer.');
        END IF;
        v_pago := COALESCE(v_rec.valor_pago, 0);
        IF v_pago + 0.005 < COALESCE(v.valor, 0) THEN
          RETURN public.fn__permuta_erro('baixa_ja_estornada', 'A nota já não tem o valor baixado por permuta (alguém estornou no financeiro).',
            'Confira a nota em Receitas a Receber; se estiver certa, marque "Não vincular" com o motivo.');
        END IF;
        v_novo_pago := round(v_pago - COALESCE(v.valor, 0), 2);
        UPDATE public.erp_receber SET
          valor_pago     = v_novo_pago,
          status         = CASE WHEN v_novo_pago <= 0 THEN 'aberto' ELSE 'parcial' END,
          data_pagamento = CASE WHEN v_novo_pago <= 0 THEN NULL ELSE data_pagamento END,
          origem_baixa   = CASE WHEN v_novo_pago <= 0 THEN NULL ELSE origem_baixa END,
          observacoes    = COALESCE(observacoes, '') || format(' [ESTORNO DA BAIXA POR PERMUTA %s: R$%s · %s · motivo: %s]',
                             to_char(current_date, 'DD/MM'), trim(to_char(v.valor, 'FM999999990.00')), v_unid, v_motivo),
          updated_at     = now()
         WHERE id = v_rec.id;
        INSERT INTO public.erp_lancamento_log (lancamento_id, user_email, acao, campos_alterados, tabela_origem)
        VALUES (v_rec.id, v_email, 'ESTORNOU_BAIXA_PERMUTA',
          jsonb_build_object('motivo', v_motivo, 'valor_estornado', v.valor, 'vinculo_id', v.id, 'permuta_id', v.permuta_id), 'erp_receber');
      ELSE
        v_tab := CASE WHEN v.titulo_tipo = 'pagar' THEN 'erp_pagar' ELSE 'erp_receber' END;
        IF v_tab = 'erp_pagar' THEN
          SELECT id, status, valor_pago, deleted_at INTO v_rec FROM public.erp_pagar WHERE id = v.titulo_id FOR UPDATE;
        ELSE
          SELECT id, status, valor_pago, deleted_at INTO v_rec FROM public.erp_receber WHERE id = v.titulo_id FOR UPDATE;
        END IF;
        IF v_rec.id IS NOT NULL AND v_rec.deleted_at IS NULL AND v_rec.status::text <> 'cancelado' THEN
          IF COALESCE(v_rec.valor_pago, 0) > 0 OR v_rec.status::text IN ('pago','parcial') THEN
            RETURN public.fn__permuta_erro('titulo_com_baixa', 'O título deste item já tem recebimento/pagamento lançado no financeiro.',
              'Estorne a baixa em ' || CASE WHEN v_tab = 'erp_pagar' THEN 'Despesas a Pagar' ELSE 'Receitas a Receber' END
              || ' e depois clique em "Desfazer" aqui.');
          END IF;
          -- estorno = cancela o título (nunca apaga) e libera a referência para um novo envio
          IF v_tab = 'erp_pagar' THEN
            UPDATE public.erp_pagar SET status = 'cancelado',
              observacoes = COALESCE(observacoes || E'\n', '') || format('Estornado pela Permuta (%s) em %s: %s', v_unid, to_char(current_date,'DD/MM/YYYY'), v_motivo),
              ref_externa_id = CASE WHEN ref_externa_id IS NOT NULL THEN ref_externa_id || ':estornado:' || extract(epoch FROM clock_timestamp())::bigint END,
              updated_at = now()
             WHERE id = v_rec.id;
          ELSE
            UPDATE public.erp_receber SET status = 'cancelado',
              observacoes = COALESCE(observacoes || E'\n', '') || format('Estornado pela Permuta (%s) em %s: %s', v_unid, to_char(current_date,'DD/MM/YYYY'), v_motivo),
              ref_externa_id = CASE WHEN ref_externa_id IS NOT NULL THEN ref_externa_id || ':estornado:' || extract(epoch FROM clock_timestamp())::bigint END,
              updated_at = now()
             WHERE id = v_rec.id;
          END IF;
          INSERT INTO public.erp_lancamento_log (lancamento_id, user_email, acao, campos_alterados, tabela_origem)
          VALUES (v_rec.id, v_email, 'ESTORNOU_TITULO_PERMUTA',
            jsonb_build_object('motivo', v_motivo, 'vinculo_id', v.id, 'permuta_id', v.permuta_id, 'item_tipo', v.item_tipo), v_tab);
        END IF;
      END IF;
    END IF;
    UPDATE public.hub_permuta_vinculo_fin SET decisao = 'pendente', motivo = v_motivo, titulo_tipo = NULL, titulo_id = NULL,
      decidido_por = auth.uid(), decidido_em = now(),
      historico = historico || jsonb_build_array(jsonb_build_object('em', now(), 'por', auth.uid(), 'email', v_email,
        'de', v.decisao, 'para', 'pendente', 'motivo', v_motivo, 'titulo_tipo', v.titulo_tipo, 'titulo_id', v.titulo_id,
        'valor', v.valor))
     WHERE id = v.id;
    RETURN jsonb_build_object('ok', true, 'id', v.id, 'decisao', 'pendente', 'estornado', v.decisao = 'vinculado');
  END IF;

  -- ── VINCULAR ────────────────────────────────────────────────────────────────────────────────────────────────────────
  -- gerar título na GE: mesma regra da GE (plano da Gestão Empresarial ativo)
  IF v.item_tipo <> 'movimento' AND NOT EXISTS (SELECT 1 FROM public.tenant_subscriptions
       WHERE company_id = v.company_id AND plan_id = 'v15_gestao_empresarial_pro' AND status = 'active') THEN
    RETURN public.fn__permuta_erro('sem_plano_ge', 'Esta empresa não tem o plano da Gestão Empresarial ativo, então não há financeiro para receber o título.',
      'Ative o plano da Gestão Empresarial para a empresa ou marque "Não vincular" com o motivo.');
  END IF;
  v_lado := COALESCE(p_titulo_tipo, CASE WHEN h.lado_chaves = 'a_pagar' THEN 'pagar' ELSE 'receber' END);

  IF v.item_tipo = 'movimento' THEN
    SELECT * INTO m FROM public.hub_permuta_movimento WHERE id = v.item_id;
    IF m.id IS NULL OR m.deleted_at IS NOT NULL THEN
      RETURN public.fn__permuta_erro('item_excluido', 'Este lançamento foi excluído da permuta.', 'Nada a enviar: atualize a tela.');
    END IF;
    IF COALESCE(m.valor, 0) <= 0 THEN
      RETURN public.fn__permuta_erro('valor_zerado', 'O lançamento está com valor zero.', 'Corrija o valor na ficha da unidade antes de enviar.');
    END IF;
    -- acha a nota a receber da GE: pela nota escolhida na tela; senão pelo número da nota
    IF m.ref_tipo = 'nfse_emitida' AND m.ref_id IS NOT NULL THEN
      SELECT * INTO v_rec FROM public.erp_receber
       WHERE company_id = v.company_id AND nfse_id = m.ref_id AND deleted_at IS NULL AND status <> 'cancelado'
       ORDER BY created_at LIMIT 1;
    ELSIF m.ref_tipo = 'erp_receber' AND m.ref_id IS NOT NULL THEN
      SELECT * INTO v_rec FROM public.erp_receber
       WHERE company_id = v.company_id AND id = m.ref_id AND deleted_at IS NULL AND status <> 'cancelado';
    ELSIF NULLIF(regexp_replace(COALESCE(m.num_nota,''), '\D', '', 'g'), '') IS NOT NULL THEN
      SELECT count(*) INTO v_n FROM public.erp_receber
       WHERE company_id = v.company_id AND deleted_at IS NULL AND status <> 'cancelado'
         AND regexp_replace(COALESCE(numero_nf, numero_documento, ''), '\D', '', 'g') = regexp_replace(m.num_nota, '\D', '', 'g');
      IF v_n > 1 THEN
        RETURN public.fn__permuta_erro('nota_ambigua', format('Há %s títulos a receber com o número da nota %s.', v_n, m.num_nota),
          'Edite o lançamento na ficha e escolha a nota da GE pela busca ("nota da GE"), para o sistema saber qual baixar.');
      END IF;
      SELECT * INTO v_rec FROM public.erp_receber
       WHERE company_id = v.company_id AND deleted_at IS NULL AND status <> 'cancelado'
         AND regexp_replace(COALESCE(numero_nf, numero_documento, ''), '\D', '', 'g') = regexp_replace(m.num_nota, '\D', '', 'g')
       LIMIT 1;
    END IF;
    IF v_rec.id IS NULL THEN
      RETURN public.fn__permuta_erro('nota_sem_titulo',
        format('A nota %s não tem título a receber no financeiro para ser baixada por permuta.', COALESCE(m.num_nota, '(sem número)')),
        'Lance a nota em Receitas a Receber (ou emita a NFS-e pela GE) e clique de novo; se a nota não passa pelo financeiro, marque "Não vincular" com o motivo.');
    END IF;
    v_valor := round(LEAST(m.valor, GREATEST(v_rec.valor - COALESCE(v_rec.valor_pago, 0), 0)), 2);
    IF v_valor <= 0 THEN
      RETURN public.fn__permuta_erro('titulo_ja_quitado', 'A nota a receber já está quitada no financeiro.',
        'Se ela foi quitada por esta permuta à mão, marque "Não vincular" com o motivo "já baixada no financeiro".');
    END IF;
    UPDATE public.erp_receber SET
      valor_pago      = round(COALESCE(valor_pago, 0) + v_valor, 2),
      status          = CASE WHEN round(COALESCE(valor_pago, 0) + v_valor, 2) >= valor - 0.01 THEN 'pago' ELSE 'parcial' END,
      data_pagamento  = COALESCE(m.data, current_date),
      forma_pagamento = 'Permuta',
      origem_baixa    = COALESCE(origem_baixa, 'permuta'),
      baixado_por     = COALESCE(baixado_por, auth.uid()),
      observacoes     = COALESCE(observacoes, '') || format(' [BAIXA POR PERMUTA %s: R$%s · %s · sem entrada em banco · vínculo %s]',
                          to_char(COALESCE(m.data, current_date), 'DD/MM'), trim(to_char(v_valor, 'FM999999990.00')), v_unid, v.id),
      updated_at      = now()
     WHERE id = v_rec.id;
    INSERT INTO public.erp_lancamento_log (lancamento_id, user_email, acao, campos_alterados, tabela_origem)
    VALUES (v_rec.id, v_email, 'BAIXA_POR_PERMUTA',
      jsonb_build_object('valor', v_valor, 'vinculo_id', v.id, 'permuta_id', v.permuta_id, 'movimento_id', m.id,
                         'conta_bancaria', NULL), 'erp_receber');
    v_titulo := v_rec.id; v_lado := 'baixa_por_permuta';

  ELSIF v.item_tipo = 'chaves' THEN
    IF h.lado_chaves IS NULL AND p_titulo_tipo IS NOT NULL THEN
      UPDATE public.hub_permuta SET lado_chaves = CASE WHEN p_titulo_tipo = 'pagar' THEN 'a_pagar' ELSE 'a_receber' END,
        atualizado_em = now() WHERE id = h.id;
    END IF;
    v_res := public.fn_permuta_chaves_gerar_titulo(h.id);
    IF COALESCE((v_res->>'ok')::boolean, false) THEN
      v_titulo := (v_res->>'titulo_id')::uuid; v_valor := (v_res->>'valor')::numeric;
    ELSIF v_res->>'erro' = 'titulo_ja_gerado' AND v_res->>'titulo_id' IS NOT NULL THEN
      -- título das chaves já gerado pelo botão antigo: adota (nunca duplica)
      v_titulo := (v_res->>'titulo_id')::uuid;
      SELECT valor INTO v_valor FROM public.erp_receber WHERE id = v_titulo;
      IF v_valor IS NULL THEN SELECT valor INTO v_valor FROM public.erp_pagar WHERE id = v_titulo; END IF;
    ELSIF v_res->>'erro' = 'lado_nao_definido' THEN
      RETURN public.fn__permuta_erro('lado_nao_definido', 'O sistema não adivinha se o saldo das chaves é a receber ou a pagar.',
        'Escolha "a receber" ou "a pagar" no botão do item e envie de novo.');
    ELSIF v_res->>'erro' = 'sem_indice_vigente' THEN
      RETURN public.fn__permuta_erro('sem_indice_vigente', 'Não há número-índice vigente para calcular o saldo das chaves.',
        'Lance o índice do mês em "Índices" e envie de novo.');
    ELSIF v_res->>'erro' = 'sem_saldo_chaves' THEN
      RETURN public.fn__permuta_erro('sem_saldo_chaves', 'Não há saldo a liquidar nas chaves desta unidade.',
        'Se a unidade está quitada, marque "Não vincular" com o motivo "quitada".');
    ELSIF v_res->>'erro' = 'sem_vencimento_chaves' THEN
      RETURN public.fn__permuta_erro('sem_vencimento_chaves', 'A data das chaves não foi informada.',
        'Informe a data prevista das chaves na ficha da unidade e envie de novo.');
    ELSE
      RETURN public.fn__permuta_erro(COALESCE(v_res->>'erro', 'falha_chaves'), 'Não foi possível gerar o título das chaves.',
        'Confira os dados das chaves na ficha da unidade e tente de novo.');
    END IF;
    v_lado := CASE WHEN EXISTS (SELECT 1 FROM public.erp_pagar WHERE id = v_titulo) THEN 'pagar' ELSE 'receber' END;

  ELSE
    -- parcela / aditivo / reajuste → um título novo na GE
    IF v.item_tipo = 'parcela' THEN
      SELECT * INTO pc FROM public.hub_permuta_parcela WHERE id = v.item_id;
      IF pc.id IS NULL OR pc.deleted_at IS NOT NULL THEN
        RETURN public.fn__permuta_erro('item_excluido', 'Esta parcela foi excluída da permuta.', 'Nada a enviar: atualize a tela.');
      END IF;
      IF pc.baixada THEN
        RETURN public.fn__permuta_erro('parcela_ja_quitada', 'Esta parcela já está quitada na permuta (pagamento anterior ao vínculo).',
          'Se o recebimento já está no financeiro, marque "Não vincular" com o motivo "já recebida"; senão, desmarque a baixa da parcela na ficha e envie de novo.');
      END IF;
      -- parcela "aguardando data" (sem vencimento) não vira título: nunca cria título sem data (revisão Eng. Chefe 05/12)
      IF pc.vencimento IS NULL THEN
        RETURN public.fn__permuta_erro('parcela_sem_vencimento', 'Esta parcela ainda está aguardando data de vencimento.',
          'Informe o vencimento na ficha (Completar dados faltando) e envie de novo.');
      END IF;
      SELECT * INTO ad FROM public.hub_permuta_aditivo WHERE id = pc.aditivo_id;
      v_valor := round(pc.valor, 2); v_venc := pc.vencimento; v_status := 'aberto';
      v_desc := format('Permuta %s · %s', v_unid, concat_ws(' · ', COALESCE(NULLIF(btrim(pc.descricao),''),
                  'Parcela ' || COALESCE(pc.numero::text, '') || COALESCE('/' || pc.total_parcelas, '')), ad.descricao));
    ELSIF v.item_tipo = 'aditivo' THEN
      SELECT * INTO ad FROM public.hub_permuta_aditivo WHERE id = v.item_id;
      IF ad.id IS NULL OR ad.deleted_at IS NOT NULL THEN
        RETURN public.fn__permuta_erro('item_excluido', 'Este aditivo foi excluído da permuta.', 'Nada a enviar: atualize a tela.');
      END IF;
      IF ad.tipo = 'indexado' THEN
        RETURN public.fn__permuta_erro('aditivo_indexado', 'Aditivo indexado soma no saldo do contrato em índice e vai ao financeiro junto com o saldo das chaves.',
          'Envie o item "Saldo das chaves" desta unidade; para este aditivo, marque "Não vincular" com o motivo "entra pelas chaves".');
      END IF;
      IF EXISTS (SELECT 1 FROM public.hub_permuta_parcela WHERE aditivo_id = ad.id AND deleted_at IS NULL) THEN
        RETURN public.fn__permuta_erro('aditivo_com_parcelas', 'Este aditivo tem parcelas: cada parcela vai ao financeiro com o próprio vencimento.',
          'Envie as parcelas do aditivo uma a uma e marque este item como "Não vincular" com o motivo "vai pelas parcelas".');
      END IF;
      v_valor := round(ad.valor - COALESCE((SELECT sum(mm.valor) FROM public.hub_permuta_movimento mm
                   WHERE mm.aditivo_id = ad.id AND mm.deleted_at IS NULL), 0), 2);
      IF v_valor <= 0 THEN
        RETURN public.fn__permuta_erro('aditivo_quitado', 'Este aditivo já está quitado: não há saldo para lançar.',
          'Marque "Não vincular" com o motivo "aditivo quitado".');
      END IF;
      v_venc := GREATEST(COALESCE(ad.data_base, current_date), current_date); v_status := 'aberto';
      v_desc := format('Permuta %s · %s (saldo)', v_unid, ad.descricao);
    ELSE
      SELECT * INTO rj FROM public.hub_permuta_reajuste WHERE id = v.item_id;
      IF rj.id IS NULL THEN
        RETURN public.fn__permuta_erro('item_excluido', 'Este reajuste foi excluído da permuta.', 'Nada a enviar: atualize a tela.');
      END IF;
      IF COALESCE(rj.valor_reajuste, 0) = 0 THEN
        RETURN public.fn__permuta_erro('nada_a_lancar', 'O reajuste deste mês é zero.', 'Marque "Não vincular" com o motivo "reajuste zero".');
      END IF;
      v_valor := round(abs(rj.valor_reajuste), 2);
      IF rj.valor_reajuste < 0 THEN v_lado := CASE WHEN v_lado = 'pagar' THEN 'receber' ELSE 'pagar' END; END IF;
      v_venc := COALESCE(h.data_prevista_chaves, (date_trunc('month', rj.competencia) + interval '1 month - 1 day')::date);
      v_status := CASE WHEN v_lado = 'receber' THEN 'previsto' ELSE 'aberto' END;
      v_desc := format('Permuta %s · atualização monetária %s %s', v_unid, COALESCE(h.indice_reajuste, ''), to_char(rj.competencia, 'MM/YYYY'));
    END IF;

    v_ref := 'vinculo:' || v.id;
    IF v_lado = 'pagar' THEN
      INSERT INTO public.erp_pagar (company_id, fornecedor_id, fornecedor_nome, descricao, categoria, valor, data_emissao,
        data_vencimento, data_competencia, status, observacoes, ref_externa_id, ref_externa_sistema)
      VALUES (v.company_id, NULL, NULLIF(btrim(h.contratante),''), left(v_desc, 250), 'Permuta', v_valor, current_date,
        v_venc, date_trunc('month', v_venc)::date, v_status,
        format('Lançado pela Permuta (%s) com autorização do financeiro · vínculo %s', v_unid, v.id), v_ref, 'permuta_vinculo')
      RETURNING id INTO v_titulo;
    ELSE
      INSERT INTO public.erp_receber (company_id, cliente_id, cliente_nome, descricao, categoria, valor, data_emissao,
        data_vencimento, data_competencia, status, observacoes, ref_externa_id, ref_externa_sistema)
      VALUES (v.company_id, NULL, NULLIF(btrim(h.contratante),''), left(v_desc, 250), 'Permuta', v_valor, current_date,
        v_venc, date_trunc('month', v_venc)::date, v_status,
        format('Lançado pela Permuta (%s) com autorização do financeiro · vínculo %s', v_unid, v.id), v_ref, 'permuta_vinculo')
      RETURNING id INTO v_titulo;
    END IF;
  END IF;

  UPDATE public.hub_permuta_vinculo_fin SET decisao = 'vinculado', titulo_tipo = v_lado, titulo_id = v_titulo,
    valor = COALESCE(v_valor, valor), motivo = v_motivo, decidido_por = auth.uid(), decidido_em = now(),
    historico = historico || jsonb_build_array(jsonb_build_object('em', now(), 'por', auth.uid(), 'email', v_email,
      'de', v.decisao, 'para', 'vinculado', 'titulo_tipo', v_lado, 'titulo_id', v_titulo, 'valor', v_valor, 'motivo', v_motivo))
   WHERE id = v.id;
  RETURN jsonb_build_object('ok', true, 'id', v.id, 'decisao', 'vinculado', 'titulo_tipo', v_lado, 'titulo_id', v_titulo,
    'valor', v_valor, 'tabela', CASE WHEN v_lado = 'pagar' THEN 'erp_pagar' ELSE 'erp_receber' END);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_permuta_cronograma_listar(p_permuta_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_parcelas jsonb; v_tot numeric; v_baixado numeric; v_atraso_v numeric; v_atraso_n integer;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  IF NOT (public.is_admin() OR v_company IN (SELECT public.get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_empresa'); END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', id, 'tipo', tipo, 'numero', numero, 'descricao', descricao,
           'vencimento', vencimento, 'valor', valor, 'baixada', baixada, 'data_baixa', data_baixa,
           'baixa_obs', baixa_obs,
           'em_atraso', (NOT baixada AND vencimento IS NOT NULL AND vencimento < CURRENT_DATE)
         ) ORDER BY vencimento NULLS LAST, numero NULLS LAST, criado_em), '[]'::jsonb),
         COALESCE(sum(valor),0),
         COALESCE(sum(valor) FILTER (WHERE baixada),0),
         COALESCE(sum(valor) FILTER (WHERE NOT baixada AND vencimento < CURRENT_DATE),0),
         COALESCE(count(*) FILTER (WHERE NOT baixada AND vencimento < CURRENT_DATE),0)
    INTO v_parcelas, v_tot, v_baixado, v_atraso_v, v_atraso_n
  FROM public.hub_permuta_parcela
  WHERE permuta_id = p_permuta_id AND deleted_at IS NULL;

  RETURN jsonb_build_object('ok', true, 'parcelas', v_parcelas,
    'totais', jsonb_build_object('total', v_tot, 'baixado', v_baixado, 'a_vencer', v_tot - v_baixado,
      'em_atraso_valor', v_atraso_v, 'em_atraso_qtd', v_atraso_n));
END $function$;

-- painel: parcela "aguardando data" (vencimento null) não pode gerar chave de ano null no jsonb_object_agg (quebraria
-- o painel inteiro). Entra no bucket "sem_data", igual ao saldo sem data de chaves. Vencidas já ignoram null (filtro).
CREATE OR REPLACE FUNCTION public.fn_permuta_painel(p_company_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_allowed uuid[]; v_out jsonb;
BEGIN
  SELECT array_agg(c) INTO v_allowed FROM unnest(COALESCE(p_company_ids, '{}')) c
   WHERE public.is_admin() OR c IN (SELECT public.get_user_company_ids());
  IF v_allowed IS NULL OR cardinality(v_allowed) = 0 THEN
    RETURN public.fn__permuta_erro('sem_acesso_empresa', 'Você não tem acesso às empresas escolhidas.',
      'Escolha outra empresa no topo da tela ou peça acesso ao responsável.');
  END IF;

  WITH h AS (
    SELECT pm.*, coalesce(ce.nome_fantasia, ce.razao_social) emp_nome,
           public.fn__permuta_unidade_rotulo(pm.id) unidade
      FROM public.hub_permuta pm JOIN public.companies ce ON ce.id = pm.company_id
     WHERE pm.company_id = ANY (v_allowed) AND pm.deleted_at IS NULL
  ), cot AS (   -- cotação de hoje e da data-base do índice do contrato: número, competência e fonte da série
    SELECT h.id, s.numero_indice num_vig, s.competencia comp_vig, s.fonte fonte_vig, b.numero_indice num_base, b.competencia comp_base
      FROM h
      LEFT JOIN LATERAL (SELECT numero_indice, competencia, fonte FROM public.indice_economico_serie
                          WHERE company_id = h.company_id AND upper(btrim(indice)) = upper(btrim(h.indice_reajuste))
                            AND competencia <= date_trunc('month', current_date)::date AND deleted_at IS NULL
                          ORDER BY competencia DESC LIMIT 1) s ON h.indice_reajuste IS NOT NULL
      LEFT JOIN LATERAL (SELECT numero_indice, competencia FROM public.indice_economico_serie
                          WHERE company_id = h.company_id AND upper(btrim(indice)) = upper(btrim(h.indice_reajuste))
                            AND competencia <= date_trunc('month', h.data_base)::date AND deleted_at IS NULL
                          ORDER BY competencia DESC LIMIT 1) b ON h.indice_reajuste IS NOT NULL AND h.data_base IS NOT NULL
  ), adi AS (
    SELECT a.permuta_id,
           sum(CASE WHEN a.tipo = 'indexado' THEN a.valor / NULLIF(public.fn__permuta_indice_num(a.company_id,
                 COALESCE(a.indice, hh.indice_reajuste), a.data_base), 0) END) un_idx,
           sum(CASE WHEN a.tipo = 'indexado' THEN a.valor END) rs_idx,
           sum(CASE WHEN a.tipo = 'fixo' THEN a.valor END) rs_fixo,
           count(*) n
      FROM public.hub_permuta_aditivo a JOIN h hh ON hh.id = a.permuta_id
     WHERE a.deleted_at IS NULL GROUP BY a.permuta_id
  ), mov AS (
    SELECT mv.permuta_id,
           sum(CASE WHEN ad.tipo = 'fixo' THEN NULL ELSE mv.valor END) pago_principal,
           sum(CASE WHEN ad.tipo = 'fixo' THEN mv.valor END) pago_fixo,
           sum(CASE WHEN ad.tipo = 'fixo' OR hh.indice_reajuste IS NULL THEN NULL ELSE
                 mv.valor / NULLIF(public.fn__permuta_indice_num(mv.company_id, hh.indice_reajuste,
                   CASE WHEN hh.regra_cotacao = 'mes_anterior' THEN (date_trunc('month', mv.data) - interval '1 month')::date
                        ELSE mv.data END), 0) END) un_pagas,
           max(mv.data) ultimo_pgto
      FROM public.hub_permuta_movimento mv JOIN h hh ON hh.id = mv.permuta_id
      LEFT JOIN public.hub_permuta_aditivo ad ON ad.id = mv.aditivo_id AND ad.deleted_at IS NULL
     WHERE mv.deleted_at IS NULL GROUP BY mv.permuta_id
  ), par AS (
    SELECT p.permuta_id,
           count(*) FILTER (WHERE NOT p.baixada AND p.vencimento < current_date) n_vencidas,
           sum(p.valor) FILTER (WHERE NOT p.baixada AND p.vencimento < current_date) v_vencidas,
           min(p.vencimento) FILTER (WHERE NOT p.baixada AND p.vencimento < current_date) venc_mais_antiga,
           count(*) FILTER (WHERE p.aditivo_id IS NULL) n_princ,
           COALESCE(sum(p.valor) FILTER (WHERE NOT p.baixada AND p.aditivo_id IS NULL), 0) princ_aberto,
           COALESCE(sum(p.valor) FILTER (WHERE p.baixada AND p.aditivo_id IS NULL), 0) princ_baixado,
           COALESCE(sum(p.valor) FILTER (WHERE NOT p.baixada AND p.aditivo_id IS NOT NULL), 0) adi_aberto
      FROM public.hub_permuta_parcela p JOIN h ON h.id = p.permuta_id
     WHERE p.deleted_at IS NULL GROUP BY p.permuta_id
  ), vin AS (
    SELECT v.permuta_id, count(*) FILTER (WHERE v.decisao = 'pendente') n_pend,
           sum(CASE WHEN v.item_tipo = 'chaves' THEN (SELECT sc.saldo_reais FROM public.fn__permuta_saldo_chaves(v.permuta_id) sc LIMIT 1)
                    ELSE v.valor END) FILTER (WHERE v.decisao = 'pendente') v_pend
      FROM public.hub_permuta_vinculo_fin v JOIN h ON h.id = v.permuta_id GROUP BY v.permuta_id
  ), calc AS (
    SELECT h.*, cot.num_vig, cot.comp_vig, cot.fonte_vig, cot.num_base, cot.comp_base,
           COALESCE(adi.n, 0) n_aditivos,
           CASE WHEN h.indice_reajuste IS NOT NULL AND COALESCE(cot.num_base, 0) > 0
                THEN round(h.valor_permuta / cot.num_base, 6) END un_principal,
           COALESCE(adi.un_idx, 0) un_aditivos, COALESCE(adi.rs_idx, 0) rs_aditivos_idx, COALESCE(adi.rs_fixo, 0) rs_fixo,
           COALESCE(mov.pago_principal, 0) pago_principal, COALESCE(mov.pago_fixo, 0) pago_fixo,
           COALESCE(mov.un_pagas, 0) un_pagas, mov.ultimo_pgto,
           COALESCE(par.n_vencidas, 0) n_vencidas, COALESCE(par.v_vencidas, 0) v_vencidas, par.venc_mais_antiga,
           COALESCE(par.n_princ, 0) n_princ, COALESCE(par.princ_aberto, 0) princ_aberto,
           COALESCE(par.princ_baixado, 0) princ_baixado, COALESCE(par.adi_aberto, 0) adi_aberto,
           COALESCE(h.valor_dinheiro, 0) > 0.005 tem_dinheiro,   -- contrato com parte em dinheiro: parcelas do principal = dinheiro
           COALESCE(vin.n_pend, 0) n_pend, COALESCE(vin.v_pend, 0) v_pend
      FROM h LEFT JOIN cot ON cot.id = h.id LEFT JOIN adi ON adi.permuta_id = h.id LEFT JOIN mov ON mov.permuta_id = h.id
      LEFT JOIN par ON par.permuta_id = h.id LEFT JOIN vin ON vin.permuta_id = h.id
  ), un AS (
    SELECT c.*,
           CASE WHEN c.un_principal IS NOT NULL THEN round(c.un_principal + c.un_aditivos, 6) END un_contrato,
           CASE WHEN c.un_principal IS NOT NULL THEN round(c.un_principal + c.un_aditivos - c.un_pagas, 6) END saldo_un,
           round(c.rs_fixo - c.pago_fixo, 2) saldo_fixo,
           -- dinheiro do principal ainda a receber: o contratado menos o baixado (nunca menos que as parcelas em aberto)
           CASE WHEN c.tem_dinheiro THEN round(GREATEST(c.valor_dinheiro - c.princ_baixado, c.princ_aberto, 0), 2) ELSE 0 END saldo_din_princ,
           c.indice_reajuste IS NOT NULL AND c.data_base IS NOT NULL
             AND (c.comp_base IS NULL OR c.comp_base <> date_trunc('month', c.data_base)::date) base_falta
      FROM calc c
  ), fin AS (
    SELECT u.*,
           CASE WHEN u.saldo_un IS NOT NULL AND COALESCE(u.num_vig, 0) > 0 THEN round(u.saldo_un * u.num_vig, 2)
                WHEN u.indice_reajuste IS NULL THEN round(u.valor_permuta - u.pago_principal, 2) END saldo_rs,
           CASE WHEN u.un_contrato IS NOT NULL AND COALESCE(u.num_vig, 0) > 0 THEN round(u.un_contrato * u.num_vig, 2)
                WHEN u.indice_reajuste IS NULL THEN round(u.valor_permuta, 2) END contrato_hoje_rs,
           round(u.saldo_din_princ + GREATEST(u.saldo_fixo, 0), 2) saldo_dinheiro
      FROM un u
  ), anos AS (   -- a receber por ano, separado em imóvel e dinheiro; a soma dos anos = saldo a receber
    SELECT x.permuta_id, x.ano, round(sum(x.valor) FILTER (WHERE x.forma = 'imovel'), 2) imovel,
           round(sum(x.valor) FILTER (WHERE x.forma = 'dinheiro'), 2) dinheiro, round(sum(x.valor), 2) valor
      FROM (
      -- parcelas do principal em aberto, pelo vencimento: dinheiro (contrato com parte em dinheiro) ou imóvel
      SELECT p.permuta_id, COALESCE(extract(year FROM p.vencimento)::int::text, 'sem_data') ano, p.valor,
             CASE WHEN fin.tem_dinheiro THEN 'dinheiro' ELSE 'imovel' END forma
        FROM public.hub_permuta_parcela p JOIN fin ON fin.id = p.permuta_id
       WHERE p.deleted_at IS NULL AND NOT p.baixada AND p.aditivo_id IS NULL
      UNION ALL   -- parcelas de aditivo em aberto, pelo vencimento: dinheiro
      SELECT p.permuta_id, COALESCE(extract(year FROM p.vencimento)::int::text, 'sem_data'), p.valor, 'dinheiro'
        FROM public.hub_permuta_parcela p JOIN fin ON fin.id = p.permuta_id
       WHERE p.deleted_at IS NULL AND NOT p.baixada AND p.aditivo_id IS NOT NULL
      UNION ALL   -- imóvel: o saldo (ou o que as parcelas não cobrem) entra no ano das chaves
      SELECT fin.id, COALESCE(extract(year FROM fin.data_prevista_chaves)::int::text, 'sem_data'),
             COALESCE(fin.saldo_rs, 0) - CASE WHEN fin.tem_dinheiro THEN 0 ELSE fin.princ_aberto END, 'imovel'
        FROM fin WHERE COALESCE(fin.saldo_rs, 0) - CASE WHEN fin.tem_dinheiro THEN 0 ELSE fin.princ_aberto END > 0.005
      UNION ALL   -- dinheiro do principal sem parcela lançada: entra no ano das chaves
      SELECT fin.id, COALESCE(extract(year FROM fin.data_prevista_chaves)::int::text, 'sem_data'),
             fin.saldo_din_princ - fin.princ_aberto, 'dinheiro'
        FROM fin WHERE fin.tem_dinheiro AND fin.saldo_din_princ - fin.princ_aberto > 0.005
      UNION ALL   -- aditivo fixo em aberto sem parcela lançada: entra no ano das chaves
      SELECT fin.id, COALESCE(extract(year FROM fin.data_prevista_chaves)::int::text, 'sem_data'),
             fin.saldo_fixo - fin.adi_aberto, 'dinheiro'
        FROM fin WHERE fin.saldo_fixo - fin.adi_aberto > 0.005
    ) x GROUP BY x.permuta_id, x.ano
  ), cards AS (
    SELECT f.*, round(COALESCE(f.saldo_rs, 0) + f.saldo_dinheiro, 2) saldo_total,
           (SELECT jsonb_object_agg(a.ano, a.valor ORDER BY a.ano) FROM anos a WHERE a.permuta_id = f.id) por_ano,
           (SELECT jsonb_object_agg(a.ano, jsonb_build_object('imovel', COALESCE(a.imovel, 0), 'dinheiro', COALESCE(a.dinheiro, 0)) ORDER BY a.ano)
              FROM anos a WHERE a.permuta_id = f.id) por_ano_det,
           (SELECT jsonb_agg(jsonb_build_object('papel', pt.papel, 'nome', pt.nome, 'documento', pt.documento, 'contato', pt.contato)
                              ORDER BY pt.criado_em)
              FROM public.hub_permuta_parte pt WHERE pt.permuta_id = f.id AND pt.deleted_at IS NULL) partes
      FROM fin f
  )
  SELECT jsonb_build_object('ok', true, 'hoje', current_date,
    'kpis', jsonb_build_object(
      'contratos_ativos',   count(*) FILTER (WHERE saldo_total > 0.005),
      'contratos',          count(*),
      'valor_contratado_hoje', round(COALESCE(sum(COALESCE(contrato_hoje_rs, 0) + rs_fixo + CASE WHEN tem_dinheiro THEN valor_dinheiro ELSE 0 END), 0), 2),
      'recebido',           round(COALESCE(sum(pago_principal + pago_fixo + CASE WHEN tem_dinheiro THEN princ_baixado ELSE 0 END), 0), 2),
      'saldo_a_receber',    round(COALESCE(sum(saldo_total), 0), 2),
      'saldo_imovel',       round(COALESCE(sum(COALESCE(saldo_rs, 0)), 0), 2),
      'saldo_dinheiro',     round(COALESCE(sum(saldo_dinheiro), 0), 2),
      'aguardando_financeiro', COALESCE(sum(n_pend), 0),
      'aguardando_financeiro_valor', round(COALESCE(sum(v_pend), 0), 2),
      'parcelas_vencidas',  COALESCE(sum(n_vencidas), 0),
      'parcelas_vencidas_valor', round(COALESCE(sum(v_vencidas), 0), 2),
      'a_receber_por_ano',  COALESCE((SELECT jsonb_object_agg(z.ano, z.valor ORDER BY z.ano) FROM
                              (SELECT a.ano, round(sum(a.valor), 2) valor FROM anos a GROUP BY a.ano) z), '{}'::jsonb),
      'a_receber_por_ano_detalhe', COALESCE((SELECT jsonb_object_agg(z.ano, jsonb_build_object('imovel', z.imovel, 'dinheiro', z.dinheiro) ORDER BY z.ano) FROM
                              (SELECT a.ano, round(COALESCE(sum(a.imovel), 0), 2) imovel, round(COALESCE(sum(a.dinheiro), 0), 2) dinheiro
                                 FROM anos a GROUP BY a.ano) z), '{}'::jsonb),
      'indices_faltando',   COALESCE((SELECT jsonb_agg(jsonb_build_object('indice', z.indice, 'competencia', z.comp, 'unidades', z.n) ORDER BY z.indice, z.comp)
                              FROM (SELECT c2.indice_reajuste indice, date_trunc('month', c2.data_base)::date comp, count(*) n
                                      FROM cards c2 WHERE c2.base_falta GROUP BY 1, 2) z), '[]'::jsonb)),
    'unidades', COALESCE(jsonb_agg(jsonb_build_object(
      'id', id, 'company_id', company_id, 'empresa', emp_nome, 'unidade', unidade, 'ativo_descr', ativo_descr,
      'edificio', unidade_edificio, 'tipo', unidade_tipo, 'numero', unidade_numero, 'box', unidade_box,
      'contratante', contratante, 'partes', COALESCE(partes, '[]'::jsonb), 'tipo_contrato', tipo_contrato,
      'indice', indice_reajuste, 'data_base', data_base, 'regra_cotacao', regra_cotacao,
      'cotacao_base', num_base, 'cotacao_hoje', num_vig, 'cotacao_competencia', comp_vig, 'cotacao_fonte', fonte_vig,
      'indice_base_competencia', comp_base, 'indice_base_falta', base_falta,
      'contrato_unidades', un_contrato, 'contrato_principal_unidades', un_principal,
      'contrato_base_rs', round(valor_permuta + rs_aditivos_idx, 2), 'contrato_hoje_rs', contrato_hoje_rs,
      'valor_imovel', round(valor_permuta + rs_aditivos_idx, 2),
      'valor_dinheiro', CASE WHEN tem_dinheiro THEN round(valor_dinheiro, 2) ELSE 0 END,
      'valor_contrato_total', round(valor_permuta + rs_aditivos_idx + CASE WHEN tem_dinheiro THEN valor_dinheiro ELSE 0 END, 2),
      'parcelas_dinheiro', CASE WHEN tem_dinheiro THEN n_princ ELSE 0 END,
      'dinheiro_recebido', CASE WHEN tem_dinheiro THEN round(princ_baixado, 2) ELSE 0 END,
      'pago_rs', round(pago_principal, 2), 'pago_unidades', round(un_pagas, 6), 'ultimo_pagamento', ultimo_pgto,
      'saldo_unidades', saldo_un, 'saldo_rs', saldo_rs,
      'saldo_imovel', COALESCE(saldo_rs, 0), 'saldo_dinheiro', saldo_dinheiro, 'saldo_total', saldo_total
      ) || jsonb_build_object(
      'aditivos', n_aditivos, 'aditivos_fixos_rs', round(rs_fixo, 2), 'aditivos_fixos_pagos', round(pago_fixo, 2),
      'aditivos_fixos_saldo', saldo_fixo,
      'pct_pago', CASE WHEN COALESCE(un_contrato, 0) > 0 THEN least(100, round(100 * un_pagas / un_contrato, 1))
                       WHEN indice_reajuste IS NULL AND valor_permuta > 0 THEN least(100, round(100 * pago_principal / valor_permuta, 1))
                       ELSE 0 END,
      'a_receber_por_ano', COALESCE(por_ano, '{}'::jsonb),
      'a_receber_por_ano_detalhe', COALESCE(por_ano_det, '{}'::jsonb),
      'parcelas_vencidas', n_vencidas, 'parcelas_vencidas_valor', round(v_vencidas, 2), 'vencida_desde', venc_mais_antiga,
      'aguardando_financeiro', n_pend, 'aguardando_financeiro_valor', round(v_pend, 2),
      'data_prevista_chaves', data_prevista_chaves,
      'dias_para_chaves', CASE WHEN data_prevista_chaves IS NOT NULL THEN data_prevista_chaves - current_date END,
      'lado_chaves', lado_chaves,
      'quitado', saldo_total <= 0.005)
      ORDER BY emp_nome, unidade_edificio NULLS LAST, unidade_numero NULLS LAST, ativo_descr), '[]'::jsonb))
    INTO v_out
  FROM cards;
  RETURN v_out;
END $function$;

-- grants idênticos aos de produção (authenticated executa; anon/PUBLIC revogados — RD-52/Supabase)
revoke all on function public.fn_permuta_painel(uuid[]) from public, anon;
grant execute on function public.fn_permuta_painel(uuid[]) to authenticated;
revoke all on function public.fn_permuta_vinculo_sincronizar(uuid) from public, anon;
grant execute on function public.fn_permuta_vinculo_sincronizar(uuid) to authenticated;
revoke all on function public.fn_permuta_vinculo_decidir(uuid, text, text, text) from public, anon;
grant execute on function public.fn_permuta_vinculo_decidir(uuid, text, text, text) to authenticated;
revoke all on function public.fn_permuta_cronograma_listar(uuid) from public, anon;
grant execute on function public.fn_permuta_cronograma_listar(uuid) to authenticated;

commit;
