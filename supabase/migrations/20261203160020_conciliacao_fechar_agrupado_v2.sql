-- Conciliação em grupo: desconto E acréscimo em CADA título vinculado (fechar a diferença por linha) — pedido Jordana.
-- Função NOVA e aditiva; a fn_conciliacao_fechar_agrupado antiga permanece IGUAL (não apagar, não alterar).
-- Reusa fn_conciliacao_ajustar_valores por título (mesma regra única da função atual) e as syncs de conciliação.
-- Vale p/ contas a receber E a pagar. Aditiva/idempotente, faixa 20, REVOKE anon.

CREATE OR REPLACE FUNCTION public.fn_conciliacao_fechar_agrupado_v2(
  p_movimento_id uuid, p_operador_id uuid DEFAULT NULL::uuid, p_tolerancia numeric DEFAULT 0.05,
  p_ajustes jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_mov record; v_soma numeric; v_vin record; v_qtd int := 0;
  v_conta uuid; v_conta_nome text;
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
  v_aj jsonb; v_tab text; v_lid uuid; v_desc numeric; v_acr numeric; v_obs text; v_vv numeric;
  v_sum_desc numeric := 0; v_sum_acr numeric := 0; v_efetivo numeric;
  v_j_antes numeric; v_d_antes numeric; v_p_antes numeric;
  v_receber uuid[] := '{}'; v_pagar uuid[] := '{}'; v_ajustados jsonb := '[]'::jsonb;
begin
  select * into v_mov from conciliacao_movimento where id = p_movimento_id;
  if not found then return jsonb_build_object('ok', false, 'erro', 'movimento nao encontrado'); end if;
  -- guarda de empresa (mesma política da função atual: interno/service, ou empresa do usuário, ou admin)
  if not (v_interno or auth.role()='service_role' or v_mov.company_id in (select get_user_company_ids()) or is_admin()) then
    raise exception 'Sem acesso a esta empresa' using errcode='42501';
  end if;
  if v_mov.status = 'conciliado' then
    return jsonb_build_object('ok', true, 'conciliado', true, 'ja', true, 'valor', v_mov.valor);
  end if;
  select conta_bancaria_id into v_conta from conciliacao_lote where id = v_mov.lote_id;
  select nome into v_conta_nome from erp_banco_contas where id = v_conta;
  select coalesce(sum(valor_vinculado),0) into v_soma from conciliacao_vinculo where movimento_id = p_movimento_id;
  if v_soma = 0 then return jsonb_build_object('ok', false, 'erro', 'nenhuma conta vinculada'); end if;

  -- estado ANTES da conciliação de CADA título (o desfazer restaura linha por linha a partir daqui)
  update conciliacao_vinculo cv set
    antes_valor_pago = case when cv.lancamento_tabela='erp_pagar'
        then (select coalesce(valor_pago,0) from erp_pagar   where id=cv.lancamento_id)
        else (select coalesce(valor_pago,0) from erp_receber where id=cv.lancamento_id) end,
    antes_juros = case when cv.lancamento_tabela='erp_pagar'
        then (select coalesce(juros,0) from erp_pagar   where id=cv.lancamento_id)
        else (select coalesce(juros,0) from erp_receber where id=cv.lancamento_id) end,
    antes_desconto = case when cv.lancamento_tabela='erp_pagar'
        then (select coalesce(desconto,0) from erp_pagar   where id=cv.lancamento_id)
        else (select coalesce(desconto,0) from erp_receber where id=cv.lancamento_id) end,
    antes_status = case when cv.lancamento_tabela='erp_pagar'
        then (select status from erp_pagar   where id=cv.lancamento_id)
        else (select status from erp_receber where id=cv.lancamento_id) end
  where cv.movimento_id = p_movimento_id;

  -- validação dos ajustes por título (não-negativos; título vinculado; desconto <= valor vinculado)
  for v_aj in select * from jsonb_array_elements(coalesce(p_ajustes,'[]'::jsonb)) loop
    v_tab := coalesce(v_aj->>'lancamento_tabela','');
    v_lid := nullif(v_aj->>'lancamento_id','')::uuid;
    v_desc := round(coalesce((v_aj->>'desconto')::numeric,0), 2);
    v_acr  := round(coalesce((v_aj->>'acrescimo')::numeric,0), 2);
    if v_tab not in ('erp_receber','erp_pagar') or v_lid is null then
      return jsonb_build_object('ok', false, 'erro', 'ajuste_invalido'); end if;
    if v_desc < 0 or v_acr < 0 then
      return jsonb_build_object('ok', false, 'erro', 'ajuste_negativo', 'msg', 'Desconto e acréscimo não podem ser negativos.'); end if;
    select valor_vinculado into v_vv from conciliacao_vinculo
      where movimento_id=p_movimento_id and lancamento_tabela=v_tab and lancamento_id=v_lid;
    if v_vv is null then
      return jsonb_build_object('ok', false, 'erro', 'titulo_nao_vinculado', 'lancamento_id', v_lid,
        'msg', 'Há um ajuste para um título que não está vinculado a esta conciliação.'); end if;
    if v_desc > v_vv + 0.0001 then
      return jsonb_build_object('ok', false, 'erro', 'desconto_maior_que_titulo', 'lancamento_id', v_lid,
        'valor_vinculado', v_vv, 'desconto', v_desc,
        'msg', 'O desconto não pode ser maior que o valor do título.'); end if;
    v_sum_desc := round(v_sum_desc + v_desc, 2); v_sum_acr := round(v_sum_acr + v_acr, 2);
  end loop;

  -- fecha só se |movimento| = Σ(valor vinculado + acréscimo − desconto), dentro da tolerância
  v_efetivo := round(v_soma + v_sum_acr - v_sum_desc, 2);
  if abs(abs(v_mov.valor) - v_efetivo) > p_tolerancia then
    return jsonb_build_object('ok', false, 'erro', 'soma nao fecha com a fatura',
      'valor_movimento', v_mov.valor, 'soma_vinculada', v_soma, 'acrescimo', v_sum_acr, 'desconto', v_sum_desc,
      'saldo', round(abs(v_mov.valor) - v_efetivo, 2)); end if;

  -- aplica o ajuste em CADA título (regra única), guarda o estado anterior e soma ao valor vinculado do vínculo
  for v_aj in select * from jsonb_array_elements(coalesce(p_ajustes,'[]'::jsonb)) loop
    v_tab := v_aj->>'lancamento_tabela'; v_lid := (v_aj->>'lancamento_id')::uuid;
    v_desc := round(coalesce((v_aj->>'desconto')::numeric,0), 2);
    v_acr  := round(coalesce((v_aj->>'acrescimo')::numeric,0), 2);
    v_obs  := nullif(btrim(coalesce(v_aj->>'observacao','')),'');
    if v_acr = 0 and v_desc = 0 then continue; end if;
    if v_tab = 'erp_pagar' then
      select coalesce(juros,0), coalesce(desconto,0), coalesce(valor_pago,0) into v_j_antes, v_d_antes, v_p_antes from erp_pagar where id = v_lid;
    else
      select coalesce(juros,0), coalesce(desconto,0), coalesce(valor_pago,0) into v_j_antes, v_d_antes, v_p_antes from erp_receber where id = v_lid;
    end if;
    -- acréscimo entra como juros (a regra única lê a multa do título); p_movimento_id=null: NÃO cria vínculo novo
    perform fn_conciliacao_ajustar_valores(
      v_lid, case when v_tab='erp_pagar' then 'pagar' else 'receber' end,
      v_acr, v_desc, coalesce(v_obs, 'conciliação: diferença banco × título'), null, null);
    update conciliacao_vinculo set valor_vinculado = round(valor_vinculado + v_acr - v_desc, 2),
      ajuste_juros_antes = v_j_antes, ajuste_desconto_antes = v_d_antes, ajuste_valor_pago_antes = v_p_antes
     where movimento_id = p_movimento_id and lancamento_tabela = v_tab and lancamento_id = v_lid;
    v_ajustados := v_ajustados || jsonb_build_object('lancamento_tabela', v_tab, 'lancamento_id', v_lid, 'desconto', v_desc, 'acrescimo', v_acr);
  end loop;

  -- marca conciliado (igual à função atual)
  for v_vin in select * from conciliacao_vinculo where movimento_id = p_movimento_id loop
    if v_vin.lancamento_tabela = 'erp_pagar' then
      update erp_pagar set conciliado = true, movimento_banco_id = p_movimento_id,
             conta_bancaria = coalesce(nullif(btrim(conta_bancaria),''), v_conta_nome),
             forma_pagamento = coalesce(nullif(forma_pagamento,''), 'cartao_credito'), updated_at = now()
        where id = v_vin.lancamento_id;
      v_pagar := array_append(v_pagar, v_vin.lancamento_id);
    else
      update erp_receber set conciliado = true, movimento_banco_id = p_movimento_id,
             conta_bancaria_id = coalesce(conta_bancaria_id, v_conta), updated_at = now()
        where id = v_vin.lancamento_id;
      v_receber := array_append(v_receber, v_vin.lancamento_id);
    end if;
    v_qtd := v_qtd + 1;
  end loop;

  update conciliacao_movimento set status='conciliado', match_origem='agrupado',
    match_aplicado_em=now(), match_aplicado_por=COALESCE(auth.uid(), p_operador_id) where id = p_movimento_id;

  perform public.fn_receber_conciliacao_sync(x) from unnest(v_receber) x;
  perform public.fn_pagar_conciliacao_sync(x) from unnest(v_pagar) x;

  -- re-etiqueta a baixa de CADA título ajustado (trigger_guarda → conciliacao), p/ o desfazer estornar certo
  for v_aj in select * from jsonb_array_elements(v_ajustados) loop
    v_tab := v_aj->>'lancamento_tabela'; v_lid := (v_aj->>'lancamento_id')::uuid;
    if v_tab = 'erp_pagar' then
      update erp_pagar_baixa set origem = 'conciliacao'
       where pagar_id = v_lid and movimento_banco_id = p_movimento_id and origem = 'trigger_guarda' and deleted_at is null;
    else
      update erp_receber_baixa set origem = 'conciliacao'
       where receber_id = v_lid and movimento_banco_id = p_movimento_id and origem = 'trigger_guarda' and deleted_at is null;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'conciliado', true, 'qtd_baixados', v_qtd,
    'valor', v_mov.valor, 'descontos', v_sum_desc, 'acrescimos', v_sum_acr, 'ajustados', v_ajustados);
end;
$function$;
REVOKE ALL ON FUNCTION public.fn_conciliacao_fechar_agrupado_v2(uuid, uuid, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_fechar_agrupado_v2(uuid, uuid, numeric, jsonb) TO authenticated, service_role;

-- ╔═══ AJUDA "?" RD-95 (campos por linha + resumo) ═══╗
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Conciliação · ajuste por título', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/financeiro/conciliacao/inbox', 'financeiro', 'publicado'
FROM (VALUES
 ('financeiro.conciliacao.linha_desconto','Desconto (R$)',
  'O desconto concedido NESTE título.', 'Fecha a diferença entre o banco e a fatura, título por título.',
  'R$ 30,00 neste, R$ 70,00 no outro.', 'Lançar o desconto todo num título só.', 20),
 ('financeiro.conciliacao.linha_acrescimo','Acréscimo (R$)',
  'Juros/multa recebidos ou pagos NESTE título.', 'Soma ao valor recebido/pago deste título para fechar a conta.',
  'R$ 5,00 de juros neste título.', 'Confundir acréscimo com desconto.', 21),
 ('financeiro.conciliacao.linha_aplicar_diferenca','Aplicar a diferença como desconto neste título',
  'Atalho: joga o que falta fechar como desconto deste título.', 'Fecha a conciliação com um clique.',
  'Faltam R$ 30,00 → vira desconto neste título.', 'Usar em dois títulos ao mesmo tempo (fecha só uma vez).', 22),
 ('financeiro.conciliacao.linha_observacao','Observação do ajuste',
  'Uma nota do porquê do desconto/acréscimo (opcional).', 'Fica no histórico daquele título.',
  'Desconto combinado no fechamento.', 'Escrever dado de outro título aqui.', 23),
 ('financeiro.conciliacao.resumo_ajustes','Descontos e acréscimos',
  'Soma dos descontos e dos acréscimos de todos os títulos.', 'Confere, de relance, o total que fecha a diferença.',
  'Descontos R$ 100,00 · Acréscimos R$ 0,00.', 'Esperar que feche sem bater com a diferença do banco.', 24)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
