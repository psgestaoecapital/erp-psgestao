-- Revenda · robustez do perfil fiscal de veículo (núcleo, todas as empresas). Aditivo/idempotente (RD-52).
-- (1) view do perfil VIGENTE (aprovado), 1 linha por (company_id, operacao); (2) índice único parcial: no máximo
-- 1 perfil 'aprovado' por empresa (pré-checado: 0 violações hoje); (3) trava na aprovação: além da redução em CST
-- não-tributada (já existente), bloquear cBenef SC820019 nas SAÍDAS de consignação (deve ser SC999999). Assim um
-- rascunho desatualizado falha na APROVAÇÃO, não na emissão. NÃO altera dado de perfil; NÃO muda a emissão (que já
-- lê status='aprovado' + vigente_desde).

-- 1) VIEW DO VIGENTE (só leitura). security_invoker=true: respeita a RLS das tabelas base (ambas têm RLS) — cada
--    tenant vê só o próprio perfil aprovado. A emissão continua lendo as tabelas direto (não muda).
CREATE OR REPLACE VIEW public.veic_perfil_fiscal_operacao_vigente
  WITH (security_invoker = true) AS
SELECT p.company_id, p.versao, p.vigente_desde, o.*
  FROM public.veic_perfil_fiscal p
  JOIN public.veic_perfil_fiscal_operacao o ON o.perfil_id = p.id
 WHERE p.status = 'aprovado';
COMMENT ON VIEW public.veic_perfil_fiscal_operacao_vigente IS
  'Operações do perfil fiscal VIGENTE (status aprovado) por empresa — 1 linha por (company_id, operacao). As versões substituido/rascunho ficam fora. Leitura; a emissão lê as tabelas direto.';
GRANT SELECT ON public.veic_perfil_fiscal_operacao_vigente TO authenticated;

-- 2) ÍNDICE ÚNICO PARCIAL: no máximo 1 perfil 'aprovado' por empresa (impede o estado ambíguo de 2 vigentes).
CREATE UNIQUE INDEX IF NOT EXISTS ux_veic_perfil_aprovado_por_empresa
  ON public.veic_perfil_fiscal (company_id) WHERE status = 'aprovado';

-- 3) TRAVA NA APROVAÇÃO (amplia a validação viva): mantém o bloqueio de redução em CST não tributada e ACRESCENTA
--    o bloqueio de cBenef SC820019 nas saídas de consignação. Corpo copiado do vivo + o bloco novo.
CREATE OR REPLACE FUNCTION public.fn_veic_perfil_fiscal_aprovar(p_perfil_id uuid, p_user uuid DEFAULT NULL::uuid, p_vigente_desde date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_comp uuid; v_status text; v_vig date; v_versao int; v_regime text; v_quem uuid; v_ops jsonb;
BEGIN
  v_quem := auth.uid();  -- SEMPRE o caller logado; p_user (cliente) é ignorado. NULL = service_role/PS.
  SELECT company_id, status, versao, regime INTO v_comp, v_status, v_versao, v_regime
    FROM veic_perfil_fiscal WHERE id = p_perfil_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'perfil_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  -- GATE MANTIDO (decisão do CEO): PS_ADMIN OU dono/adm da empresa (CLIENT_OWNER/CLIENT_MANAGER). Recusa clara.
  IF NOT (is_admin() OR EXISTS (
            SELECT 1 FROM tenant_user_roles
             WHERE user_id = v_quem AND company_id = v_comp
               AND role IN ('CLIENT_OWNER','CLIENT_MANAGER') AND is_active = true)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao_aprovar',
      'mensagem', 'Só o dono/administrador da revenda (ou o suporte PS) aprova o perfil fiscal.'); END IF;
  IF v_status NOT IN ('rascunho','aguardando_aprovacao') THEN RETURN jsonb_build_object('ok', false, 'erro', 'estado_invalido', 'status', v_status); END IF;

  -- #bug consignação · CST não tributada (40/41/50/60) NÃO leva redução de base (é pacote do CST 20). A SEFAZ rejeita
  -- e a nota não sai. Bloqueia a aprovação, nomeando a operação, em vez de deixar emitir errado. Só barra config NOVA.
  IF EXISTS (
    SELECT 1 FROM veic_perfil_fiscal_operacao o
     WHERE o.perfil_id = p_perfil_id
       AND regexp_replace(coalesce(o.cst_ou_csosn,''),'[^0-9]','','g') IN ('40','41','50','60','040','041','050','060')
       AND coalesce(o.reducao_base_icms_pct, 0) <> 0
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cst_nao_tributada_com_reducao',
      'mensagem', 'Há operação com CST não tributada (40/41/50/60) e redução de base no perfil. CST não tributada não leva redução (isso é do CST 20) — a SEFAZ rejeita. Remova a redução dessas operações e aprove de novo.',
      'operacoes', (SELECT jsonb_agg(o.operacao ORDER BY o.operacao) FROM veic_perfil_fiscal_operacao o
                     WHERE o.perfil_id = p_perfil_id
                       AND regexp_replace(coalesce(o.cst_ou_csosn,''),'[^0-9]','','g') IN ('40','41','50','60','040','041','050','060')
                       AND coalesce(o.reducao_base_icms_pct, 0) <> 0));
  END IF;

  -- robustez (Fase 2d) · a SAÍDA de consignado (consignacao_retorno/venda, CST 41 não tributada) leva o cBenef
  -- SC999999 (genérico). SC820019 (específico) é REJEITADO pela SEFAZ ("cBenef incompatível com CST e UF"). Um
  -- rascunho desatualizado com SC820019 falha AQUI (aprovação), não na emissão. Só barra config nova.
  IF EXISTS (
    SELECT 1 FROM veic_perfil_fiscal_operacao o
     WHERE o.perfil_id = p_perfil_id
       AND o.operacao IN ('consignacao_retorno','consignacao_venda')
       AND regexp_replace(coalesce(o.cst_ou_csosn,''),'[^0-9]','','g') IN ('41','041')
       AND upper(btrim(coalesce(o.cbenef,''))) = 'SC820019'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'consig_saida_cbenef_invalido',
      'mensagem', 'Saída de consignação (retorno/venda) com cBenef SC820019: na saída não tributada a SEFAZ exige SC999999 (genérico) — SC820019 é rejeitado. Troque o cBenef dessas operações para SC999999 e aprove de novo.',
      'operacoes', (SELECT jsonb_agg(o.operacao ORDER BY o.operacao) FROM veic_perfil_fiscal_operacao o
                     WHERE o.perfil_id = p_perfil_id
                       AND o.operacao IN ('consignacao_retorno','consignacao_venda')
                       AND regexp_replace(coalesce(o.cst_ou_csosn,''),'[^0-9]','','g') IN ('41','041')
                       AND upper(btrim(coalesce(o.cbenef,''))) = 'SC820019'));
  END IF;

  v_vig := COALESCE(p_vigente_desde, current_date);
  SELECT jsonb_agg(jsonb_build_object('operacao',operacao,'cfop_dentro_uf',cfop_dentro_uf,
           'cfop_fora_uf',cfop_fora_uf,'cst_ou_csosn',cst_ou_csosn) ORDER BY operacao)
    INTO v_ops FROM veic_perfil_fiscal_operacao WHERE perfil_id = p_perfil_id;

  PERFORM set_config('app.perfil_fiscal_transicao', 'on', true);
  UPDATE veic_perfil_fiscal SET status = 'substituido', updated_at = now()
   WHERE company_id = v_comp AND status = 'aprovado' AND id <> p_perfil_id AND vigente_desde <= v_vig;
  UPDATE veic_perfil_fiscal SET status = 'aprovado', aprovado_por = v_quem, aprovado_em = now(), vigente_desde = v_vig, updated_at = now()
   WHERE id = p_perfil_id;
  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
  VALUES (v_comp, v_quem, 'veic_perfil_fiscal', p_perfil_id::text, 'perfil_fiscal_aprovado',
          jsonb_build_object('versao', v_versao, 'vigente_desde', v_vig, 'regime', v_regime,
                             'status_anterior', v_status, 'aprovado_por', COALESCE(v_quem::text, 'sistema'),
                             'operacoes', COALESCE(v_ops, '[]'::jsonb)));
  RETURN jsonb_build_object('ok', true, 'status', 'aprovado', 'vigente_desde', v_vig, 'versao', v_versao);
END $function$;

REVOKE ALL ON FUNCTION public.fn_veic_perfil_fiscal_aprovar(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_veic_perfil_fiscal_aprovar(uuid, uuid, date) TO authenticated, service_role;
