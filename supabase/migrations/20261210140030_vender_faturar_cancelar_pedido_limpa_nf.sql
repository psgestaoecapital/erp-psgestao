-- ============================================================
-- SPEC (CEO/Eng. Chefe) — "Cancelar pedido + nota juntos" no Vender e Faturar. NÚCLEO.
-- Vale para o fluxo de TODAS as empresas (empresa gatilho: R.R Serviços d1330faf-78f8-40fc-904f-711a6e4b7352).
--
-- Causa-raiz PROVADA (RD-38, banco de produção 08/12/2026):
--   1) fn_pedido_cancelar (viva) cancela o pedido + as parcelas 'previsto' a receber, mas:
--      (a) NÃO limpava o vínculo fiscal denormalizado do pedido (nf_emitida/nf_numero/nf_chave/
--          nf_emitida_em). Com a #8078 (trigger trg_nfse_sync_pedido → fn_pedido_sync_por_nfse) a ser
--          publicada, o ramo REVERTER age em `erp_pedidos.nf_emitida IS TRUE` e volta o pedido para
--          'aberto' quando a NFS-e vinculada muda (ex.: um "consultar"/sync posterior reescreve a linha
--          da nota). Resultado possível: pedido cancelado "ressuscita" para 'aberto'. Limpar nf_emitida
--          no cancelamento deixa o pedido IMUNE ao sync em QUALQUER ordem de merge (o ramo REVERTER só
--          toca nf_emitida=true; o ramo PROMOTER só toca status em aberto/em_separacao/expedido/entregue
--          OU nf_emitida=true — nenhum alcança um pedido cancelado com nf_emitida=false). Hoje a #8078
--          ainda não está viva (pg_proc n=0); a correção é feita no SENTIDO do estado, não na função da
--          #8078, para não depender da ordem de publicação.
--      (b) fn_pedido_cancelar estava concedida só a service_role — a ação pelo operador (Vender e Faturar)
--          roda como `authenticated`. A função é SECURITY DEFINER e JÁ tem guarda real de empresa
--          (company_id IN get_user_company_ids() OR is_admin()); basta religar o EXECUTE de authenticated
--          (wiring a estrutura existente, RD-103 → não é decisão nova de acesso).
--
-- O cancelamento da NFS-e no PROVEDOR (de fato) acontece ANTES, pela rota /api/fiscal/nfse/cancelar
-- (que confirma a aceitação real do provedor — RD-04 — e persiste via fn_nfse_cancelar). Só depois o
-- front chama fn_pedido_cancelar. Esta migration NÃO chama provedor e NÃO cancela nota — trata só o
-- estado do PEDIDO. Nada de rota/caminho paralelo.
--
-- Aditiva/idempotente. Não toca vault, cron, usuários nem RLS. Altera uma função existente
-- (CREATE OR REPLACE) + um GRANT → PR sensível (revisao-eng-chefe).
-- ============================================================

-- ------------------------------------------------------------
-- fn_pedido_cancelar — corpo VIVO (pg_get_functiondef, 08/12/2026) + limpeza do vínculo fiscal.
-- Única mudança de lógica: o UPDATE final de erp_pedidos também zera nf_emitida/nf_numero/nf_chave/
-- nf_emitida_em, para o pedido cancelado não ser revertido pelo sync da #8078 (imune em qualquer ordem).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pedido_cancelar(p_pedido_id uuid, p_motivo_perda_id uuid, p_motivo_texto text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_ped record; v_exige boolean; v_n_perda int; v_tem_efet boolean; v_novo_status text;
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
BEGIN
  SELECT * INTO v_ped FROM public.erp_pedidos WHERE id = p_pedido_id;
  IF v_ped IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado'; END IF;
  IF NOT (v_interno OR auth.role()='service_role' OR v_ped.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode='42501';
  END IF;
  IF v_ped.status IN ('cancelado','cancelado_parcial') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Pedido já cancelado'); END IF;

  IF p_motivo_perda_id IS NULL THEN RAISE EXCEPTION 'Escolha o motivo da perda.'; END IF;
  SELECT exige_descricao INTO v_exige FROM public.erp_motivo_perda
    WHERE id = p_motivo_perda_id AND company_id = v_ped.company_id AND ativo;
  IF NOT FOUND THEN RAISE EXCEPTION 'Motivo de perda inválido para esta empresa.'; END IF;
  IF v_exige AND COALESCE(btrim(p_motivo_texto),'') = '' THEN
    RAISE EXCEPTION 'Este motivo exige uma descrição — diga o que aconteceu.'; END IF;

  UPDATE public.erp_receber
     SET status = 'cancelado', motivo_perda_id = p_motivo_perda_id,
         motivo_perda = CASE WHEN v_exige THEN btrim(p_motivo_texto) ELSE motivo_perda END,
         cancelado_em = now(), updated_at = now()
   WHERE pedido_id = p_pedido_id AND status = 'previsto' AND deleted_at IS NULL;
  GET DIAGNOSTICS v_n_perda = ROW_COUNT;

  v_tem_efet := EXISTS (
    SELECT 1 FROM public.erp_receber
     WHERE pedido_id = p_pedido_id AND deleted_at IS NULL AND status NOT IN ('previsto','cancelado'));
  v_novo_status := CASE WHEN v_tem_efet THEN 'cancelado_parcial' ELSE 'cancelado' END;

  -- Limpa o vínculo fiscal denormalizado ao cancelar: deixa o pedido IMUNE ao sync da #8078
  -- (ramo REVERTER age em nf_emitida=true). A verdade fiscal da nota fica em erp_nfse_emitidas
  -- (status='cancelada'), que a tela sinaliza; aqui só desfazemos a marca do pedido.
  UPDATE public.erp_pedidos
     SET status = v_novo_status,
         nf_emitida = false,
         nf_numero = NULL,
         nf_chave = NULL,
         nf_emitida_em = NULL,
         updated_at = now()
   WHERE id = p_pedido_id;

  RETURN jsonb_build_object('ok', true, 'pedido_id', p_pedido_id, 'status', v_novo_status,
    'parcelas_perdidas', v_n_perda, 'tem_efetivadas', v_tem_efet);
END $function$;

-- Guarda de função (fn-guards): sem anon/PUBLIC; operador (authenticated) + conexão de serviço.
REVOKE ALL ON FUNCTION public.fn_pedido_cancelar(uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_cancelar(uuid,uuid,text) TO authenticated, service_role;

-- ------------------------------------------------------------
-- RD-95 — ajuda ("?") da ação/campos do "Cancelar pedido e nota". Idempotente.
-- Chaves usadas no Vender e Faturar (/dashboard/commerce/otc) e na lista de Pedidos (/dashboard/pedidos).
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
 ('pedidos.acao_cancelar_pedido_nota','/dashboard/commerce/otc','Cancelar pedido','Cancelar pedido e nota',
  'Cancela o pedido e, se houver NFS-e autorizada vinculada, pede para cancelá-la antes na prefeitura (provedor).',
  'Encerra o pedido como perda e desfaz o vínculo fiscal: a nota só é cancelada se a prefeitura aceitar; sem a aceitação, o pedido NÃO é cancelado.',
  'Cliente desistiu após a emissão: cancela a NFS-e e marca o pedido como cancelado, tudo num passo.',
  'Cancelar o pedido esperando que a nota se cancele sozinha — a nota depende do aceite da prefeitura, mostrado aqui.','ge',170),
 ('pedidos.cancelar_justificativa_nota','/dashboard/commerce/otc','Cancelar pedido','Justificativa do cancelamento da NFS-e',
  'Motivo do cancelamento da NFS-e para a prefeitura (mínimo de 15 caracteres). Só aparece quando há nota autorizada.',
  'Vai no pedido de cancelamento enviado ao provedor/prefeitura e fica no registro fiscal da nota.',
  'Ex.: "Venda cancelada a pedido do cliente — serviço não executado."',
  'Texto curto demais ou genérico — a prefeitura costuma exigir uma justificativa clara e com 15+ caracteres.','ge',171)
ON CONFLICT (chave) DO NOTHING;
-- O motivo da perda e a descrição reusam as chaves já existentes do cancelamento de orçamento
-- (otc.perda.motivo / otc.perda.descricao) — mesma semântica, sem duplicar ajuda.
