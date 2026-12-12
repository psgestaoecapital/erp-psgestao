-- Revenda · RD-107 · Res. CONTRAN 1.026/2026 — RENAVE: bloqueia a VENDA sem a ENTRADA registrada.
--
-- A Resolução torna o RENAVE o único meio eletrônico para escriturar a ENTRADA (própria ou
-- consignada) e a SAÍDA de veículo usado na revenda. As fatias anteriores já cobriram: registro de
-- entrada e saída por veículo (fn_veic_renave_salvar/_listar, #7967) e o bloqueio da ENTREGA sem a
-- SAÍDA RENAVE registrada (#8001/#8031). Falta a trava legal da ENTRADA: nenhuma venda pode ser
-- registrada enquanto a entrada RENAVE do veículo não estiver registrada.
--
-- Esta migration só ACRESCENTA a trava na função de registro de venda (chokepoint único de criação
-- de venda — negociação fechada e qualquer outra via passam por aqui). É aditiva no comportamento:
-- não altera nenhuma venda já gravada, não faz UPDATE/DELETE/backfill e vale só para a venda NOVA
-- criada depois do merge (a trava roda na criação do registro). Veículo sem entrada RENAVE já em
-- processo de venda continua com a venda que já existe; o bloqueio incide apenas em nova tentativa.
--
-- SECURITY DEFINER com guarda de empresa mantida; sem alteração de RLS/grants/assinatura.

CREATE OR REPLACE FUNCTION public.fn_veic_venda_registrar(p_company_id uuid, p_veiculo_id uuid, p_venda jsonb, p_recebimentos jsonb, p_troca jsonb, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_comp uuid; v_sit text; v_modelo text; v_venda uuid; v_prop uuid := NULLIF(p_venda->>'proposta_id','')::uuid;
  v_troca_veic uuid; v_desc numeric := 0; v_troca_val numeric; v_aval numeric; v_troca_chassi text;
  v_rec jsonb; v_rec_id uuid; v_receber uuid; n_titulos int := 0; v_cli_nome text := NULLIF(btrim(p_venda->>'cliente_nome'),''); v_valor_venda numeric;
  v_autor uuid := auth.uid();
BEGIN
  SELECT company_id, situacao, modelo INTO v_comp, v_sit, v_modelo FROM veic_veiculo WHERE id = p_veiculo_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'veiculo_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) OR v_comp <> p_company_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_sit IN ('vendido','entregue','devolvido') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'veiculo_indisponivel', 'situacao', v_sit); END IF;

  -- RD-107 (Res. CONTRAN 1.026/2026) · trava legal da ENTRADA RENAVE: a venda só pode ser registrada
  -- com a entrada RENAVE do veículo (própria ou consignada) já REGISTRADA. É o meio eletrônico
  -- obrigatório de escrituração da entrada; sem ele a loja não pode movimentar o veículo na venda.
  IF NOT EXISTS (
    SELECT 1 FROM veic_renave_evento e
     WHERE e.veiculo_id = p_veiculo_id AND e.direcao = 'entrada' AND e.situacao = 'registrado'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'renave_entrada_obrigatoria',
      'mensagem', 'A venda exige a entrada RENAVE do veículo registrada (Res. CONTRAN 1.026/2026). Abra a ficha do veículo e registre a entrada no RENAVE (própria ou consignada) antes de fechar a venda.'); END IF;

  IF v_cli_nome IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'cliente_obrigatorio', 'campo', 'cliente_nome'); END IF;
  BEGIN v_valor_venda := NULLIF(btrim(p_venda->>'valor_venda'),'')::numeric; EXCEPTION WHEN others THEN v_valor_venda := NULL; END;
  IF v_valor_venda IS NULL OR v_valor_venda <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'valor_venda_invalido', 'campo', 'valor_venda'); END IF;

  IF p_troca IS NOT NULL AND jsonb_typeof(p_troca) = 'object' AND p_troca <> '{}'::jsonb THEN
    -- parse seguro dos valores da troca (não-numérico não estoura o cast)
    BEGIN v_troca_val := NULLIF(btrim(p_troca->>'valor_troca'),'')::numeric; EXCEPTION WHEN others THEN v_troca_val := NULL; END;
    BEGIN v_aval := NULLIF(btrim(p_troca->>'valor_avaliacao'),'')::numeric; EXCEPTION WHEN others THEN v_aval := NULL; END;
    -- sobrepreco so existe com os DOIS valores; sem avaliacao e desconhecido (NULL), nao zero
    IF v_troca_val IS NOT NULL AND v_aval IS NOT NULL THEN
      v_desc := v_troca_val - v_aval;
    ELSE
      v_desc := NULL;
    END IF;
    v_troca_chassi := NULLIF(btrim(p_troca->>'chassi'),'');
  END IF;

  -- o usado da troca entra em veic_veiculo (chassi UNIQUE por empresa). Se já existe no pátio,
  -- avisa ANTES de inserir a venda — senão a venda gravava e a troca estourava 23505 cru.
  IF v_troca_chassi IS NOT NULL AND EXISTS (
      SELECT 1 FROM veic_veiculo WHERE company_id = p_company_id AND chassi = v_troca_chassi AND deleted_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'troca_chassi_ja_cadastrado', 'campo', 'troca_chassi'); END IF;

  INSERT INTO veic_venda (company_id, veiculo_id, proposta_id, cliente_id, cliente_nome, cliente_doc,
      data_venda, valor_venda, desconto_embutido_troca, valor_entrada, valor_financiado, banco_nome,
      retorno_banco, vendedor_nome, observacao, situacao, created_by)
  VALUES (p_company_id, p_veiculo_id, v_prop, NULLIF(p_venda->>'cliente_id','')::uuid, v_cli_nome,
      p_venda->>'cliente_doc', COALESCE((p_venda->>'data_venda')::date, CURRENT_DATE),
      v_valor_venda, NULLIF(v_desc,0), (p_venda->>'valor_entrada')::numeric,
      (p_venda->>'valor_financiado')::numeric, p_venda->>'banco_nome', (p_venda->>'retorno_banco')::numeric,
      p_venda->>'vendedor_nome', p_venda->>'observacao', 'aberta', v_autor)
  RETURNING id INTO v_venda;

  IF p_recebimentos IS NOT NULL AND jsonb_typeof(p_recebimentos) = 'array' THEN
    FOR v_rec IN SELECT * FROM jsonb_array_elements(p_recebimentos) LOOP
      INSERT INTO veic_venda_recebimento (company_id, venda_id, tipo, devedor, valor, data_prevista,
          forma_pagamento, conta_bancaria_id)
      VALUES (p_company_id, v_venda, COALESCE(v_rec->>'tipo','parcela'), COALESCE(v_rec->>'devedor','cliente'),
          (v_rec->>'valor')::numeric, NULLIF(v_rec->>'data_prevista','')::date, v_rec->>'forma_pagamento',
          NULLIF(v_rec->>'conta_bancaria_id','')::uuid)
      RETURNING id INTO v_rec_id;
      v_receber := fn_veic__receber(p_company_id, v_rec_id,
        CASE WHEN COALESCE(v_rec->>'devedor','cliente') = 'banco'
             THEN 'Repasse banco — ' || COALESCE(p_venda->>'banco_nome','') || ' — ' || COALESCE(v_modelo,'')
             ELSE (COALESCE(v_rec->>'tipo','parcela') || ' — ' || COALESCE(v_modelo,'') || ' — ' || COALESCE(v_cli_nome,'')) END,
        (v_rec->>'valor')::numeric, NULLIF(v_rec->>'data_prevista','')::date,
        CASE WHEN COALESCE(v_rec->>'devedor','cliente') = 'banco' THEN NULL ELSE NULLIF(p_venda->>'cliente_id','')::uuid END,
        CASE WHEN COALESCE(v_rec->>'devedor','cliente') = 'banco' THEN p_venda->>'banco_nome' ELSE v_cli_nome END,
        v_rec->>'forma_pagamento', NULLIF(v_rec->>'conta_bancaria_id','')::uuid);
      UPDATE veic_venda_recebimento SET receber_id = v_receber WHERE id = v_rec_id;
      n_titulos := n_titulos + 1;
    END LOOP;
  END IF;

  IF v_troca_chassi IS NOT NULL THEN
    INSERT INTO veic_veiculo (company_id, chassi, placa, marca, modelo, ano_fabricacao, ano_modelo,
        km_entrada, km_atual, origem, valor_aquisicao, created_by, updated_by)
    VALUES (p_company_id, v_troca_chassi, NULLIF(p_troca->>'placa',''), p_troca->>'marca', p_troca->>'modelo',
        (p_troca->>'ano_fabricacao')::int, (p_troca->>'ano_modelo')::int, (p_troca->>'km')::numeric,
        (p_troca->>'km')::numeric, 'troca', v_aval, v_autor, v_autor)
    RETURNING id INTO v_troca_veic;
    INSERT INTO veic_veiculo_evento (company_id, veiculo_id, tipo, descricao, usuario_id, payload)
    VALUES (p_company_id, v_troca_veic, 'entrada',
        'Recebido em troca (venda) — avaliado em R$ ' || COALESCE(v_aval,0)::text, v_autor,
        jsonb_build_object('origem','troca','valor_troca',v_troca_val,'valor_avaliacao',v_aval,'venda_id',v_venda));
    IF v_prop IS NOT NULL THEN
      UPDATE veic_proposta_troca SET veiculo_id = v_troca_veic WHERE proposta_id = v_prop AND veiculo_id IS NULL;
    END IF;
  END IF;

  PERFORM fn_veic_mudar_situacao(p_veiculo_id, 'vendido', v_autor, 'Venda registrada');
  IF v_prop IS NOT NULL THEN UPDATE veic_proposta SET situacao = 'aceita' WHERE id = v_prop AND situacao NOT IN ('cancelada','recusada'); END IF;
  UPDATE veic_reserva SET situacao = 'convertida' WHERE veiculo_id = p_veiculo_id AND situacao = 'ativa' AND deleted_at IS NULL;

  RETURN jsonb_build_object('ok', true, 'id', v_venda, 'desconto_embutido_troca', NULLIF(v_desc,0),
      'troca_veiculo_id', v_troca_veic, 'n_titulos', n_titulos);
END $function$;

REVOKE ALL ON FUNCTION public.fn_veic_venda_registrar(uuid, uuid, jsonb, jsonb, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_veic_venda_registrar(uuid, uuid, jsonb, jsonb, jsonb, uuid) TO authenticated, service_role;
