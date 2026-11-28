-- PS EHS · M11 Permissão de Trabalho · /dashboard/ehs/trabalhos-risco/permissoes — RD-98 p3+p4.
--
-- GAP (auditor_pdca_1, reauditado 28/11 em origin/main):
--  p4 — DELETE FÍSICO dos subitens: a page fazia supabase.from('ehs_pt_medida').delete().eq('pt_id', ...)
--       e re-inseria a cada edição. As MEDIDAS DE CONTROLE (a prova de que o risco foi tratado numa PT de
--       altura/confinado/elétrica/a quente) eram apagadas fisicamente, sem quem/quando/motivo e sem audit.
--  p3 — ESCRITA DIRETA SEM GUARDA: desativar PT, update/insert da PT e insert das medidas iam direto na
--       tabela pelo cliente, sem RPC com guarda (company_id / audit). Registrar a origem (#6451) não basta.
--
-- CORREÇÃO (mesmo padrão rastreável do BOM #6451-lineage / subitens EHS #5988): duas RPCs SECURITY DEFINER
-- que (1) guardam por empresa (get_user_company_ids()/is_admin()), (2) nunca apagam fisicamente — a PT é
-- soft-delete (ativo=false + excluido_por/em/motivo) e as medidas removidas viram ativo=false (a page já lê
-- só ativo=true), e (3) gravam o rastro em audit_log_global. ADITIVA e idempotente. REVOKE anon.
-- Nenhuma RLS existente é alterada; nenhum dado de cliente é apagado. Code: desenvolvedor_5_g

-- 1) Colunas de rastro de exclusão na PT (aditivas, nullable — não quebram o que já existe) ────────────
ALTER TABLE public.ehs_permissao_trabalho
  ADD COLUMN IF NOT EXISTS excluido_por    uuid,
  ADD COLUMN IF NOT EXISTS excluido_em     timestamptz,
  ADD COLUMN IF NOT EXISTS excluido_motivo text;

-- 2) SALVAR (criar/atualizar) PT + medidas — medidas removidas viram soft-delete, nunca DELETE físico ───
CREATE OR REPLACE FUNCTION public.fn_ehs_pt_salvar(
  p_pt      jsonb,
  p_medidas jsonb DEFAULT '[]'::jsonb,
  p_pt_id   uuid  DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_old       public.ehs_permissao_trabalho%ROWTYPE;
  v_company   uuid;
  v_pt_id     uuid := p_pt_id;
  v_tipo      text := COALESCE(NULLIF(btrim(p_pt->>'tipo'), ''), 'geral');
  v_status    text := COALESCE(NULLIF(btrim(p_pt->>'status'), ''), 'rascunho');
  v_titulo    text := NULLIF(btrim(p_pt->>'titulo'), '');
  v_medidas_antes jsonb;
  v_acao      text;
BEGIN
  IF v_titulo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe a tarefa (título) da permissão.');
  END IF;
  IF v_tipo NOT IN ('altura','espaco_confinado','eletricidade','inflamaveis',
                    'trabalho_quente','icamento','escavacao','geral') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Tipo de trabalho inválido.');
  END IF;
  IF v_status NOT IN ('rascunho','emitida','em_andamento','encerrada','cancelada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Situação inválida.');
  END IF;

  IF v_pt_id IS NOT NULL THEN
    -- ATUALIZAR
    SELECT * INTO v_old FROM public.ehs_permissao_trabalho WHERE id = v_pt_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Permissão de trabalho não encontrada.');
    END IF;
    IF NOT (v_old.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta permissão de trabalho.');
    END IF;
    v_company := v_old.company_id;  -- empresa nunca muda pela edição
    v_acao := 'ehs_pt_atualizar';

    UPDATE public.ehs_permissao_trabalho SET
      numero              = NULLIF(btrim(p_pt->>'numero'), ''),
      tipo                = v_tipo,
      titulo              = v_titulo,
      descricao           = NULLIF(btrim(p_pt->>'descricao'), ''),
      local               = NULLIF(btrim(p_pt->>'local'), ''),
      setor               = NULLIF(btrim(p_pt->>'setor'), ''),
      data_inicio         = NULLIF(p_pt->>'data_inicio', '')::timestamptz,
      data_fim            = NULLIF(p_pt->>'data_fim', '')::timestamptz,
      responsavel_emissao = NULLIF(btrim(p_pt->>'responsavel_emissao'), ''),
      executantes         = NULLIF(btrim(p_pt->>'executantes'), ''),
      status              = v_status,
      observacoes         = NULLIF(btrim(p_pt->>'observacoes'), ''),
      atualizado_em       = now()
    WHERE id = v_pt_id;
  ELSE
    -- CRIAR
    v_company := NULLIF(p_pt->>'company_id', '')::uuid;
    IF v_company IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Empresa não informada.');
    END IF;
    IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta empresa.');
    END IF;
    v_acao := 'ehs_pt_criar';

    INSERT INTO public.ehs_permissao_trabalho
      (company_id, numero, tipo, titulo, descricao, local, setor, data_inicio, data_fim,
       responsavel_emissao, executantes, status, observacoes, criado_por)
    VALUES
      (v_company,
       NULLIF(btrim(p_pt->>'numero'), ''),
       v_tipo, v_titulo,
       NULLIF(btrim(p_pt->>'descricao'), ''),
       NULLIF(btrim(p_pt->>'local'), ''),
       NULLIF(btrim(p_pt->>'setor'), ''),
       NULLIF(p_pt->>'data_inicio', '')::timestamptz,
       NULLIF(p_pt->>'data_fim', '')::timestamptz,
       NULLIF(btrim(p_pt->>'responsavel_emissao'), ''),
       NULLIF(btrim(p_pt->>'executantes'), ''),
       v_status,
       NULLIF(btrim(p_pt->>'observacoes'), ''),
       v_uid)
    RETURNING id INTO v_pt_id;
  END IF;

  -- Medidas: snapshot das vivas (rastro), soft-delete das atuais e insere o conjunto novo (ativo=true).
  SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY m.ordem), '[]'::jsonb) INTO v_medidas_antes
  FROM public.ehs_pt_medida m WHERE m.pt_id = v_pt_id AND m.ativo = true;

  UPDATE public.ehs_pt_medida SET ativo = false
  WHERE pt_id = v_pt_id AND ativo = true;

  INSERT INTO public.ehs_pt_medida (company_id, pt_id, ordem, descricao, atendido, ativo)
  SELECT v_company, v_pt_id,
         COALESCE(NULLIF(btrim(e.val->>'ordem'), '')::int, e.idx::int),
         btrim(e.val->>'descricao'),
         COALESCE((e.val->>'atendido')::boolean, false),
         true
  FROM jsonb_array_elements(COALESCE(p_medidas, '[]'::jsonb)) WITH ORDINALITY AS e(val, idx)
  WHERE NULLIF(btrim(e.val->>'descricao'), '') IS NOT NULL;

  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES
    (v_company, v_uid, (SELECT email FROM public.users WHERE id = v_uid),
     'ehs_permissao_trabalho', v_pt_id, v_acao,
     jsonb_build_object('pt', CASE WHEN p_pt_id IS NULL THEN NULL ELSE to_jsonb(v_old) END,
                        'medidas', v_medidas_antes),
     jsonb_build_object('pt_id', v_pt_id, 'medidas_novas', COALESCE(p_medidas, '[]'::jsonb)));

  RETURN jsonb_build_object('ok', true, 'id', v_pt_id);
END
$function$;

-- 3) DESATIVAR PT — soft-delete rastreável (ativo=false + excluido_por/em/motivo + audit) ───────────────
CREATE OR REPLACE FUNCTION public.fn_ehs_pt_desativar(
  p_pt_id uuid,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_old    public.ehs_permissao_trabalho%ROWTYPE;
  v_motivo text := NULLIF(btrim(p_motivo), '');
BEGIN
  IF v_motivo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe o motivo da desativação.');
  END IF;

  SELECT * INTO v_old FROM public.ehs_permissao_trabalho WHERE id = p_pt_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'ja_inexistente', true);  -- idempotente
  END IF;
  IF NOT (v_old.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta permissão de trabalho.');
  END IF;
  IF v_old.ativo = false THEN
    RETURN jsonb_build_object('ok', true, 'ja_desativada', true);  -- idempotente
  END IF;

  UPDATE public.ehs_permissao_trabalho SET
    ativo           = false,
    excluido_por    = v_uid,
    excluido_em     = now(),
    excluido_motivo = v_motivo,
    observacoes     = left(COALESCE(observacoes || ' ', '') || '[desativada: ' || v_motivo || ']', 2000),
    atualizado_em   = now()
  WHERE id = p_pt_id;

  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES
    (v_old.company_id, v_uid, (SELECT email FROM public.users WHERE id = v_uid),
     'ehs_permissao_trabalho', p_pt_id, 'ehs_pt_desativar',
     to_jsonb(v_old),
     jsonb_build_object('excluido_por', v_uid, 'excluido_em', now(), 'motivo', v_motivo));

  RETURN jsonb_build_object('ok', true, 'id', p_pt_id);
END
$function$;

-- 4) Grants — nunca anon; execução só autenticado/serviço ──────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.fn_ehs_pt_salvar(jsonb, jsonb, uuid)   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_ehs_pt_desativar(uuid, text)        FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pt_salvar(jsonb, jsonb, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pt_desativar(uuid, text)      TO authenticated, service_role;
