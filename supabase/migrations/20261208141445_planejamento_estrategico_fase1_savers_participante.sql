-- Planejamento estratégico · FASE 1 · PR PE-1a parte 2 (savers da etapa 0: participantes e papéis) · CEO 02/12
-- Depende das tabelas e da guarda criadas na PE-1a (fundação, PR #7497). Adiciona o write-path guardado da
-- etapa 0 (Preparar o ciclo): convidar/editar participante com seu papel e as etapas que preenche, e remover
-- participante (RD-98). Escrita só por RPC SECURITY DEFINER com guarda (fn__pe_pode 'editar'); o ciclo
-- 'aprovado'/'encerrado' é imutável (baseline preservada). Todo erro volta em JSON com o motivo (RD-95).
-- Segurança: só convida quem JÁ é membro da mesma empresa do ciclo (user_companies) — ninguém de fora.
-- Nunca deixa o ciclo sem alguém que 'decide' (quem aprova o plano). Aditiva/idempotente (RD-52).
-- LGPD: nenhum campo guarda nome individual ou salário (só user_id, papel e etapas).

-- =====================================================================================================
-- 1) Participante · salvar (convidar novo ou editar papel/etapas de um já existente)
--    p_item: { user_id, papel ('decide'|'preenche'|'facilita'|'consulta'), etapas int[] (0..12) }
--    p_id NULL = inserir/atualizar pelo par (ciclo,user); p_id != NULL = editar aquele participante.
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_participante_salvar(p_ciclo_id uuid, p_item jsonb, p_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_company   uuid;
  v_status    text;
  v_user      uuid;
  v_papel     text;
  v_etapas    integer[];
  v_id        uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado');
  END IF;
  IF p_ciclo_id IS NULL OR p_item IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros');
  END IF;

  SELECT company_id, status INTO v_company, v_status FROM pe_ciclo WHERE id = p_ciclo_id;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_inexistente');
  END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao');
  END IF;
  IF v_status IN ('aprovado','encerrado') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_imutavel',
                              'detalhe', 'Ciclo ' || v_status || ': crie uma nova versão para mudar a equipe.');
  END IF;

  v_user  := NULLIF(p_item->>'user_id','')::uuid;
  v_papel := NULLIF(btrim(p_item->>'papel'),'');
  -- etapas: aceita array JSON de inteiros; valida 0..12; sem duplicar
  SELECT COALESCE(array_agg(DISTINCT e ORDER BY e), '{}')
    INTO v_etapas
    FROM jsonb_array_elements_text(COALESCE(p_item->'etapas','[]'::jsonb)) AS x(e_txt)
    CROSS JOIN LATERAL (SELECT CASE WHEN btrim(x.e_txt) ~ '^[0-9]+$' THEN btrim(x.e_txt)::integer END AS e) q
   WHERE q.e BETWEEN 0 AND 12;

  IF v_user IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_usuario', 'detalhe', 'Escolha a pessoa para o papel.');
  END IF;
  IF v_papel IS NULL OR v_papel NOT IN ('decide','preenche','facilita','consulta') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'papel_invalido',
                              'detalhe', 'Papel deve ser decide, preenche, facilita ou consulta.');
  END IF;
  -- Só convida quem já é membro da MESMA empresa do ciclo (LGPD/segurança: ninguém de fora).
  IF NOT EXISTS (SELECT 1 FROM user_companies uc WHERE uc.user_id = v_user AND uc.company_id = v_company) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'usuario_fora_da_empresa',
                              'detalhe', 'A pessoa precisa ter acesso a esta empresa para entrar no planejamento.');
  END IF;

  IF p_id IS NOT NULL THEN
    -- Editar um participante específico (confere que é deste ciclo)
    UPDATE pe_participante
       SET papel = v_papel, etapas = v_etapas, user_id = v_user
     WHERE id = p_id AND ciclo_id = p_ciclo_id
     RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'participante_inexistente');
    END IF;
  ELSE
    -- Inserir ou, se a pessoa já estiver no ciclo, atualizar papel/etapas
    INSERT INTO pe_participante (ciclo_id, company_id, user_id, papel, etapas)
    VALUES (p_ciclo_id, v_company, v_user, v_papel, v_etapas)
    ON CONFLICT (ciclo_id, user_id) DO UPDATE
      SET papel = EXCLUDED.papel, etapas = EXCLUDED.etapas
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'ciclo_id', p_ciclo_id, 'papel', v_papel);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_participante_salvar(uuid, jsonb, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_participante_salvar(uuid, jsonb, uuid) TO authenticated;

-- =====================================================================================================
-- 2) Participante · excluir (RD-98: excluir visível). Nunca deixa o ciclo sem um 'decide'.
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_pe_participante_excluir(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_company   uuid;
  v_ciclo     uuid;
  v_status    text;
  v_papel     text;
  v_qtd_dec   integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_autenticado');
  END IF;
  IF p_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros');
  END IF;

  SELECT pp.company_id, pp.ciclo_id, pp.papel INTO v_company, v_ciclo, v_papel
    FROM pe_participante pp WHERE pp.id = p_id;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'participante_inexistente');
  END IF;
  IF NOT public.fn__pe_pode(v_company, 'editar') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao');
  END IF;

  SELECT status INTO v_status FROM pe_ciclo WHERE id = v_ciclo;
  IF v_status IN ('aprovado','encerrado') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ciclo_imutavel',
                              'detalhe', 'Ciclo ' || v_status || ': crie uma nova versão para mudar a equipe.');
  END IF;

  -- Não remover o último que 'decide' (quem aprova o plano)
  IF v_papel = 'decide' THEN
    SELECT count(*) INTO v_qtd_dec FROM pe_participante WHERE ciclo_id = v_ciclo AND papel = 'decide';
    IF v_qtd_dec <= 1 THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'precisa_de_um_decide',
                                'detalhe', 'O planejamento precisa de pelo menos uma pessoa que decide.');
    END IF;
  END IF;

  DELETE FROM pe_participante WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pe_participante_excluir(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pe_participante_excluir(uuid) TO authenticated;
