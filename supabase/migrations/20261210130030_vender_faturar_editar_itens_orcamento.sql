-- ============================================================
-- SPEC (CEO/Eng. Chefe) — Edição no "Vender e Faturar": itens do pedido + orçamento aprovado. NÚCLEO.
-- Vale para o fluxo de TODAS as empresas (empresa gatilho: R.R Serviços d1330faf-…).
--
-- Causa-raiz PROVADA (RD-38):
--   A) Pedido: o editor de itens existe (fn_pedido_editar_itens já regrava e o trigger recalc_pedido_total
--      recalcula o total), mas (a1) o backend NÃO persistia `avulso`; (a2) pedido faturado/NF ficava
--      imutável SEM caminho de liberação (a SPEC pede "liberação explícita, avisando o impacto"). Ex.:
--      PED-ORC-2026-0011 (R.R) está 'aberto' com total 1,00 e 0 itens — precisa poder incluir item.
--   B) Orçamento aprovado: a trava RD-25 (migration 20260710200000) tornou `fn_orcamento_liberar_edicao`
--      INERTE e `fn_orcamento_pode_editar` imutável no aprovado ("alterações pós-aprovação vão para o
--      pedido"). A SPEC REVERTE isso: expor "Liberar edição" (grava quem/quando/por quê). O FRONT já tem a
--      UI de liberação (abrirEdicao → fn_orcamento_liberar_edicao); só faltava religar o backend.
--   C) (ajuste) Reverter pedido→orçamento já devolve o orçamento EDITÁVEL: fn_pedido_reverter_para_orcamento
--      libera a edição no mesmo UPDATE que volta p/ 'aprovado'; e fn_orcamento_item_guarda (guarda per-item)
--      passa a honrar 'aprovado'+edicao_liberada, alinhada com fn_orcamento_pode_editar/salvar_itens.
--
-- Reaproveitamento (sem caminho paralelo): o recálculo do total continua 100% nos triggers
-- recalc_pedido_total / recalc_orcamento_total (itens → total). O financeiro do pedido faturado segue a
-- doutrina GE existente: fn_pedido_editar_itens NÃO reescreve erp_receber (risco de pagamento parcial —
-- decisão da 20260710200000); sinaliza `titulos_precisa_revisao` para o operador ajustar pelas telas de
-- Contas a Receber do GE. Nada de rota de títulos nova aqui.
--
-- Aditiva/idempotente. Não toca vault, cron, usuários nem permissões.
-- ============================================================

-- ------------------------------------------------------------
-- PARTE A — PEDIDO
-- ------------------------------------------------------------

-- A0) Liberação de edição no pedido (espelha o mecanismo do orçamento). Aditiva/idempotente.
ALTER TABLE public.erp_pedidos
  ADD COLUMN IF NOT EXISTS edicao_liberada        boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS edicao_liberada_por    uuid,
  ADD COLUMN IF NOT EXISTS edicao_liberada_em     timestamptz,
  ADD COLUMN IF NOT EXISTS edicao_liberada_motivo text;

-- A1) Liberar a edição de um pedido faturado/NF (registra quem/quando/por quê). Guarda de empresa real.
CREATE OR REPLACE FUNCTION public.fn_pedido_liberar_edicao(p_pedido_id uuid, p_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_company uuid; v_numero text; v_nome text;
BEGIN
  SELECT company_id, numero INTO v_company, v_numero FROM erp_pedidos WHERE id=p_pedido_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Pedido não encontrado'); END IF;
  IF v_company NOT IN (SELECT get_user_company_ids()) AND NOT is_admin() THEN
    RETURN jsonb_build_object('ok',false,'erro','Sem acesso a este pedido'); END IF;

  UPDATE erp_pedidos
     SET edicao_liberada=true, edicao_liberada_por=auth.uid(), edicao_liberada_em=now(),
         edicao_liberada_motivo=NULLIF(btrim(COALESCE(p_motivo,'')),''), updated_at=now()
   WHERE id=p_pedido_id;

  SELECT COALESCE(raw_user_meta_data->>'full_name', email) INTO v_nome FROM auth.users WHERE id=auth.uid();
  INSERT INTO erp_pedido_historico(pedido_id,company_id,evento,detalhe,usuario_id,usuario_nome,metadata)
  VALUES(p_pedido_id,v_company,'edicao_liberada',
         COALESCE(NULLIF(btrim(COALESCE(p_motivo,'')),''),'(sem motivo)'),auth.uid(),v_nome,
         jsonb_build_object('numero',v_numero));

  RETURN jsonb_build_object('ok',true,'edicao_liberada',true);
END; $$;
REVOKE ALL ON FUNCTION public.fn_pedido_liberar_edicao(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_liberar_edicao(uuid,text) TO authenticated;

-- A2) Gate de leitura do pedido — NF/faturado só edita COM liberação explícita (avisando o impacto).
CREATE OR REPLACE FUNCTION public.fn_pedido_pode_editar(p_pedido_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_status text; v_company uuid; v_nf boolean; v_titulos boolean; v_lib boolean;
BEGIN
  SELECT status, company_id, COALESCE(nf_emitida,false), COALESCE(titulos_gerados,false), COALESCE(edicao_liberada,false)
    INTO v_status, v_company, v_nf, v_titulos, v_lib
  FROM erp_pedidos WHERE id=p_pedido_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Pedido não encontrado'); END IF;
  IF v_company NOT IN (SELECT get_user_company_ids()) AND NOT is_admin() THEN
    RETURN jsonb_build_object('ok',false,'erro','Sem acesso a este pedido'); END IF;

  IF v_status='cancelado' THEN
    RETURN jsonb_build_object('ok',true,'pode_editar',false,'precisa_liberacao',false,'pode_liberar',false,
      'edicao_liberada',v_lib,'bloqueado_por_nf',false,'status',v_status,
      'motivo','Pedido cancelado não pode ser editado.'); END IF;

  -- Faturado ou NF emitida: imutável por padrão; edita só com liberação explícita (impacto fiscal/financeiro).
  IF v_nf OR v_status='faturado' THEN
    RETURN jsonb_build_object('ok',true,'pode_editar',v_lib,'precisa_liberacao',true,'pode_liberar',true,
      'edicao_liberada',v_lib,'bloqueado_por_nf',(v_nf AND NOT v_lib),'titulos_gerados',v_titulos,'status',v_status,
      'motivo', CASE WHEN v_lib
        THEN 'Edição liberada. ⚠️ Impacto fiscal/financeiro: ao alterar os itens, revise as Contas a Receber e, se a NF/NFS-e já foi emitida, reemita o documento fiscal.'
        ELSE 'Pedido faturado/NF emitida. Para alterar os itens é preciso liberar a edição — isso tem impacto fiscal/financeiro (títulos e nota).' END); END IF;

  -- Aberto/em_separacao/expedido/entregue: editável; avisa se já há títulos gerados.
  RETURN jsonb_build_object('ok',true,'pode_editar',true,'precisa_liberacao',false,'pode_liberar',false,
    'edicao_liberada',v_lib,'bloqueado_por_nf',false,'titulos_gerados',v_titulos,'status',v_status,
    'motivo',CASE WHEN v_titulos
      THEN 'Editável — atenção: títulos já gerados precisarão de revisão nas Contas a Receber.'
      ELSE 'Editável' END);
END; $$;
REVOKE ALL ON FUNCTION public.fn_pedido_pode_editar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_pode_editar(uuid) TO authenticated;

-- A3) Edição de itens do pedido — persiste `avulso`, aceita NF/faturado SÓ com liberação, mantém sinal de
--     revisão de títulos (sem reescrever erp_receber). Guarda de empresa via get_user_company_ids (RD-52/IDOR).
CREATE OR REPLACE FUNCTION public.fn_pedido_editar_itens(p_pedido_id uuid, p_itens jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_status text; v_company uuid; v_nf boolean; v_titulos boolean; v_lib boolean;
        v_item jsonb; v_count int:=0; v_total_antes numeric; v_total_depois numeric; v_nome text;
        v_qtd numeric; v_preco numeric; v_dpct numeric; v_dval numeric; v_sub numeric; v_tipo text; v_avulso boolean;
BEGIN
  SELECT status, company_id, COALESCE(nf_emitida,false), COALESCE(titulos_gerados,false), COALESCE(edicao_liberada,false), total
    INTO v_status, v_company, v_nf, v_titulos, v_lib, v_total_antes
  FROM erp_pedidos WHERE id=p_pedido_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Pedido não encontrado'); END IF;
  IF v_company NOT IN (SELECT get_user_company_ids()) AND NOT is_admin() THEN
    RETURN jsonb_build_object('ok',false,'erro','Sem acesso'); END IF;
  IF v_status='cancelado' THEN
    RETURN jsonb_build_object('ok',false,'erro','Pedido cancelado não pode ser editado.'); END IF;
  IF (v_nf OR v_status='faturado') AND NOT v_lib THEN
    RETURN jsonb_build_object('ok',false,'bloqueado_por_nf',v_nf,'precisa_liberacao',true,
      'erro','Pedido faturado/NF emitida. Libere a edição (impacto fiscal/financeiro) para alterar os itens.'); END IF;

  DELETE FROM erp_pedidos_itens WHERE pedido_id=p_pedido_id;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens) LOOP
    IF COALESCE(NULLIF(btrim(COALESCE(v_item->>'produto_nome', v_item->>'servico_descricao','')),''),'')='' THEN
      CONTINUE; -- linha sem descrição = ignorada
    END IF;
    v_qtd  := COALESCE(NULLIF(v_item->>'quantidade','')::numeric,1);
    v_preco:= COALESCE(NULLIF(v_item->>'preco_unitario','')::numeric,0);
    v_dpct := COALESCE(NULLIF(v_item->>'desconto_percentual','')::numeric,0);
    v_dval := COALESCE(NULLIF(v_item->>'desconto_valor','')::numeric,0);
    v_sub  := GREATEST((v_qtd*v_preco) - (v_qtd*v_preco*v_dpct/100) - v_dval, 0);
    v_tipo := COALESCE(NULLIF(v_item->>'tipo_item',''),'produto');
    IF v_tipo NOT IN ('produto','servico') THEN v_tipo:='produto'; END IF;
    v_avulso := COALESCE((v_item->>'avulso')::boolean,false);
    INSERT INTO erp_pedidos_itens(
      pedido_id,company_id,ordem,tipo_item,avulso,servico_id,servico_codigo,servico_descricao,
      produto_id,produto_codigo,produto_nome,produto_descricao,unidade,quantidade,
      preco_unitario,preco_custo,desconto_percentual,desconto_valor,subtotal,observacoes)
    VALUES(
      p_pedido_id,v_company,v_count,v_tipo,v_avulso,
      NULLIF(v_item->>'servico_id','')::uuid,v_item->>'servico_codigo',v_item->>'servico_descricao',
      NULLIF(v_item->>'produto_id','')::uuid,v_item->>'produto_codigo',v_item->>'produto_nome',v_item->>'produto_descricao',
      COALESCE(NULLIF(v_item->>'unidade',''),'UN'),v_qtd,v_preco,COALESCE(NULLIF(v_item->>'preco_custo','')::numeric,0),
      v_dpct,v_dval,v_sub,v_item->>'observacoes');
    v_count:=v_count+1;
  END LOOP;

  SELECT total INTO v_total_depois FROM erp_pedidos WHERE id=p_pedido_id; -- trigger recalc_pedido_total já atualizou
  SELECT COALESCE(raw_user_meta_data->>'full_name', email) INTO v_nome FROM auth.users WHERE id=auth.uid();
  INSERT INTO erp_pedido_historico(pedido_id,company_id,evento,detalhe,usuario_id,usuario_nome,metadata)
  VALUES(p_pedido_id,v_company,'itens_alterados',v_count||' item(ns) salvos',auth.uid(),v_nome,
    jsonb_build_object('total_antes',v_total_antes,'total_depois',v_total_depois,'itens',v_count,
                       'titulos_gerados',v_titulos,'edicao_liberada',v_lib));

  RETURN jsonb_build_object('ok',true,'itens',v_count,'total',v_total_depois,
    'titulos_precisa_revisao',(v_titulos OR v_nf OR v_status='faturado'));
END; $$;
REVOKE ALL ON FUNCTION public.fn_pedido_editar_itens(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_editar_itens(uuid,jsonb) TO authenticated;

-- ------------------------------------------------------------
-- PARTE B — ORÇAMENTO (reverte a trava RD-25: religa a liberação de edição do aprovado)
-- ------------------------------------------------------------

-- B1) Gate de leitura: aprovado edita SÓ com liberação; se já virou pedido, direciona ao pedido.
CREATE OR REPLACE FUNCTION public.fn_orcamento_pode_editar(p_orcamento_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_status text; v_company uuid; v_liberada boolean; v_pedido uuid; v_pode boolean; v_precisa boolean; v_pode_lib boolean; v_motivo text;
BEGIN
  SELECT status, company_id, COALESCE(edicao_liberada,false), pedido_id
    INTO v_status, v_company, v_liberada, v_pedido
  FROM erp_orcamentos WHERE id=p_orcamento_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Orçamento não encontrado'); END IF;
  IF v_company NOT IN (SELECT get_user_company_ids()) AND NOT is_admin() THEN
    RETURN jsonb_build_object('ok',false,'erro','Sem acesso a este orçamento'); END IF;

  v_precisa:=false; v_pode_lib:=false;
  IF v_status IN ('rascunho','revisao','enviado','visualizado') THEN
    v_pode:=true; v_motivo:='Editável (antes da aprovação)';
  ELSIF v_pedido IS NOT NULL OR v_status='convertido' THEN
    v_pode:=false; v_motivo:='Este orçamento já virou pedido. Faça as alterações no pedido.';
  ELSIF v_status='aprovado' THEN
    v_precisa:=true; v_pode_lib:=true; v_pode:=v_liberada;
    v_motivo:=CASE WHEN v_liberada
      THEN 'Edição liberada (orçamento aprovado). Fica registrado quem liberou e por quê.'
      ELSE 'Orçamento aprovado. Libere a edição para alterar os itens — fica registrado quem liberou e o motivo.' END;
  ELSE
    v_pode:=false; v_motivo:='Orçamento '||v_status||' não pode ser editado';
  END IF;

  RETURN jsonb_build_object('ok',true,'pode_editar',v_pode,'precisa_liberacao',v_precisa,
    'edicao_liberada',v_liberada,'status',v_status,'pode_liberar',v_pode_lib,'motivo',v_motivo);
END; $$;
REVOKE ALL ON FUNCTION public.fn_orcamento_pode_editar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_orcamento_pode_editar(uuid) TO authenticated;

-- B2) Liberar edição do orçamento aprovado (registra quem/quando/por quê). Se já virou pedido, recusa e direciona.
CREATE OR REPLACE FUNCTION public.fn_orcamento_liberar_edicao(p_orcamento_id uuid, p_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_status text; v_company uuid; v_pedido uuid; v_nome text;
BEGIN
  SELECT status, company_id, pedido_id INTO v_status, v_company, v_pedido
  FROM erp_orcamentos WHERE id=p_orcamento_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Orçamento não encontrado'); END IF;
  IF v_company NOT IN (SELECT get_user_company_ids()) AND NOT is_admin() THEN
    RETURN jsonb_build_object('ok',false,'erro','Sem acesso a este orçamento'); END IF;
  IF v_pedido IS NOT NULL OR v_status='convertido' THEN
    RETURN jsonb_build_object('ok',false,'erro','Este orçamento já virou pedido. Faça as alterações no pedido.'); END IF;
  IF v_status<>'aprovado' THEN
    RETURN jsonb_build_object('ok',false,'erro','Liberação só se aplica a orçamento aprovado — os demais já editam normalmente.'); END IF;

  UPDATE erp_orcamentos
     SET edicao_liberada=true, edicao_liberada_por=auth.uid(), edicao_liberada_em=now(),
         edicao_liberada_motivo=NULLIF(btrim(COALESCE(p_motivo,'')),'')
   WHERE id=p_orcamento_id;

  SELECT COALESCE(raw_user_meta_data->>'full_name', email) INTO v_nome FROM auth.users WHERE id=auth.uid();
  INSERT INTO erp_orcamento_historico(orcamento_id,company_id,evento,detalhe,usuario_id,usuario_nome,metadata)
  VALUES(p_orcamento_id,v_company,'edicao_liberada',
         COALESCE(NULLIF(btrim(COALESCE(p_motivo,'')),''),'(sem motivo)'),auth.uid(),v_nome,
         jsonb_build_object('status',v_status));

  RETURN jsonb_build_object('ok',true,'edicao_liberada',true);
END; $$;
REVOKE ALL ON FUNCTION public.fn_orcamento_liberar_edicao(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_orcamento_liberar_edicao(uuid,text) TO authenticated;

-- B3) Salvar itens: libera o aprovado QUANDO edicao_liberada e ainda não virou pedido. (Só o GATE muda;
--     o mapeamento de colunas segue idêntico ao vigente para não regredir o fluxo atual.)
CREATE OR REPLACE FUNCTION public.fn_orcamento_salvar_itens(p_orcamento_id uuid, p_itens jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_status text; v_company uuid; v_pode boolean; v_liberada boolean; v_pedido uuid;
        v_item jsonb; v_count int:=0; v_total_antes numeric; v_total_depois numeric; v_nome text;
        v_qtd numeric; v_preco numeric; v_dpct numeric; v_dval numeric; v_sub numeric;
BEGIN
  SELECT status, company_id, total, COALESCE(edicao_liberada,false), pedido_id
    INTO v_status, v_company, v_total_antes, v_liberada, v_pedido
  FROM erp_orcamentos WHERE id=p_orcamento_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Orçamento não encontrado'); END IF;
  IF v_company NOT IN (SELECT get_user_company_ids()) AND NOT is_admin() THEN
    RETURN jsonb_build_object('ok',false,'erro','Sem acesso'); END IF;

  v_pode := v_status IN ('rascunho','revisao','enviado','visualizado')
            OR (v_status='aprovado' AND v_liberada AND v_pedido IS NULL);
  IF NOT v_pode THEN
    IF v_pedido IS NOT NULL OR v_status='convertido' THEN
      RETURN jsonb_build_object('ok',false,'erro','Este orçamento já virou pedido — a alteração agora é no pedido.'); END IF;
    RETURN jsonb_build_object('ok',false,'erro','Orçamento aprovado: libere a edição antes de alterar os itens.'); END IF;

  DELETE FROM erp_orcamentos_itens WHERE orcamento_id=p_orcamento_id;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens) LOOP
    v_qtd  := COALESCE((v_item->>'quantidade')::numeric,1);
    v_preco:= COALESCE((v_item->>'preco_unitario')::numeric,0);
    v_dpct := COALESCE((v_item->>'desconto_percentual')::numeric,0);
    v_dval := COALESCE((v_item->>'desconto_valor')::numeric,0);
    v_sub  := GREATEST((v_qtd*v_preco) - (v_qtd*v_preco*v_dpct/100) - v_dval, 0);
    INSERT INTO erp_orcamentos_itens(
      orcamento_id,company_id,ordem,produto_id,produto_codigo,produto_nome,produto_descricao,
      unidade,quantidade,preco_unitario,preco_custo,desconto_percentual,desconto_valor,subtotal,
      observacoes,tipo_item,servico_id,servico_codigo,servico_descricao)
    VALUES(
      p_orcamento_id,v_company,v_count,
      NULLIF(v_item->>'produto_id','')::uuid,v_item->>'produto_codigo',v_item->>'produto_nome',v_item->>'produto_descricao',
      COALESCE(v_item->>'unidade','UN'),v_qtd,v_preco,COALESCE((v_item->>'preco_custo')::numeric,0),
      v_dpct,v_dval,v_sub,v_item->>'observacoes',COALESCE(v_item->>'tipo_item','produto'),
      NULLIF(v_item->>'servico_id','')::uuid,v_item->>'servico_codigo',v_item->>'servico_descricao');
    v_count:=v_count+1;
  END LOOP;

  SELECT total INTO v_total_depois FROM erp_orcamentos WHERE id=p_orcamento_id;
  SELECT COALESCE(raw_user_meta_data->>'full_name', email) INTO v_nome FROM auth.users WHERE id=auth.uid();
  INSERT INTO erp_orcamento_historico(orcamento_id,company_id,evento,detalhe,usuario_id,usuario_nome,metadata)
  VALUES(p_orcamento_id,v_company,'itens_alterados',v_count||' item(ns) salvos',auth.uid(),v_nome,
    jsonb_build_object('total_antes',v_total_antes,'total_depois',v_total_depois,'itens',v_count,'edicao_liberada',v_liberada));

  RETURN jsonb_build_object('ok',true,'itens',v_count,'total',v_total_depois);
END; $$;
REVOKE ALL ON FUNCTION public.fn_orcamento_salvar_itens(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_orcamento_salvar_itens(uuid,jsonb) TO authenticated;

-- ------------------------------------------------------------
-- PARTE C — reverter pedido já devolve o orçamento EDITÁVEL + guarda per-item honra a liberação
-- ------------------------------------------------------------

-- C1) Ao reverter o pedido para orçamento, libera a edição no MESMO UPDATE que devolve o 'aprovado'
--     (edicao_liberada=true + por/quando/motivo). Assim o orçamento volta JÁ editável, sem clique extra.
--     Corpo copiado da função viva; só o UPDATE do orçamento ganhou os 4 campos de liberação.
CREATE OR REPLACE FUNCTION public.fn_pedido_reverter_para_orcamento(p_pedido_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_ped record; v_orc record; v_del int := 0;
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
BEGIN
  SELECT * INTO v_ped FROM public.erp_pedidos WHERE id = p_pedido_id;
  IF v_ped IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado'; END IF;
  IF NOT (v_interno OR auth.role()='service_role' OR v_ped.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode='42501';
  END IF;

  -- Só reverte pedido ABERTO. Faturado / faturamento_parcial têm efeito real (NF, estoque, título efetivo);
  -- cancelado / revertido já saíram do fluxo.
  IF v_ped.status <> 'aberto' THEN
    RETURN jsonb_build_object('ok', false, 'erro',
      CASE v_ped.status
        WHEN 'faturado'            THEN 'Pedido faturado não volta a orçamento (NF/estoque/título já efetivados).'
        WHEN 'faturamento_parcial' THEN 'Pedido com faturamento parcial não volta a orçamento.'
        WHEN 'cancelado'           THEN 'Pedido cancelado.'
        WHEN 'revertido'           THEN 'Pedido já revertido para orçamento.'
        ELSE 'Só pedido em aberto volta a orçamento (status atual: ' || v_ped.status || ').'
      END);
  END IF;

  IF v_ped.orcamento_origem_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Pedido sem orçamento de origem — não há para onde reverter.');
  END IF;

  -- Soft-delete das previsões do pedido (mesma limpeza de 'previsto' que o fn_pedido_gerar_previsao usa).
  UPDATE public.erp_receber
     SET deleted_at = now(), updated_at = now()
   WHERE pedido_id = p_pedido_id AND status = 'previsto' AND deleted_at IS NULL;
  GET DIAGNOSTICS v_del = ROW_COUNT;

  -- Reativa o orçamento de origem. CRÍTICO zerar pedido_id: fn_converter_orcamento_em_pedido trava com
  -- 'Orcamento ja foi convertido em pedido %' se pedido_id IS NOT NULL — sem zerar, não dá pra re-converter.
  SELECT * INTO v_orc FROM public.erp_orcamentos WHERE id = v_ped.orcamento_origem_id;
  IF v_orc.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Orçamento de origem não encontrado.');
  END IF;

  -- SPEC Vender e Faturar (ajuste #8085): já devolve o orçamento EDITÁVEL (libera a edição na mesma volta).
  UPDATE public.erp_orcamentos
     SET status = 'aprovado', pedido_id = NULL, convertido_em = NULL,
         edicao_liberada = true, edicao_liberada_por = auth.uid(), edicao_liberada_em = now(),
         edicao_liberada_motivo = 'Liberado automaticamente ao reverter o pedido ' || coalesce(v_ped.numero,''),
         updated_at = now()
   WHERE id = v_ped.orcamento_origem_id;

  INSERT INTO public.erp_orcamento_historico (orcamento_id, company_id, evento, detalhe, usuario_id, metadata)
  VALUES (v_ped.orcamento_origem_id, v_ped.company_id, 'revertido_de_pedido',
    'Pedido ' || COALESCE(v_ped.numero,'') || ' revertido para orçamento (edição liberada)', auth.uid(),
    jsonb_build_object('pedido_id', p_pedido_id, 'previstos_removidos', v_del, 'edicao_liberada', true));

  -- Arquiva o pedido (o kanban filtra 'revertido' do colPed/colFat).
  UPDATE public.erp_pedidos SET status = 'revertido', updated_at = now() WHERE id = p_pedido_id;

  RETURN jsonb_build_object('ok', true, 'pedido_id', p_pedido_id,
    'orcamento_id', v_ped.orcamento_origem_id, 'previstos_removidos', v_del, 'edicao_liberada', true);
END $$;
REVOKE ALL ON FUNCTION public.fn_pedido_reverter_para_orcamento(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_reverter_para_orcamento(uuid) TO authenticated, service_role;

-- C2) Guarda per-item do orçamento (usada por fn_orcamento_item_adicionar/editar/excluir/promover_produto
--     e custos_revisar): passa a aceitar 'aprovado' COM edicao_liberada e enquanto não virou pedido — alinhada
--     com fn_orcamento_pode_editar / fn_orcamento_salvar_itens. Mantém intacta a trava de escopo congelado.
CREATE OR REPLACE FUNCTION public.fn_orcamento_item_guarda(p_orcamento_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_status text; v_company uuid; v_cong timestamptz; v_liberada boolean; v_pedido uuid;
BEGIN
  SELECT status, company_id, escopo_congelado_em, COALESCE(edicao_liberada,false), pedido_id
    INTO v_status, v_company, v_cong, v_liberada, v_pedido
  FROM erp_orcamentos WHERE id = p_orcamento_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Orçamento não encontrado'); END IF;
  IF v_company NOT IN (SELECT get_user_company_ids()) AND NOT is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a este orçamento'); END IF;
  IF v_cong IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Escopo congelado em ' || to_char(v_cong AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') || ': os itens não podem mais ser alterados. Alterações entram como mudança de escopo.'); END IF;
  IF v_status NOT IN ('rascunho','revisao','enviado','visualizado')
     AND NOT (v_status = 'aprovado' AND v_liberada AND v_pedido IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro',
      CASE WHEN v_status = 'aprovado' AND v_pedido IS NOT NULL
             THEN 'Este orçamento já virou pedido — a alteração agora é no pedido.'
           WHEN v_status = 'aprovado'
             THEN 'Orçamento aprovado: libere a edição antes de alterar os itens.'
           ELSE 'Orçamento ' || COALESCE(v_status,'sem status') || ' não pode ter itens alterados.' END); END IF;
  RETURN jsonb_build_object('ok', true, 'company_id', v_company);
END; $$;
REVOKE ALL ON FUNCTION public.fn_orcamento_item_guarda(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_orcamento_item_guarda(uuid) TO authenticated;

-- ------------------------------------------------------------
-- RD-95 — ajuda ("?") dos campos/ações novos do editor de itens do pedido. Idempotente.
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
 ('pedidos.editar_item_tipo','/dashboard/pedidos','Editar Itens','Tipo do item',
  'Escolha Produto (do estoque), Serviço (do catálogo) ou Avulso (descrição livre, sem cadastro).',
  'Define a natureza do item e, no faturamento, se baixa estoque (produto) ou não (serviço/avulso).',
  'Serviço → "Instalação de piso"; Produto → "Cimento CP-II"; Avulso → "Taxa de deslocamento".',
  'Marcar como Produto um item que não existe no estoque — use Avulso para itens sem cadastro.','ge',161),
 ('pedidos.editar_item_busca','/dashboard/pedidos','Editar Itens','Produto / Serviço',
  'Busque e selecione o produto ou serviço cadastrado; no tipo Avulso, digite a descrição livre.',
  'Vincula o item ao cadastro (produto_id/servico_id) para preço, unidade e controle de estoque corretos.',
  'Digitar "piso" e escolher o serviço "Assentamento de piso cerâmico".',
  'Digitar o nome à mão quando o item existe no cadastro — selecione da lista para manter o vínculo.','ge',162),
 ('pedidos.editar_item_qtd','/dashboard/pedidos','Editar Itens','Quantidade',
  'Quantidade do item na unidade escolhida.',
  'Multiplica pelo preço unitário para compor o subtotal da linha.',
  '10 (m²) de piso.','Deixar 0 — a quantidade precisa ser maior que zero.','ge',163),
 ('pedidos.editar_item_unidade','/dashboard/pedidos','Editar Itens','Unidade',
  'Unidade de medida do item (UN, m², h, kg...).',
  'Aparece no pedido e na nota; ajuda o cliente a entender a medição.',
  'm² para piso; h para mão de obra.','Misturar unidades diferentes do mesmo item em linhas separadas sem necessidade.','ge',164),
 ('pedidos.editar_item_preco','/dashboard/pedidos','Editar Itens','Preço unitário',
  'Valor de venda de uma unidade do item, em R$.',
  'Base do subtotal (quantidade × preço − descontos).',
  'R$ 85,00 por m².','Informar o preço total da linha no lugar do preço de uma unidade.','ge',165),
 ('pedidos.editar_item_desconto','/dashboard/pedidos','Editar Itens','Desconto',
  'Desconto da linha: percentual (%) e/ou valor fixo (R$). Os dois podem somar.',
  'Reduz o subtotal do item; o total do pedido é recalculado ao salvar.',
  '10% de desconto, ou R$ 50,00 fixos.','Lançar o mesmo desconto em % e em R$ sem querer — eles se somam.','ge',166),
 ('pedidos.editar_item_subtotal','/dashboard/pedidos','Editar Itens','Subtotal',
  'Calculado automaticamente: quantidade × preço − descontos. Só leitura.',
  'Mostra quanto a linha agrega ao total do pedido.',
  '10 m² × R$ 85,00 − 10% = R$ 765,00.','Tentar editar direto — ajuste quantidade, preço ou desconto.','ge',167),
 ('pedidos.acao_adicionar_item','/dashboard/pedidos','Editar Itens','Adicionar item',
  'Inclui uma nova linha no pedido (produto, serviço ou avulso).',
  'Permite montar ou completar o pedido; o total recalcula ao salvar.',
  'Adicionar um serviço de instalação a um pedido só de produtos.','Esquecer de preencher a descrição — linhas sem descrição são ignoradas ao salvar.','ge',168),
 ('pedidos.acao_liberar_edicao','/dashboard/pedidos','Editar Itens','Liberar edição',
  'Libera a edição de um pedido já faturado ou com NF/NFS-e emitida; peça o motivo.',
  'Permite corrigir itens após o faturamento, com registro de quem liberou e por quê — mas tem impacto fiscal/financeiro.',
  'Liberar para corrigir a quantidade de um item antes de reemitir a nota.',
  'Liberar sem revisar depois as Contas a Receber e a nota fiscal — a alteração não reescreve títulos nem reemite a NF sozinha.','ge',169)
ON CONFLICT (chave) DO NOTHING;
