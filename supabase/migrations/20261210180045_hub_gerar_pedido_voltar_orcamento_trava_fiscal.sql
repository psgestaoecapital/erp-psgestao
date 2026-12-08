-- Hub de Projetos · orçamento confirmado vira pedido + pedido sem nota volta a orçamento (reusa o núcleo)
-- + TRAVA FISCAL no "voltar a orçamento" (RD-107: nunca induzir o cliente a erro fiscal).
-- Code: code-desenvolvedor-3
--
-- O que já existia (reusado, NÃO recriado — RD-26/RD-52):
--   fn_converter_orcamento_em_pedido(p_orcamento_id)   orçamento → pedido (intocada aqui)
--   fn_pedido_reverter_para_orcamento(p_pedido_id)     pedido 'aberto' → orçamento (GE Comércio /dashboard/commerce/otc)
--
-- O furo (conferido na definição viva, pg_get_functiondef, 08/12): o reverter só olhava status = 'aberto'. Pedido
-- com NF-e/NFS-e autorizada e ainda 'aberto' (nota emitida antes do financeiro) voltava a orçamento e deixava a nota
-- órfã. Em produção havia 4 pedidos 'aberto' com nota autorizada/em processamento ligada (consulta no PR).
--
-- Esta migration:
--   1) fn_pedido_voltar_orcamento_trava(p_pedido_id)  — regra ÚNICA do "pode voltar?" (interna, sem guarda de empresa;
--      só as funções abaixo a chamam). Recusa, dizendo o porquê, quando há:
--        a) situação diferente de 'aberto' (mensagens de antes, sem a palavra "status");
--        b) pedido sem orçamento de origem;
--        c) NF-e ou NFS-e ligada ao pedido (pedido_id OU origem_tipo='pedido'/origem_id) autorizada, em processamento,
--           ou com rejeição em aberto (a tentativa mais recente daquele tipo de nota é 'rejeitada'). Cancelada/denegada
--           não bloqueia;
--        d) nota registrada no próprio pedido (erp_pedidos.nf_emitida / nf_chave / nf_numero) sem nota cancelada
--           ou denegada correspondente;
--        e) título a receber EFETIVO (erp_receber do pedido fora de 'previsto'/'cancelado', não excluído);
--        f) medição aprovada na obra do pedido (projetos_obra_medicao, não excluída);
--        g) baixa de estoque do pedido (erp_estoque_movimentacoes ref_tipo='pedido' com saldo de saída ≠ 0).
--   2) fn_pedidos_pode_voltar_orcamento(p_pedido_ids uuid[]) — leitura para a tela (botão ativo/desativado + motivo),
--      com guarda de empresa; no máximo 200 ids por chamada (a lista do Hub carrega até 100).
--   3) fn_pedido_reverter_para_orcamento(p_pedido_id, p_motivo text DEFAULT NULL) — mesma função, mesmo retorno
--      ({ok, erro} / {ok, pedido_id, orcamento_id, ...}); trava (1) ANTES de qualquer UPDATE, com o pedido travado
--      (FOR UPDATE) para não correr com a emissão da nota; mantém tudo o que já fazia (status 'revertido', soft-delete
--      das previsões, edicao_liberada, histórico) e grava o motivo no histórico (detalhe + metadata.motivo) e no
--      motivo da liberação de edição. A assinatura antiga (uuid) sai: quem chama só com p_pedido_id (GE) continua
--      funcionando pelo DEFAULT.
--   4) fn_orcamento_item_ligar_servico(p_item_id, p_servico_id) — o "Cadastrar agora" da confirmação liga o item
--      digitado (sem cadastro) ao serviço recém-cadastrado. Só liga (servico_id/código), não muda valor nem
--      quantidade; só em orçamento que ainda não virou pedido; serviço da mesma empresa.
--   5) Menu do Hub: alias /dashboard/projetos/pedidos (a mesma tela de pedidos, RD-52) em module_catalog (logo depois
--      de Orçamentos/Propostas) + plan_modules + system_screens + screen_route_features. O item "Pedidos" da GE deixa
--      de aparecer DENTRO do Hub (sai 'hub' do surface_in_groups) para não ter dois "Pedidos" e o usuário não sair do Hub.
--   6) Ajuda "?" (RD-95) das chaves novas, status publicado.
-- Idempotente (CREATE OR REPLACE / ON CONFLICT / NOT EXISTS / DROP IF EXISTS).

-- ============================================================================
-- 1) Regra única: o pedido pode voltar a orçamento?
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_pedido_voltar_orcamento_trava(p_pedido_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ped record;
  v_nota record;
  v_rec record;
  v_med record;
  v_saldo numeric := 0;
  v_situacao text;
BEGIN
  SELECT id, numero, status, orcamento_origem_id, obra_id, nf_emitida, nf_numero, nf_chave
    INTO v_ped FROM public.erp_pedidos WHERE id = p_pedido_id;
  IF v_ped.id IS NULL THEN
    RETURN jsonb_build_object('pode', false, 'codigo', 'nao_encontrado', 'motivo', 'Pedido não encontrado.');
  END IF;

  -- pedido que já saiu do fluxo: diz isso antes de tudo
  IF v_ped.status IN ('cancelado', 'revertido') THEN
    RETURN jsonb_build_object('pode', false, 'codigo', 'situacao', 'motivo',
      CASE v_ped.status WHEN 'cancelado' THEN 'Este pedido foi cancelado.' ELSE 'Este pedido já voltou a orçamento.' END);
  END IF;

  -- c) NF-e / NFS-e ligada ao pedido: autorizada ou em processamento bloqueia sempre; rejeitada bloqueia quando é a
  --    tentativa mais recente daquele tipo (rejeição em aberto). Cancelada e denegada não bloqueiam.
  WITH notas AS (
    SELECT 'NFS-e'::text AS tipo, n.numero::text AS numero, n.status, n.criado_em
      FROM public.erp_nfse_emitidas n
     WHERE n.pedido_id = p_pedido_id OR (n.origem_tipo = 'pedido' AND n.origem_id = p_pedido_id)
    UNION ALL
    SELECT 'NF-e', n.numero::text, n.status, n.criado_em
      FROM public.erp_nfe_emitidas n
     WHERE n.pedido_id = p_pedido_id OR (n.origem_tipo = 'pedido' AND n.origem_id = p_pedido_id)
  ), ultima AS (
    SELECT DISTINCT ON (tipo) tipo, status FROM notas ORDER BY tipo, criado_em DESC NULLS LAST
  )
  SELECT nt.tipo, nt.numero, nt.status INTO v_nota
    FROM notas nt
   WHERE nt.status IN ('autorizada', 'processando')
      OR (nt.status = 'rejeitada' AND EXISTS (SELECT 1 FROM ultima u WHERE u.tipo = nt.tipo AND u.status = 'rejeitada'))
   ORDER BY CASE nt.status WHEN 'autorizada' THEN 1 WHEN 'processando' THEN 2 ELSE 3 END, nt.criado_em DESC NULLS LAST
   LIMIT 1;
  IF v_nota.tipo IS NOT NULL THEN
    v_situacao := CASE v_nota.status
      WHEN 'autorizada'  THEN 'autorizada'
      WHEN 'processando' THEN 'em processamento'
      ELSE 'rejeitada, aguardando correção' END;
    RETURN jsonb_build_object('pode', false, 'codigo', 'nota', 'nota_tipo', v_nota.tipo, 'nota_numero', v_nota.numero,
      'nota_situacao', v_nota.status, 'motivo',
      'Este pedido tem a ' || v_nota.tipo || ' ' ||
      CASE WHEN nullif(btrim(coalesce(v_nota.numero, '')), '') IS NULL THEN '(ainda sem número)' ELSE 'nº ' || v_nota.numero END ||
      ' (situação ' || v_situacao || '). ' ||
      CASE v_nota.status
        WHEN 'autorizada'  THEN 'Para voltar a orçamento, cancele a nota antes (Notas fiscais › Cancelar).'
        WHEN 'processando' THEN 'Aguarde o retorno da nota; se ela for autorizada, cancele a nota antes de voltar a orçamento (Notas fiscais › Cancelar).'
        ELSE 'Para voltar a orçamento, resolva a nota antes: corrija e reenvie, e se ela for autorizada, cancele-a (Notas fiscais).'
      END);
  END IF;

  -- d) nota registrada no próprio pedido sem nota cancelada/denegada que a explique
  IF (coalesce(v_ped.nf_emitida, false) OR nullif(btrim(coalesce(v_ped.nf_chave, '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(v_ped.nf_numero, '')), '') IS NOT NULL)
     AND NOT EXISTS (
       SELECT 1 FROM public.erp_nfe_emitidas n
        WHERE (n.pedido_id = p_pedido_id OR (n.origem_tipo = 'pedido' AND n.origem_id = p_pedido_id))
          AND n.status IN ('cancelada', 'denegada')
          AND (n.chave = v_ped.nf_chave OR n.numero::text = v_ped.nf_numero OR v_ped.nf_chave IS NULL)
       UNION ALL
       SELECT 1 FROM public.erp_nfse_emitidas n
        WHERE (n.pedido_id = p_pedido_id OR (n.origem_tipo = 'pedido' AND n.origem_id = p_pedido_id))
          AND n.status = 'cancelada'
          AND (n.numero::text = v_ped.nf_numero OR v_ped.nf_numero IS NULL))
  THEN
    RETURN jsonb_build_object('pode', false, 'codigo', 'nota', 'nota_numero', v_ped.nf_numero, 'motivo',
      'Este pedido tem a nota ' ||
      CASE WHEN nullif(btrim(coalesce(v_ped.nf_numero, '')), '') IS NULL THEN '' ELSE 'nº ' || v_ped.nf_numero || ' ' END ||
      'registrada (situação emitida). Para voltar a orçamento, cancele a nota antes (Notas fiscais › Cancelar).');
  END IF;

  -- a) só pedido em aberto (a nota vem antes: com nota, o que fazer é cancelar a nota)
  IF v_ped.status <> 'aberto' THEN
    RETURN jsonb_build_object('pode', false, 'codigo', 'situacao', 'motivo',
      CASE v_ped.status
        WHEN 'faturado'            THEN 'Pedido faturado não volta a orçamento (nota, estoque e título já efetivados).'
        WHEN 'faturamento_parcial' THEN 'Pedido com faturamento parcial não volta a orçamento.'
        WHEN 'cancelado'           THEN 'Este pedido foi cancelado.'
        WHEN 'revertido'           THEN 'Este pedido já voltou a orçamento.'
        ELSE 'Só pedido em aberto volta a orçamento (este está ' || replace(v_ped.status, '_', ' ') || ').'
      END);
  END IF;

  -- b) precisa do orçamento de origem
  IF v_ped.orcamento_origem_id IS NULL THEN
    RETURN jsonb_build_object('pode', false, 'codigo', 'sem_origem', 'motivo',
      'Este pedido não nasceu de um orçamento, então não há orçamento para onde voltar.');
  END IF;

  -- e) título a receber efetivo (lançado de verdade, não só previsão)
  SELECT r.status, r.valor, r.parcela, r.numero_documento INTO v_rec
    FROM public.erp_receber r
   WHERE r.pedido_id = p_pedido_id AND r.deleted_at IS NULL AND r.status NOT IN ('previsto', 'cancelado')
   ORDER BY r.data_vencimento NULLS LAST LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('pode', false, 'codigo', 'titulo', 'motivo',
      'Este pedido já tem título a receber lançado (' ||
      CASE v_rec.status WHEN 'pago' THEN 'pago' WHEN 'vencido' THEN 'vencido' ELSE 'em aberto' END ||
      ', R$ ' || translate(to_char(coalesce(v_rec.valor, 0), 'FM999,999,990.00'), ',.', '.,') ||
      '). Para voltar a orçamento, estorne ou cancele o título antes (Financeiro › Contas a receber).');
  END IF;

  -- f) medição aprovada na obra do pedido
  IF v_ped.obra_id IS NOT NULL THEN
    SELECT m.numero, m.aprovada_em INTO v_med
      FROM public.projetos_obra_medicao m
     WHERE m.obra_id = v_ped.obra_id AND m.status = 'aprovada' AND m.excluido_em IS NULL
     ORDER BY m.aprovada_em DESC NULLS LAST LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('pode', false, 'codigo', 'medicao', 'motivo',
        'A obra deste pedido já tem medição aprovada' ||
        CASE WHEN v_med.numero IS NULL THEN '' ELSE ' (nº ' || v_med.numero::text || ')' END ||
        '. Para voltar a orçamento, desfaça a aprovação da medição antes (Obras › Medições).');
    END IF;
  END IF;

  -- g) baixa de estoque feita pelo pedido (saldo de saídas ainda não devolvido)
  SELECT coalesce(sum(CASE WHEN m.tipo IN ('venda', 'saida', 'ajuste_negativo') THEN abs(m.quantidade)
                           WHEN m.tipo IN ('entrada', 'ajuste_positivo') THEN -abs(m.quantidade)
                           ELSE 0 END), 0)
    INTO v_saldo
    FROM public.erp_estoque_movimentacoes m
   WHERE m.ref_tipo = 'pedido' AND m.ref_id = p_pedido_id;
  IF v_saldo > 0 THEN
    RETURN jsonb_build_object('pode', false, 'codigo', 'estoque', 'motivo',
      'Este pedido já deu baixa no estoque. Para voltar a orçamento, devolva os itens ao estoque antes (Estoque › Movimentações).');
  END IF;

  RETURN jsonb_build_object('pode', true, 'codigo', 'ok', 'motivo', NULL);
END
$function$;

COMMENT ON FUNCTION public.fn_pedido_voltar_orcamento_trava(uuid) IS
  'Regra única do "voltar a orçamento" (RD-107): recusa com o porquê quando há nota (NF-e/NFS-e) autorizada/em processamento/rejeição em aberto, título efetivo, medição aprovada ou baixa de estoque. Interna: chamada por fn_pedido_reverter_para_orcamento e fn_pedidos_pode_voltar_orcamento.';

REVOKE ALL ON FUNCTION public.fn_pedido_voltar_orcamento_trava(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pedido_voltar_orcamento_trava(uuid) TO service_role;

-- ============================================================================
-- 2) Leitura para a tela: quais pedidos podem voltar, e o porquê dos que não podem
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_pedidos_pode_voltar_orcamento(p_pedido_ids uuid[])
RETURNS TABLE (pedido_id uuid, numero text, situacao text, pode boolean, codigo text, motivo text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true), '') = '';
BEGIN
  IF p_pedido_ids IS NULL OR cardinality(p_pedido_ids) = 0 THEN RETURN; END IF;
  IF cardinality(p_pedido_ids) > 200 THEN
    RAISE EXCEPTION 'Consulte no máximo 200 pedidos por vez.';
  END IF;
  RETURN QUERY
  SELECT p.id, p.numero::text, p.status::text, (t.j->>'pode')::boolean, t.j->>'codigo', t.j->>'motivo'
    FROM public.erp_pedidos p
    CROSS JOIN LATERAL (SELECT public.fn_pedido_voltar_orcamento_trava(p.id) AS j) t
   WHERE p.id = ANY (p_pedido_ids)
     AND (v_interno OR auth.role() = 'service_role' OR p.company_id IN (SELECT get_user_company_ids()) OR is_admin());
END
$function$;

COMMENT ON FUNCTION public.fn_pedidos_pode_voltar_orcamento(uuid[]) IS
  'Tela (Hub e GE): para cada pedido, se o botão "Voltar a orçamento" fica ativo e, se não, o motivo devolvido pela regra única fn_pedido_voltar_orcamento_trava. Só pedidos das empresas do usuário; até 200 por chamada.';

REVOKE ALL ON FUNCTION public.fn_pedidos_pode_voltar_orcamento(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedidos_pode_voltar_orcamento(uuid[]) TO authenticated, service_role;

-- ============================================================================
-- 3) Voltar a orçamento: mesma função, agora com a trava fiscal e o motivo
-- ============================================================================
DROP FUNCTION IF EXISTS public.fn_pedido_reverter_para_orcamento(uuid);

CREATE OR REPLACE FUNCTION public.fn_pedido_reverter_para_orcamento(p_pedido_id uuid, p_motivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_ped record; v_orc record; v_del int := 0; v_trava jsonb;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
BEGIN
  -- Trava a linha do pedido: a emissão da nota não corre em paralelo com a volta a orçamento.
  SELECT * INTO v_ped FROM public.erp_pedidos WHERE id = p_pedido_id FOR UPDATE;
  IF v_ped IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado'; END IF;
  IF NOT (v_interno OR auth.role()='service_role' OR v_ped.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode='42501';
  END IF;

  -- RD-107: ANTES de qualquer UPDATE, a regra única (situação, origem, nota fiscal, título efetivo, medição, estoque).
  v_trava := public.fn_pedido_voltar_orcamento_trava(p_pedido_id);
  IF NOT coalesce((v_trava->>'pode')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', v_trava->>'codigo', 'erro', v_trava->>'motivo');
  END IF;

  -- Soft-delete das previsões do pedido (mesma limpeza de 'previsto' que o fn_pedido_gerar_previsao usa).
  UPDATE public.erp_receber
     SET deleted_at = now(), updated_at = now()
   WHERE pedido_id = p_pedido_id AND status = 'previsto' AND deleted_at IS NULL;
  GET DIAGNOSTICS v_del = ROW_COUNT;

  -- Reativa o orçamento de origem. CRÍTICO zerar pedido_id: fn_converter_orcamento_em_pedido trava com
  -- 'Este orçamento já foi convertido em pedido' se pedido_id IS NOT NULL — sem zerar, não dá pra gerar de novo.
  SELECT * INTO v_orc FROM public.erp_orcamentos WHERE id = v_ped.orcamento_origem_id;
  IF v_orc.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'sem_origem', 'erro', 'Orçamento de origem não encontrado.');
  END IF;

  -- SPEC Vender e Faturar (ajuste #8085): já devolve o orçamento EDITÁVEL (libera a edição na mesma volta).
  UPDATE public.erp_orcamentos
     SET status = 'aprovado', pedido_id = NULL, convertido_em = NULL,
         edicao_liberada = true, edicao_liberada_por = auth.uid(), edicao_liberada_em = now(),
         edicao_liberada_motivo = 'Liberado automaticamente ao voltar o pedido ' || coalesce(v_ped.numero,'') || ' a orçamento'
                                  || CASE WHEN v_motivo IS NULL THEN '' ELSE ' — ' || v_motivo END,
         updated_at = now()
   WHERE id = v_ped.orcamento_origem_id;

  INSERT INTO public.erp_orcamento_historico (orcamento_id, company_id, evento, detalhe, usuario_id, metadata)
  VALUES (v_ped.orcamento_origem_id, v_ped.company_id, 'revertido_de_pedido',
    'Pedido ' || COALESCE(v_ped.numero,'') || ' voltou a orçamento (edição liberada)'
      || CASE WHEN v_motivo IS NULL THEN '' ELSE ' — motivo: ' || v_motivo END,
    auth.uid(),
    jsonb_build_object('pedido_id', p_pedido_id, 'pedido_numero', v_ped.numero, 'previstos_removidos', v_del,
      'edicao_liberada', true, 'motivo', v_motivo));

  -- Arquiva o pedido (o kanban filtra 'revertido' do colPed/colFat).
  UPDATE public.erp_pedidos SET status = 'revertido', updated_at = now() WHERE id = p_pedido_id;

  RETURN jsonb_build_object('ok', true, 'pedido_id', p_pedido_id,
    'orcamento_id', v_ped.orcamento_origem_id, 'previstos_removidos', v_del, 'edicao_liberada', true,
    'motivo', v_motivo);
END $function$;

COMMENT ON FUNCTION public.fn_pedido_reverter_para_orcamento(uuid, text) IS
  'Pedido em aberto e sem efeito fiscal/financeiro/estoque volta a orçamento (editável). Trava única em fn_pedido_voltar_orcamento_trava (RD-107). p_motivo vai para o histórico do orçamento. Usada pelo Hub (editor e Propostas) e pela GE (/dashboard/commerce/otc).';

REVOKE ALL ON FUNCTION public.fn_pedido_reverter_para_orcamento(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_reverter_para_orcamento(uuid, text) TO authenticated, service_role;

-- ============================================================================
-- 4) "Cadastrar agora": liga o item digitado (sem cadastro) ao serviço recém-cadastrado
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_orcamento_item_ligar_servico(p_item_id uuid, p_servico_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_it record; v_orc record; v_srv record;
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
BEGIN
  SELECT * INTO v_it FROM public.erp_orcamentos_itens WHERE id = p_item_id AND excluido_em IS NULL FOR UPDATE;
  IF v_it.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Item do orçamento não encontrado.');
  END IF;
  IF NOT (v_interno OR auth.role()='service_role' OR v_it.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING errcode='42501';
  END IF;
  SELECT id, numero, status, pedido_id INTO v_orc FROM public.erp_orcamentos WHERE id = v_it.orcamento_id;
  IF v_orc.pedido_id IS NOT NULL OR v_orc.status IN ('convertido', 'cancelado') THEN
    RETURN jsonb_build_object('ok', false, 'erro',
      'Este orçamento já virou pedido. Ligue o serviço no pedido, ou volte o pedido a orçamento antes.');
  END IF;
  SELECT id, codigo, descricao_resumida INTO v_srv
    FROM public.erp_servicos WHERE id = p_servico_id AND company_id = v_it.company_id;
  IF v_srv.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Serviço não encontrado no cadastro desta empresa.');
  END IF;

  UPDATE public.erp_orcamentos_itens
     SET servico_id = v_srv.id, servico_codigo = v_srv.codigo,
         servico_descricao = coalesce(nullif(btrim(coalesce(servico_descricao, '')), ''), produto_nome, v_srv.descricao_resumida),
         tipo_item = 'servico', avulso = false, updated_at = now()
   WHERE id = p_item_id;

  INSERT INTO public.erp_orcamento_historico (orcamento_id, company_id, evento, detalhe, usuario_id, metadata)
  VALUES (v_it.orcamento_id, v_it.company_id, 'item_ligado_cadastro',
    'Item "' || coalesce(v_it.produto_nome, v_it.servico_descricao, '') || '" ligado ao serviço cadastrado ' || coalesce(v_srv.codigo, ''),
    auth.uid(), jsonb_build_object('item_id', p_item_id, 'servico_id', v_srv.id));

  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'servico_id', v_srv.id, 'servico_codigo', v_srv.codigo);
END $function$;

COMMENT ON FUNCTION public.fn_orcamento_item_ligar_servico(uuid, uuid) IS
  'Liga um item digitado sem cadastro do orçamento a um serviço do cadastro (mesma empresa). Não muda valor nem quantidade. Só antes de o orçamento virar pedido. Usada pelo "Cadastrar agora" da confirmação "Gerar pedido".';

REVOKE ALL ON FUNCTION public.fn_orcamento_item_ligar_servico(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_orcamento_item_ligar_servico(uuid, uuid) TO authenticated, service_role;

-- ============================================================================
-- 5) Menu do Hub: Pedidos dentro do Hub (alias RD-52), logo depois de Orçamentos/Propostas
-- ============================================================================
INSERT INTO public.module_catalog
  (id, nome, grupo, subgrupo, rota, ordem, ativo, legacy, icone, layer, is_shared,
   surface_in_groups, ramos_aplicaveis, so_ps, so_demo, dependencies, descricao)
VALUES
  ('projetos_pedidos', 'Pedidos', 'hub', 'projetos_comercial',
   '/dashboard/projetos/pedidos', 110, true, false, 'ClipboardCheck', '2_svc', false,
   ARRAY['hub']::text[], NULL, false, false, ARRAY[]::text[],
   'Pedidos que nasceram dos orçamentos confirmados do Hub (Gerar pedido). Mesma tela de pedidos da empresa, sem sair do Hub. Pedido em aberto e sem nota volta a orçamento.')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.plan_modules (plan_id, module_id)
SELECT pm.plan_id, 'projetos_pedidos'
  FROM public.plan_modules pm
 WHERE pm.module_id = 'projetos_propostas'
   AND NOT EXISTS (SELECT 1 FROM public.plan_modules x WHERE x.plan_id = pm.plan_id AND x.module_id = 'projetos_pedidos');

-- O "Pedidos" da GE (/dashboard/pedidos) não aparece mais dentro do Hub: o do Hub é o alias acima (sem dois itens
-- "Pedidos" e sem o usuário sair do Hub). Continua igual nas outras áreas.
UPDATE public.module_catalog
   SET surface_in_groups = array_remove(surface_in_groups, 'hub')
 WHERE id = 'pedidos' AND 'hub' = ANY (surface_in_groups);

INSERT INTO public.system_screens (id, rota, area, titulo, estado_real, auditavel_robo, auditada_ok, prioridade_monitoramento,
                                   descricao_funcional, views_consumidas, rpcs_chamadas)
VALUES
  ('dashboard.projetos_pedidos', '/dashboard/projetos/pedidos', 'hub_construcao', 'Pedidos (Hub)', 'pronto', true, false, 'critica',
   'Pedidos do Hub: a mesma tela de pedidos (/dashboard/pedidos) reexportada sob /dashboard/projetos (RD-52, sem 2ª tela). Abre direto no pedido com ?id=. Nasce do "Gerar pedido" do orçamento/Propostas.',
   ARRAY['erp_lancamentos','erp_orcamentos','erp_pedidos','erp_pedidos_itens']::text[],
   ARRAY['converter_orcamento_pedido','fn_ajuda_campo_listar','fn_ajuda_campo_uso','fn_pedido_editar_itens']::text[])
ON CONFLICT (id) DO NOTHING;

-- Propostas e o editor passam a chamar as RPCs do pedido (origem do dado em system_screens)
UPDATE public.system_screens
   SET rpcs_chamadas = (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(coalesce(rpcs_chamadas, ARRAY[]::text[])
         || ARRAY['fn_converter_orcamento_em_pedido','fn_pedido_reverter_para_orcamento','fn_pedidos_pode_voltar_orcamento','fn_orcamento_item_ligar_servico']::text[]) x),
       atualizado_em = now()
 WHERE rota = '/dashboard/projetos/propostas';

INSERT INTO public.screen_route_features (screen_id, feature_id, peso, visibilidade)
SELECT s.id, 'feat_projetos_propostas', 1.0, 'primary'
  FROM public.system_screens s
 WHERE s.rota = '/dashboard/projetos/pedidos'
   AND EXISTS (SELECT 1 FROM public.feature_catalog f WHERE f.id = 'feat_projetos_propostas')
ON CONFLICT (screen_id, feature_id) DO NOTHING;

-- ============================================================================
-- 6) Ajuda "?" (RD-95) — chaves novas, publicadas
-- ============================================================================
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('projetos.pedido.gerar', '/dashboard/projetos/orcamentos', 'Pedido do orçamento', 'Gerar pedido',
   'Nada a digitar: confira cliente, total, itens e obra na confirmação e toque em "Gerar pedido".',
   'Confirma o orçamento que o cliente aceitou e cria o pedido com os mesmos itens e valores. É o pedido que segue para nota fiscal, cobrança e obra.',
   'Orçamento ORC-2026-0042 aprovado pelo cliente → Gerar pedido → nasce o pedido PED-ORC-2026-0042.',
   'Gerar pedido de orçamento que o cliente ainda não aceitou. Se precisar mudar algo depois, o pedido em aberto e sem nota pode voltar a orçamento.',
   'hub', 1, 'publicado'),
  ('projetos.pedido.voltar', '/dashboard/projetos/orcamentos', 'Pedido do orçamento', 'Voltar a orçamento',
   'Toque e escreva o motivo. O botão só fica ativo quando o pedido está em aberto e não tem nota fiscal, título lançado, medição aprovada nem baixa de estoque.',
   'Desfaz o pedido gerado por engano ou que o cliente pediu para mudar: o orçamento volta editável, as previsões de recebimento do pedido saem e o motivo fica no histórico.',
   'Cliente pediu para trocar o piso depois de confirmar → Voltar a orçamento (motivo: troca de material) → edite e gere o pedido de novo.',
   'Tentar voltar pedido com nota emitida: cancele a nota antes (Notas fiscais › Cancelar). Com o botão desativado, o motivo aparece logo abaixo.',
   'hub', 2, 'publicado'),
  ('projetos.pedido.voltar_motivo', '/dashboard/projetos/orcamentos', 'Pedido do orçamento', 'Motivo da volta a orçamento',
   'Escreva em poucas palavras por que o pedido volta a ser orçamento (obrigatório).',
   'Fica gravado no histórico do orçamento e aparece no selo "Voltou de pedido": ninguém perde o porquê.',
   'Cliente pediu para incluir o rodapé e trocar a cor do porcelanato.',
   'Deixar o motivo genérico ("ajuste"): diga o que mudou, para a equipe entender depois.',
   'hub', 3, 'publicado'),
  ('projetos.pedido.itens_sem_cadastro', '/dashboard/projetos/orcamentos', 'Pedido do orçamento', 'Itens sem serviço cadastrado',
   'Nada obrigatório: o pedido é gerado mesmo assim. Se quiser, toque em "Cadastrar agora" para abrir o cadastro do serviço já preenchido com a descrição e o valor do item.',
   'Avisa quais itens foram digitados na hora, sem cadastro. Para emitir a NFS-e, cada serviço precisa do código de serviço do cadastro.',
   'Item "Regularização de contrapiso" digitado sem cadastro → Cadastrar agora → o item passa a usar o serviço cadastrado.',
   'Deixar para cadastrar na hora da nota: a emissão da NFS-e vai pedir o código de serviço de cada item.',
   'hub', 4, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status, atualizado_em = now();
