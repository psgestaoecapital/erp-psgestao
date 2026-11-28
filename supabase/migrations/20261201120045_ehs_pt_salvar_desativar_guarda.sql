-- PS EHS · M11 (/dashboard/ehs/trabalhos-risco/permissoes) — Permissão de Trabalho (PT)
-- Fecha os gaps RD-98 apontados pelo PDCA (auditor_pdca_1 28/11), replicando o padrão da
-- #5988 / crud_guarda do EHS:
--   p4 — a tela fazia DELETE FÍSICO das medidas de controle (ehs_pt_medida.delete) a cada
--        edição: a prova de tratamento do risco sumia sem rastro. Agora é soft-delete
--        (ativo=false + excluido_em/excluido_por); nunca DELETE físico.
--   p3 — criar/atualizar/desativar PT e medidas eram escritas DIRETAS do client, sem RPC com
--        guarda. Agora passam por 2 RPCs SECURITY DEFINER com a MESMA guarda da RLS
--        (company_id IN get_user_company_ids() OR is_admin()) e rastro em audit_log_global.
-- Tudo ADITIVO e idempotente, escopo por company_id, RLS inalteradas, REVOKE anon.
-- RD-104: PT/APR é NR (NR-33/NR-35/NR-10/NR-20) — base legal já consta na tela; nada de efeito
-- tributário aqui. RD-100: nenhum nome de sistema de terceiros.
-- Faixa de segundos :45 (desenvolvedor_5_g).
-- Code: desenvolvedor_5_g

-- 1) Soft-delete rastreável (aditivo, idempotente) — nunca DELETE físico
ALTER TABLE public.ehs_permissao_trabalho ADD COLUMN IF NOT EXISTS excluido_em timestamptz;
ALTER TABLE public.ehs_permissao_trabalho ADD COLUMN IF NOT EXISTS excluido_por uuid;
ALTER TABLE public.ehs_pt_medida          ADD COLUMN IF NOT EXISTS excluido_em timestamptz;
ALTER TABLE public.ehs_pt_medida          ADD COLUMN IF NOT EXISTS excluido_por uuid;

-- 2) Criar/atualizar a PT + suas medidas de controle, com guarda e rastro.
--    As medidas vivas são soft-deletadas e a lista enviada é regravada (sem DELETE físico).
CREATE OR REPLACE FUNCTION public.fn_ehs_pt_salvar(
  p_id uuid,
  p_company_id uuid,
  p_campos jsonb,
  p_medidas jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_id     uuid;
  v_company uuid;
  v_titulo text := NULLIF(btrim(COALESCE(p_campos->>'titulo', '')), '');
  v_novo   boolean := false;
  v_med    jsonb;
  v_ordem  int := 0;
BEGIN
  IF v_titulo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'A tarefa (título) é obrigatória.');
  END IF;

  IF p_id IS NOT NULL THEN
    -- ATUALIZAR: a PT precisa existir e pertencer a uma empresa do usuário
    SELECT company_id INTO v_company FROM ehs_permissao_trabalho WHERE id = p_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Permissão de trabalho não encontrada.');
    END IF;
    IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Você não tem acesso a esta permissão de trabalho.');
    END IF;
    v_id := p_id;
    UPDATE ehs_permissao_trabalho SET
      numero              = NULLIF(btrim(COALESCE(p_campos->>'numero', '')), ''),
      tipo                = COALESCE(NULLIF(p_campos->>'tipo', ''), tipo),
      titulo              = v_titulo,
      descricao           = NULLIF(btrim(COALESCE(p_campos->>'descricao', '')), ''),
      local               = NULLIF(btrim(COALESCE(p_campos->>'local', '')), ''),
      setor               = NULLIF(btrim(COALESCE(p_campos->>'setor', '')), ''),
      data_inicio         = NULLIF(p_campos->>'data_inicio', '')::timestamptz,
      data_fim            = NULLIF(p_campos->>'data_fim', '')::timestamptz,
      responsavel_emissao = NULLIF(btrim(COALESCE(p_campos->>'responsavel_emissao', '')), ''),
      executantes         = NULLIF(btrim(COALESCE(p_campos->>'executantes', '')), ''),
      status              = COALESCE(NULLIF(p_campos->>'status', ''), status),
      observacoes         = NULLIF(btrim(COALESCE(p_campos->>'observacoes', '')), ''),
      atualizado_em       = now()
    WHERE id = v_id;
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
    VALUES (v_company, v_uid, (SELECT email FROM users WHERE id = v_uid),
            'ehs_permissao_trabalho', v_id, 'pt_atualizar', p_campos);
  ELSE
    -- CRIAR: a empresa precisa ser do usuário
    IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Você não tem acesso a esta empresa.');
    END IF;
    v_company := p_company_id;
    v_novo := true;
    INSERT INTO ehs_permissao_trabalho
      (company_id, numero, tipo, titulo, descricao, local, setor, data_inicio, data_fim,
       responsavel_emissao, executantes, status, observacoes)
    VALUES (
      v_company,
      NULLIF(btrim(COALESCE(p_campos->>'numero', '')), ''),
      COALESCE(NULLIF(p_campos->>'tipo', ''), 'geral'),
      v_titulo,
      NULLIF(btrim(COALESCE(p_campos->>'descricao', '')), ''),
      NULLIF(btrim(COALESCE(p_campos->>'local', '')), ''),
      NULLIF(btrim(COALESCE(p_campos->>'setor', '')), ''),
      NULLIF(p_campos->>'data_inicio', '')::timestamptz,
      NULLIF(p_campos->>'data_fim', '')::timestamptz,
      NULLIF(btrim(COALESCE(p_campos->>'responsavel_emissao', '')), ''),
      NULLIF(btrim(COALESCE(p_campos->>'executantes', '')), ''),
      COALESCE(NULLIF(p_campos->>'status', ''), 'rascunho'),
      NULLIF(btrim(COALESCE(p_campos->>'observacoes', '')), ''))
    RETURNING id INTO v_id;
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
    VALUES (v_company, v_uid, (SELECT email FROM users WHERE id = v_uid),
            'ehs_permissao_trabalho', v_id, 'pt_criar', p_campos);
  END IF;

  -- Medidas: soft-delete das vivas e regrava a lista enviada (prova do risco preservada)
  UPDATE ehs_pt_medida
     SET ativo = false, excluido_em = now(), excluido_por = v_uid
   WHERE pt_id = v_id AND ativo = true;

  IF jsonb_typeof(p_medidas) = 'array' THEN
    FOR v_med IN SELECT * FROM jsonb_array_elements(p_medidas) LOOP
      IF NULLIF(btrim(COALESCE(v_med->>'descricao', '')), '') IS NULL THEN
        CONTINUE;
      END IF;
      v_ordem := v_ordem + 1;
      INSERT INTO ehs_pt_medida (company_id, pt_id, ordem, descricao, atendido)
      VALUES (v_company, v_id, v_ordem, btrim(v_med->>'descricao'),
              COALESCE((v_med->>'atendido')::boolean, false));
    END LOOP;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'novo', v_novo);
END
$function$;

-- 3) Desativar a PT (soft-delete rastreável; nunca DELETE físico)
CREATE OR REPLACE FUNCTION public.fn_ehs_pt_desativar(p_id uuid, p_motivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_r      ehs_permissao_trabalho%ROWTYPE;
  v_motivo text := NULLIF(btrim(COALESCE(p_motivo, '')), '');
BEGIN
  IF v_motivo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe o motivo para desativar.');
  END IF;
  SELECT * INTO v_r FROM ehs_permissao_trabalho WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Permissão de trabalho não encontrada.');
  END IF;
  IF NOT (v_r.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Você não tem acesso a esta permissão de trabalho.');
  END IF;
  IF v_r.ativo = false THEN
    RETURN jsonb_build_object('ok', true, 'ja_desativada', true);
  END IF;

  UPDATE ehs_permissao_trabalho SET
    ativo         = false,
    excluido_em   = now(),
    excluido_por  = v_uid,
    observacoes   = left(COALESCE(observacoes || ' ', '') || '[desativada: ' || v_motivo || ']', 2000),
    atualizado_em = now()
  WHERE id = p_id;

  -- Subitens acompanham o soft-delete da PT
  UPDATE ehs_pt_medida
     SET ativo = false, excluido_em = now(), excluido_por = v_uid
   WHERE pt_id = p_id AND ativo = true;

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_r.company_id, v_uid, (SELECT email FROM users WHERE id = v_uid),
          'ehs_permissao_trabalho', p_id, 'pt_desativar',
          jsonb_build_object('titulo', v_r.titulo, 'status', v_r.status, 'ativo', true),
          jsonb_build_object('ativo', false, 'excluido_em', now(), 'excluido_por', v_uid, 'motivo', v_motivo));

  RETURN jsonb_build_object('ok', true);
END
$function$;

-- 4) Trancar as RPCs (sem anon; só usuário logado / serviço)
REVOKE ALL ON FUNCTION public.fn_ehs_pt_salvar(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_ehs_pt_desativar(uuid, text)           FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pt_salvar(uuid, uuid, jsonb, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pt_desativar(uuid, text)           TO authenticated, service_role;
