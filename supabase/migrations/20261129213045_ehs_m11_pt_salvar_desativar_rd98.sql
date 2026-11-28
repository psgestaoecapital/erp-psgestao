-- PS EHS · M11 (/dashboard/ehs/trabalhos-risco/permissoes) — Permissão de Trabalho (PT)
-- Fecha os gaps RD-98 que o #6451 (só metadado) deixou abertos na page.tsx:
--   p4 — a edição fazia DELETE FÍSICO das medidas de controle (prova de tratamento do risco)
--        e re-inseria; e a "Desativar" escrevia ativo=false direto no client, sem excluido_por/em
--        nem audit_log_global.
--   p3 — criar/atualizar PT, inserir medidas e desativar escreviam DIRETO na tabela pelo client,
--        sem RPC com guarda (company_id/RLS/auditoria).
--   critério e — erro cru do banco mostrado ao usuário.
-- Solução (padrão #5988/EPI, mesmo estilo deste code):
--   * ehs_permissao_trabalho e ehs_pt_medida ganham excluido_em/excluido_por (soft-delete; nunca
--     DELETE físico);
--   * fn_ehs_pt_salvar — cria/atualiza a PT e sincroniza as medidas (soft-delete das removidas,
--     update das existentes por id, insert das novas), tudo numa transação com a MESMA guarda da RLS;
--   * fn_ehs_pt_desativar — soft-delete da PT com motivo + rastro em audit_log_global;
--   * registra as 2 RPCs na origem da tela (system_screens.rpcs_chamadas), complementando o #6451.
-- Tudo ADITIVO e idempotente. Escopo por company_id. RLS inalteradas. REVOKE anon.
-- Base legal: NR-01 (GRO/PGR), NRs específicas por tipo de trabalho (NR-10/NR-33/NR-35), guarda de
-- rastreabilidade de medidas de controle (RD-98 p4) e LGPD art.37 (registro de tratamento).
-- Code: desenvolvedor_5_g

-- 1) Soft-delete rastreável (aditivo, idempotente) nas duas tabelas
ALTER TABLE public.ehs_permissao_trabalho ADD COLUMN IF NOT EXISTS excluido_em  timestamptz;
ALTER TABLE public.ehs_permissao_trabalho ADD COLUMN IF NOT EXISTS excluido_por uuid;
ALTER TABLE public.ehs_pt_medida          ADD COLUMN IF NOT EXISTS excluido_em  timestamptz;
ALTER TABLE public.ehs_pt_medida          ADD COLUMN IF NOT EXISTS excluido_por uuid;

-- 2) Criar/atualizar a PT + sincronizar as medidas (sem DELETE físico)
CREATE OR REPLACE FUNCTION public.fn_ehs_pt_salvar(
  p_company_id uuid,
  p_campos     jsonb,
  p_medidas    jsonb DEFAULT '[]'::jsonb,
  p_pt_id      uuid  DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_id     uuid;
  v_novo   boolean := false;
  v_titulo text := nullif(btrim(p_campos->>'titulo'), '');
  v_tipo   text := coalesce(nullif(btrim(p_campos->>'tipo'),   ''), 'geral');
  v_status text := coalesce(nullif(btrim(p_campos->>'status'), ''), 'rascunho');
  v_ini    timestamptz := nullif(p_campos->>'data_inicio','')::timestamptz;
  v_fim    timestamptz := nullif(p_campos->>'data_fim','')::timestamptz;
  v_ids    uuid[];
  v_m      jsonb;
  v_mid    uuid;
  v_ordem  int := 0;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Você não tem acesso a esta empresa.'); END IF;
  IF v_titulo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'A tarefa (título) é obrigatória.'); END IF;
  IF v_ini IS NOT NULL AND v_fim IS NOT NULL AND v_fim < v_ini THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'O fim da validade não pode ser antes do início.'); END IF;

  IF p_pt_id IS NULL THEN
    INSERT INTO ehs_permissao_trabalho (
      company_id, numero, tipo, titulo, descricao, local, setor, data_inicio, data_fim,
      responsavel_emissao, executantes, status, observacoes)
    VALUES (
      p_company_id,
      nullif(btrim(p_campos->>'numero'),''), v_tipo, v_titulo,
      nullif(btrim(p_campos->>'descricao'),''), nullif(btrim(p_campos->>'local'),''),
      nullif(btrim(p_campos->>'setor'),''), v_ini, v_fim,
      nullif(btrim(p_campos->>'responsavel_emissao'),''), nullif(btrim(p_campos->>'executantes'),''),
      v_status, nullif(btrim(p_campos->>'observacoes'),''))
    RETURNING id INTO v_id;
    v_novo := true;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM ehs_permissao_trabalho WHERE id = p_pt_id AND company_id = p_company_id) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Permissão de trabalho não encontrada nesta empresa.'); END IF;
    UPDATE ehs_permissao_trabalho SET
      numero              = nullif(btrim(p_campos->>'numero'),''),
      tipo                = v_tipo,
      titulo              = v_titulo,
      descricao           = nullif(btrim(p_campos->>'descricao'),''),
      local               = nullif(btrim(p_campos->>'local'),''),
      setor               = nullif(btrim(p_campos->>'setor'),''),
      data_inicio         = v_ini,
      data_fim            = v_fim,
      responsavel_emissao = nullif(btrim(p_campos->>'responsavel_emissao'),''),
      executantes         = nullif(btrim(p_campos->>'executantes'),''),
      status              = v_status,
      observacoes         = nullif(btrim(p_campos->>'observacoes'),''),
      atualizado_em       = now()
    WHERE id = p_pt_id;
    v_id := p_pt_id;
  END IF;

  -- ids das medidas que o cliente ainda mantém (para não soft-deletar o que continua)
  SELECT coalesce(array_agg((e->>'id')::uuid), ARRAY[]::uuid[])
    INTO v_ids
    FROM jsonb_array_elements(coalesce(p_medidas, '[]'::jsonb)) e
   WHERE nullif(e->>'id','') IS NOT NULL;

  -- soft-delete das medidas removidas (NUNCA DELETE físico)
  UPDATE ehs_pt_medida
     SET ativo = false, excluido_em = now(), excluido_por = v_uid
   WHERE pt_id = v_id AND ativo = true AND NOT (id = ANY(v_ids));

  -- update das existentes / insert das novas
  FOR v_m IN SELECT * FROM jsonb_array_elements(coalesce(p_medidas, '[]'::jsonb))
  LOOP
    CONTINUE WHEN nullif(btrim(v_m->>'descricao'),'') IS NULL;
    v_ordem := v_ordem + 1;
    v_mid := nullif(v_m->>'id','')::uuid;
    IF v_mid IS NOT NULL AND EXISTS (SELECT 1 FROM ehs_pt_medida WHERE id = v_mid AND pt_id = v_id) THEN
      UPDATE ehs_pt_medida
         SET descricao = btrim(v_m->>'descricao'),
             atendido  = coalesce((v_m->>'atendido')::boolean, false),
             ordem     = v_ordem,
             ativo     = true, excluido_em = NULL, excluido_por = NULL
       WHERE id = v_mid;
    ELSE
      INSERT INTO ehs_pt_medida (company_id, pt_id, ordem, descricao, atendido)
      VALUES (p_company_id, v_id, v_ordem, btrim(v_m->>'descricao'), coalesce((v_m->>'atendido')::boolean, false));
    END IF;
  END LOOP;

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES (p_company_id, v_uid, (SELECT email FROM users WHERE id = v_uid),
          'ehs_permissao_trabalho', v_id,
          CASE WHEN v_novo THEN 'pt_criar' ELSE 'pt_atualizar' END,
          jsonb_build_object('titulo', v_titulo, 'tipo', v_tipo, 'status', v_status,
                             'medidas', jsonb_array_length(coalesce(p_medidas, '[]'::jsonb))));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'novo', v_novo);
END $function$;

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
  v_motivo text := nullif(btrim(p_motivo), '');
BEGIN
  SELECT * INTO v_r FROM ehs_permissao_trabalho WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Permissão de trabalho não encontrada.'); END IF;
  IF NOT (v_r.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Você não tem acesso a esta empresa.'); END IF;
  IF v_motivo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe o motivo para desativar.'); END IF;
  IF v_r.ativo = false THEN RETURN jsonb_build_object('ok', true, 'ja_desativada', true); END IF;

  UPDATE ehs_permissao_trabalho
     SET ativo = false, excluido_em = now(), excluido_por = v_uid,
         observacoes = left(coalesce(v_r.observacoes || ' ', '') || '[desativada: ' || v_motivo || ']', 2000),
         atualizado_em = now()
   WHERE id = p_id;

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_r.company_id, v_uid, (SELECT email FROM users WHERE id = v_uid),
          'ehs_permissao_trabalho', p_id, 'pt_desativar',
          jsonb_build_object('titulo', v_r.titulo, 'status', v_r.status),
          jsonb_build_object('excluido_em', now(), 'excluido_por', v_uid, 'motivo', v_motivo));

  RETURN jsonb_build_object('ok', true);
END $function$;

-- 4) Trancar as RPCs (sem anon; só usuário logado / serviço)
REVOKE ALL ON FUNCTION public.fn_ehs_pt_salvar(uuid, jsonb, jsonb, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_ehs_pt_desativar(uuid, text)            FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pt_salvar(uuid, jsonb, jsonb, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pt_desativar(uuid, text)            TO authenticated, service_role;

-- 5) Origem RD-98 p3: registrar as RPCs novas na tela (complementa o #6451, idempotente)
UPDATE public.system_screens
   SET rpcs_chamadas = (
     SELECT array_agg(DISTINCT x)
       FROM unnest(coalesce(rpcs_chamadas, ARRAY[]::text[]) || ARRAY['fn_ehs_pt_salvar','fn_ehs_pt_desativar']) AS x)
 WHERE rota = '/dashboard/ehs/trabalhos-risco/permissoes';
