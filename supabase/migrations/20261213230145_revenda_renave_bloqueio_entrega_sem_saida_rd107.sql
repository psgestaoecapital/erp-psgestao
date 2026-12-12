-- Revenda · RENAVE (Res. CONTRAN 1.026/2026, RD-107) — BLOQUEIO da ENTREGA sem a SAÍDA
-- registrada no RENAVE, no BACKEND. Hoje a trava da saída existe só na tela (vendas/page.tsx
-- desabilita "Concluir entrega" quando não há saída RENAVE registrada), mas a RPC
-- fn_veic_venda_entregar não impede a entrega — defesa em profundidade para uma regra legal.
-- A saída RENAVE é registrada no card da venda (RenaveSaidaBloco, fn_veic_renave_salvar
-- direcao=saida), já em produção.
--
-- Só reescreve fn_veic_venda_entregar acrescentando a guarda logo após as travas de estado;
-- o restante do corpo é a definição VIVA conferida por pg_get_functiondef (RD-38), sem
-- nenhuma outra mudança. Aditiva/idempotente (CREATE OR REPLACE). Nenhum dado de cliente é tocado.

CREATE OR REPLACE FUNCTION public.fn_veic_venda_entregar(p_venda_id uuid, p_user uuid, p_obs text DEFAULT NULL::text, p_forcar boolean DEFAULT false, p_km_entrega numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_comp uuid; v_veic uuid; v_sit text; v_nfe uuid; v_nfe_status text;
  v_is_demo boolean; v_nf_ok boolean; v_entrega_demo boolean := false;
  v_faltando text[];
  v_ps_admin boolean := EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND system_role IN ('PS_ADMIN','PS_ADMIN_CVM'));
BEGIN
  SELECT company_id, veiculo_id, situacao, nfe_id INTO v_comp, v_veic, v_sit, v_nfe
    FROM veic_venda WHERE id = p_venda_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'venda_nao_encontrada'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_sit = 'cancelada' THEN RETURN jsonb_build_object('ok', false, 'erro', 'venda_cancelada'); END IF;
  IF v_sit = 'devolvida' THEN RETURN jsonb_build_object('ok', false, 'erro', 'venda_devolvida'); END IF;

  -- RD-107 (Res. CONTRAN 1.026/2026): a entrega exige a SAÍDA escriturada no RENAVE.
  -- Sem a saída registrada (situacao = 'registrado') a entrega é bloqueada para não
  -- induzir o cliente a descumprir a norma; a saída é lançada no card da venda.
  IF NOT EXISTS (
    SELECT 1 FROM veic_renave_evento e
     WHERE e.veiculo_id = v_veic AND e.direcao = 'saida' AND e.situacao = 'registrado'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'renave_saida_obrigatoria',
      'mensagem', 'A entrega não foi concluída: falta a SAÍDA escriturada no RENAVE (Res. CONTRAN 1.026/2026). Registre a saída RENAVE no card da venda antes de entregar.');
  END IF;

  SELECT status INTO v_nfe_status FROM erp_nfe_emitidas WHERE id = v_nfe;
  v_nf_ok := (v_nfe IS NOT NULL AND coalesce(v_nfe_status,'') = 'autorizada');
  SELECT is_demo INTO v_is_demo FROM companies WHERE id = v_comp;

  -- Trava da NF (R0.2), inalterada.
  IF NOT v_nf_ok THEN
    IF coalesce(v_is_demo,false) AND v_sit = 'faturada' THEN
      v_entrega_demo := true;
      INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
      VALUES (v_comp, auth.uid(), 'veic_venda.entrega', p_venda_id::text, 'entrega_demo_sem_nota',
              jsonb_build_object('motivo', 'empresa de demonstração (is_demo) — sem NF-e real', 'situacao', v_sit));
    ELSIF v_ps_admin AND p_forcar AND coalesce(btrim(p_obs),'') <> '' THEN
      INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
      VALUES (v_comp, auth.uid(), 'veic_venda.entrega', p_venda_id::text, 'entrega_sem_nota_forcada',
              jsonb_build_object('justificativa', p_obs, 'nfe_status', v_nfe_status));
    ELSE
      RETURN jsonb_build_object('ok', false, 'erro', 'sem_nota_autorizada',
        'mensagem', 'Emitir nota antes de entregar. A entrega exige NF-e autorizada'
          || CASE WHEN v_ps_admin THEN ' (ou liberação de PS_ADMIN com justificativa).' ELSE '.' END);
    END IF;
  END IF;

  -- R4a · Trava do CHECKLIST: materializa se ainda não há linhas e exige os obrigatórios marcados.
  IF NOT EXISTS (SELECT 1 FROM veic_venda_checklist WHERE venda_id = p_venda_id) THEN
    PERFORM fn_veic_venda_checklist_materializar(p_venda_id, p_user);
  END IF;
  SELECT array_agg(item ORDER BY ordem) INTO v_faltando
    FROM veic_venda_checklist WHERE venda_id = p_venda_id AND obrigatorio AND NOT feito;
  IF v_faltando IS NOT NULL AND array_length(v_faltando, 1) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'checklist_incompleto',
      'faltando', to_jsonb(v_faltando),
      'mensagem', 'Marque os itens obrigatórios do checklist antes de concluir a entrega.');
  END IF;

  UPDATE veic_venda SET situacao = 'entregue',
         km_entrega = COALESCE(p_km_entrega, km_entrega)
   WHERE id = p_venda_id;
  PERFORM fn_veic_mudar_situacao(v_veic, 'entregue', p_user, COALESCE(p_obs, 'Veículo entregue'));
  RETURN jsonb_build_object('ok', true, 'situacao', 'entregue',
    'entrega_demo_sem_nota', v_entrega_demo,
    'forcado_sem_nota', (NOT v_nf_ok AND NOT v_entrega_demo));
END $function$;

REVOKE ALL ON FUNCTION public.fn_veic_venda_entregar(uuid, uuid, text, boolean, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_veic_venda_entregar(uuid, uuid, text, boolean, numeric) TO authenticated, service_role;
