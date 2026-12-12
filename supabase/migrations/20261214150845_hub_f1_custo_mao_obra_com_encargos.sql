-- Hub de Projetos · F1 (Tryo/CEO 03/12) — custo de mão de obra do serviço com ENCARGOS
--
-- Problema (auditoria Eng. Chefe, RD-38): fn_projetos_recalcular_custo_servico usava
-- cu = projetos_mao_obra.custo_hora CRU, sem aplicar encargos_pct. A linha de BOM de
-- mão de obra guarda quantidade = HORAS por unidade do serviço (unidade 'h') e cu = custo/hora,
-- então custo_MO/un = horas_por_unidade × custo_hora — faltava o custo_hora COM encargos.
-- Correto (desenho F1): custo_MO/un = custo_hora_com_encargos × horas_por_unidade,
-- com custo_hora_com_encargos = custo_hora × (1 + encargos_pct/100).
--
-- Prova (DEMO Hub "Construtora Modelo - DEMO"):
--   "Junta de dilatação" 0.15h × 34,00 × (1+72/100) = 8,77 (já batia; mão de obra única)
--   "Preparo mecânico do substrato" (0.10×34 + 0.15×21) × 1,72 = 11,27 (estava 6,55 = CRU, sem encargos)
--
-- Aditiva: apenas redefine a função (CREATE OR REPLACE). NÃO escreve em dado de cliente;
-- o custo_mao_obra armazenado só muda no próximo recálculo do serviço (via tela/gatilho).
-- custo_hora em projetos_mao_obra é o salário-hora CRU (custo_mes/horas); encargos_pct fica
-- separado e não era aplicado — por isso não há dupla contagem.

CREATE OR REPLACE FUNCTION public.fn_projetos_recalcular_custo_servico(p_servico_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_company uuid; v_publico boolean;
  v_material numeric(12,2); v_mao_obra numeric(12,2); v_equip numeric(12,2);
  v_epi numeric(12,2); v_ferr numeric(12,2); v_total numeric(12,2);
BEGIN
  SELECT company_id, coalesce(is_publico, false) INTO v_company, v_publico FROM projetos_servicos WHERE id = p_servico_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('success', true, 'custo_total', 0); END IF;
  IF NOT (coalesce(current_setting('request.jwt.claims', true), '') = '' OR is_admin()
          OR v_publico OR v_company IN (SELECT get_user_company_ids())) THEN
    RAISE EXCEPTION 'sem acesso ao serviço' USING ERRCODE = '42501';
  END IF;

  -- Guarda (Code manual 21/11): serviço da biblioteca padrão PS sem BOM mantém o custo copiado.
  IF NOT EXISTS (SELECT 1 FROM projetos_servicos_bom WHERE servico_id = p_servico_id)
     AND EXISTS (SELECT 1 FROM projetos_servicos WHERE id = p_servico_id AND source_type = 'padrao_ps') THEN
    RETURN jsonb_build_object('success', true, 'sem_composicao', true,
      'custo_total', (SELECT custo_unitario_total FROM projetos_servicos WHERE id = p_servico_id));
  END IF;

  WITH linhas AS (
    SELECT bom.tipo, bom.quantidade, COALESCE(bom.perda_pct, 0) AS perda,
      CASE
        -- F1 (Tryo/CEO 03/12): custo/hora COM encargos (custo_hora × (1 + encargos_pct/100)).
        WHEN bom.mao_obra_id IS NOT NULL      THEN COALESCE(mo.custo_hora, 0) * (1 + COALESCE(mo.encargos_pct, 0) / 100)
        WHEN bom.produto_id IS NOT NULL       THEN COALESCE(NULLIF(p.preco_custo_medio, 0), p.preco_custo, 0)
        WHEN bom.insumo_id IS NOT NULL        THEN COALESCE(i.current_cost, 0)
        WHEN bom.item_nome_manual IS NOT NULL THEN COALESCE(bom.custo_unitario_manual, 0)
        ELSE 0
      END AS cu,
      (bom.insumo_id IS NOT NULL AND COALESCE(i.category, '') = 'EQUIP') AS legado_equip
    FROM projetos_servicos_bom bom
    LEFT JOIN m16_insumos i       ON i.id = bom.insumo_id
    LEFT JOIN projetos_mao_obra mo ON mo.id = bom.mao_obra_id
    LEFT JOIN erp_produtos p       ON p.id = bom.produto_id
    WHERE bom.servico_id = p_servico_id
  )
  SELECT
    COALESCE(SUM(CASE WHEN tipo = 'insumo' AND NOT legado_equip THEN quantidade * (1 + perda/100) * cu END), 0),
    COALESCE(SUM(CASE WHEN tipo = 'mao_obra' THEN quantidade * cu END), 0),
    COALESCE(SUM(CASE WHEN tipo = 'equipamento' OR (tipo = 'insumo' AND legado_equip) THEN quantidade * (1 + perda/100) * cu END), 0),
    COALESCE(SUM(CASE WHEN tipo = 'epi' THEN quantidade * (1 + perda/100) * cu END), 0),
    COALESCE(SUM(CASE WHEN tipo = 'ferramenta' THEN quantidade * (1 + perda/100) * cu END), 0)
  INTO v_material, v_mao_obra, v_equip, v_epi, v_ferr
  FROM linhas;

  v_total := v_material + v_mao_obra + v_equip + v_epi + v_ferr;

  UPDATE projetos_servicos
  SET custo_material = v_material, custo_mao_obra = v_mao_obra, custo_equipamento = v_equip,
      custo_epi = v_epi, custo_ferramentas = v_ferr,
      custo_unitario_total = v_total, updated_at = now()
  WHERE id = p_servico_id;

  RETURN jsonb_build_object('success', true, 'custo_total', v_total,
    'custo_material', v_material, 'custo_mao_obra', v_mao_obra, 'custo_equipamento', v_equip,
    'custo_epi', v_epi, 'custo_ferramentas', v_ferr);
END;
$function$;

-- Posture preservada (authenticated + service_role; nunca anon/public). CREATE OR REPLACE mantém os grants,
-- mas a régua check-fn-guards exige o REVOKE/GRANT explícito na migration nova.
REVOKE ALL ON FUNCTION public.fn_projetos_recalcular_custo_servico(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_projetos_recalcular_custo_servico(uuid) TO authenticated, service_role;
