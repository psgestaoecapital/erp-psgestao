-- PS EHS · M11 Permissão de Trabalho (/dashboard/ehs/trabalhos-risco/permissoes) — RD-98 p3+p4.
-- Gap auditado (auditor_pdca_1, pós #6451): page.tsx escrevia DIRETO nas tabelas pelo cliente
-- (desativar/update/insert PT e insert medidas) e, pior, fazia DELETE FÍSICO das medidas de controle
-- (ehs_pt_medida) a cada edição — as medidas são a PROVA de tratamento do risco e não podem sumir.
-- Esta migration fecha o gap replicando o padrão já aprovado (fn_epi_excluir, #5674/EPI RD-98 p4):
--   * ehs_permissao_trabalho e ehs_pt_medida ganham excluido_em/excluido_por (rastro de exclusão);
--   * fn_ehs_pt_salvar  — cria/atualiza a PT e suas medidas com SOFT-DELETE das medidas removidas
--     (nunca DELETE físico), por RPC com guarda por empresa (get_user_company_ids/is_admin);
--   * fn_ehs_pt_desativar — soft-delete da PT com excluido_em/por + rastro em audit_log_global.
-- Base legal (RD-104): NR-01 (gestão de SST / preservação dos registros de medidas de controle),
--   NR-35/NR-33/NR-10/NR-20 (permissão de trabalho de alto risco documentada) e LGPD art. 37/38
--   (rastro de quem alterou/excluiu dado). Aditiva e idempotente; RLS das tabelas INALTERADAS.
-- Code: desenvolvedor_5_g

-- 1) Rastro de exclusão (o soft-delete segue por ativo=false; aqui guardamos QUEM/QUANDO)
ALTER TABLE public.ehs_permissao_trabalho ADD COLUMN IF NOT EXISTS excluido_em timestamptz;
ALTER TABLE public.ehs_permissao_trabalho ADD COLUMN IF NOT EXISTS excluido_por uuid;
ALTER TABLE public.ehs_pt_medida         ADD COLUMN IF NOT EXISTS excluido_em timestamptz;
ALTER TABLE public.ehs_pt_medida         ADD COLUMN IF NOT EXISTS excluido_por uuid;

-- 2) Criar/atualizar PT + medidas (medidas removidas viram soft-delete, nunca DELETE físico)
CREATE OR REPLACE FUNCTION public.fn_ehs_pt_salvar(
  p_id                  uuid,
  p_company_id          uuid,
  p_numero              text,
  p_tipo                text,
  p_titulo              text,
  p_descricao           text,
  p_local               text,
  p_setor               text,
  p_data_inicio         timestamptz,
  p_data_fim            timestamptz,
  p_responsavel_emissao text,
  p_executantes         text,
  p_status              text,
  p_observacoes         text,
  p_medidas             jsonb DEFAULT '[]'::jsonb
) RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_co      uuid;
  v_id      uuid := p_id;
  v_titulo  text := nullif(btrim(coalesce(p_titulo, '')), '');
  v_tipo    text := coalesce(nullif(btrim(coalesce(p_tipo, '')), ''), 'geral');
  v_status  text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'rascunho');
  v_novo    boolean := p_id IS NULL;
  v_softdel int := 0;
  v_ins     int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sessão não autenticada.');
  END IF;
  IF v_titulo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'A tarefa (título) é obrigatória.');
  END IF;
  IF p_data_inicio IS NOT NULL AND p_data_fim IS NOT NULL AND p_data_fim < p_data_inicio THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'O fim da validade não pode ser antes do início.');
  END IF;

  IF v_novo THEN
    IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta empresa.');
    END IF;
    v_co := p_company_id;
    INSERT INTO ehs_permissao_trabalho (
      company_id, numero, tipo, titulo, descricao, local, setor, data_inicio, data_fim,
      responsavel_emissao, executantes, status, observacoes)
    VALUES (
      v_co, nullif(btrim(coalesce(p_numero,'')),''), v_tipo, v_titulo,
      nullif(btrim(coalesce(p_descricao,'')),''), nullif(btrim(coalesce(p_local,'')),''),
      nullif(btrim(coalesce(p_setor,'')),''), p_data_inicio, p_data_fim,
      nullif(btrim(coalesce(p_responsavel_emissao,'')),''), nullif(btrim(coalesce(p_executantes,'')),''),
      v_status, nullif(btrim(coalesce(p_observacoes,'')),''))
    RETURNING id INTO v_id;
  ELSE
    SELECT company_id INTO v_co FROM ehs_permissao_trabalho WHERE id = p_id AND ativo = true;
    IF v_co IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Permissão de trabalho não encontrada.');
    END IF;
    IF NOT (v_co IN (SELECT get_user_company_ids()) OR is_admin()) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta permissão de trabalho.');
    END IF;
    UPDATE ehs_permissao_trabalho SET
      numero = nullif(btrim(coalesce(p_numero,'')),''), tipo = v_tipo, titulo = v_titulo,
      descricao = nullif(btrim(coalesce(p_descricao,'')),''), local = nullif(btrim(coalesce(p_local,'')),''),
      setor = nullif(btrim(coalesce(p_setor,'')),''), data_inicio = p_data_inicio, data_fim = p_data_fim,
      responsavel_emissao = nullif(btrim(coalesce(p_responsavel_emissao,'')),''),
      executantes = nullif(btrim(coalesce(p_executantes,'')),''), status = v_status,
      observacoes = nullif(btrim(coalesce(p_observacoes,'')),''), atualizado_em = now()
    WHERE id = p_id;

    -- RD-98 p4: as medidas que saíram NÃO são apagadas fisicamente — viram soft-delete com rastro.
    UPDATE ehs_pt_medida
       SET ativo = false, excluido_em = now(), excluido_por = v_uid
     WHERE pt_id = p_id AND ativo = true;
    GET DIAGNOSTICS v_softdel = ROW_COUNT;
  END IF;

  -- (re)insere o conjunto de medidas informado (descrições não vazias, mantendo a ordem)
  INSERT INTO ehs_pt_medida (company_id, pt_id, ordem, descricao, atendido)
  SELECT v_co, v_id, row_number() OVER (),
         btrim(m->>'descricao'), coalesce((m->>'atendido')::boolean, false)
  FROM jsonb_array_elements(coalesce(p_medidas, '[]'::jsonb)) AS m
  WHERE nullif(btrim(coalesce(m->>'descricao','')),'') IS NOT NULL;
  GET DIAGNOSTICS v_ins = ROW_COUNT;

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_co, v_uid, (SELECT email FROM users WHERE id = v_uid),
          'ehs_permissao_trabalho', v_id::text,
          CASE WHEN v_novo THEN 'ehs_pt_criar' ELSE 'ehs_pt_atualizar' END,
          NULL,
          jsonb_build_object('titulo', v_titulo, 'tipo', v_tipo, 'status', v_status,
                             'medidas_inseridas', v_ins, 'medidas_soft_deletadas', v_softdel));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'novo', v_novo,
                            'medidas', v_ins, 'medidas_arquivadas', v_softdel);
END $function$;

REVOKE ALL ON FUNCTION public.fn_ehs_pt_salvar(uuid,uuid,text,text,text,text,text,text,timestamptz,timestamptz,text,text,text,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pt_salvar(uuid,uuid,text,text,text,text,text,text,timestamptz,timestamptz,text,text,text,text,jsonb) TO authenticated;

-- 3) Desativar PT (soft-delete) com motivo + rastro em audit_log_global
CREATE OR REPLACE FUNCTION public.fn_ehs_pt_desativar(p_id uuid, p_motivo text)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_co     uuid;
  v_titulo text;
  v_obs    text;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sessão não autenticada.');
  END IF;
  IF v_motivo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe o motivo para desativar.');
  END IF;

  SELECT company_id, titulo, observacoes INTO v_co, v_titulo, v_obs
  FROM ehs_permissao_trabalho WHERE id = p_id AND ativo = true;
  IF v_co IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Permissão de trabalho não encontrada.');
  END IF;
  IF NOT (v_co IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta permissão de trabalho.');
  END IF;

  UPDATE ehs_permissao_trabalho
     SET ativo = false, excluido_em = now(), excluido_por = v_uid, atualizado_em = now(),
         observacoes = left(coalesce(v_obs || ' ', '') || '[desativada: ' || v_motivo || ']', 2000)
   WHERE id = p_id;

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_co, v_uid, (SELECT email FROM users WHERE id = v_uid),
          'ehs_permissao_trabalho', p_id::text, 'ehs_pt_desativar',
          jsonb_build_object('titulo', v_titulo, 'ativo', true),
          jsonb_build_object('ativo', false, 'motivo', v_motivo,
                             'excluido_em', now(), 'excluido_por', v_uid));

  RETURN jsonb_build_object('ok', true, 'id', p_id, 'titulo', v_titulo);
END $function$;

REVOKE ALL ON FUNCTION public.fn_ehs_pt_desativar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pt_desativar(uuid, text) TO authenticated;
