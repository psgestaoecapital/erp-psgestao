-- Segregação de função (CEO 30/11): Editar NUNCA ativa um contrato.
-- Ativar é ação própria — fn_contrato_mudar_status — que gera as contas a receber, checa o anexo
-- (quando exigido) e respeita a segregação (solicitante não ativa o próprio pedido; CEO 27/11).
-- Antes, fn_contrato_editar aceitava status='ativo' no patch, abrindo um caminho de ativação que
-- pulava toda essa guarda. Aqui recusamos a MUDANÇA para 'ativo'; manter 'ativo' quem já está ativo
-- segue permitido (não é mudança). Nenhuma linha de dado é alterada — só a definição da função.
-- Idempotente: CREATE OR REPLACE com o corpo VIVO + a nova guarda.

CREATE OR REPLACE FUNCTION public.fn_contrato_editar(p_id uuid, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_old   record;
  v_de    jsonb := '{}'::jsonb;
  v_para  jsonb := '{}'::jsonb;
  v_key   text;
  v_allow text[] := ARRAY['nome','descricao','escopo','valor_mensal','valor_atual',
    'dia_vencimento','cliente_id','cliente_nome','cliente_cnpj','cliente_email','tipo',
    'periodicidade','forma_pagamento','tipo_reajuste','reajuste_percentual','mes_reajuste',
    'data_fim','responsavel','observacoes','status'];
BEGIN
  SELECT * INTO v_old FROM erp_contratos WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'contrato não encontrado');
  END IF;

  IF p_patch ? 'status' AND (p_patch->>'status') NOT IN ('ativo','suspenso') THEN
    RETURN jsonb_build_object('ok', false,
      'erro', 'Para excluir/encerrar use a ação própria (com guarda fiscal).');
  END IF;

  -- SEGREGAÇÃO (CEO 30/11): Editar não ativa. Só recusa a MUDANÇA para 'ativo'; quem já está ativo pode
  -- permanecer ativo (editar nome/valor sem reativar). Ativação só por fn_contrato_mudar_status.
  IF p_patch ? 'status' AND (p_patch->>'status') = 'ativo' AND v_old.status IS DISTINCT FROM 'ativo' THEN
    RETURN jsonb_build_object('ok', false,
      'erro', 'Para ativar o contrato use a ação de ativação (gera as contas a receber).');
  END IF;

  FOREACH v_key IN ARRAY v_allow LOOP
    IF p_patch ? v_key AND (p_patch->>v_key) IS DISTINCT FROM (to_jsonb(v_old)->>v_key) THEN
      v_de   := v_de   || jsonb_build_object(v_key, to_jsonb(v_old)->v_key);
      v_para := v_para || jsonb_build_object(v_key, p_patch->v_key);
    END IF;
  END LOOP;

  IF v_para = '{}'::jsonb THEN
    RETURN jsonb_build_object('ok', true, 'mensagem', 'Nada a alterar.');
  END IF;

  UPDATE erp_contratos SET
    nome                = COALESCE(p_patch->>'nome', nome),
    descricao           = COALESCE(p_patch->>'descricao', descricao),
    escopo              = COALESCE(p_patch->>'escopo', escopo),
    valor_mensal        = COALESCE((p_patch->>'valor_mensal')::numeric, valor_mensal),
    valor_atual         = COALESCE((p_patch->>'valor_atual')::numeric, valor_atual),
    dia_vencimento      = COALESCE((p_patch->>'dia_vencimento')::int, dia_vencimento),
    cliente_id          = COALESCE((p_patch->>'cliente_id')::uuid, cliente_id),
    cliente_nome        = COALESCE(p_patch->>'cliente_nome', cliente_nome),
    cliente_cnpj        = COALESCE(p_patch->>'cliente_cnpj', cliente_cnpj),
    cliente_email       = COALESCE(p_patch->>'cliente_email', cliente_email),
    tipo                = COALESCE(p_patch->>'tipo', tipo),
    periodicidade       = COALESCE(p_patch->>'periodicidade', periodicidade),
    forma_pagamento     = COALESCE(p_patch->>'forma_pagamento', forma_pagamento),
    tipo_reajuste       = COALESCE(p_patch->>'tipo_reajuste', tipo_reajuste),
    reajuste_percentual = COALESCE((p_patch->>'reajuste_percentual')::numeric, reajuste_percentual),
    mes_reajuste        = COALESCE((p_patch->>'mes_reajuste')::int, mes_reajuste),
    data_fim            = COALESCE((p_patch->>'data_fim')::date, data_fim),
    responsavel         = COALESCE(p_patch->>'responsavel', responsavel),
    observacoes         = COALESCE(p_patch->>'observacoes', observacoes),
    status              = COALESCE(p_patch->>'status', status),
    updated_at          = now()
  WHERE id = p_id;

  INSERT INTO erp_contratos_eventos (contrato_id, company_id, evento, detalhe, metadata, usuario_id, created_at)
  VALUES (p_id, v_old.company_id, 'alterado', 'Campos alterados: ' || (SELECT string_agg(k, ', ') FROM jsonb_object_keys(v_para) k),
          jsonb_build_object('de', v_de, 'para', v_para), auth.uid(), now());

  RETURN jsonb_build_object('ok', true, 'mensagem', 'Contrato ALTERADO.', 'campos', v_para);
END $function$;
