-- P&M · Campanhas (tela 118) · req acfa5bf5 (blueprint_tela_requisito acfa5bf5)
-- "Pré-preencher contato/responsável herdados do cliente/fee; editável só quando muda; só registro novo."
--
-- Fatia: a TELA de Campanhas passa a ter os campos "Contato do cliente" e "Responsável", herdados do
-- cadastro do cliente (agency_clientes.contato_principal / agency_clientes.responsavel_id) quando estão
-- vazios — nunca sobrescreve o que foi digitado. As colunas agency_campanhas.contato e .responsavel_id já
-- existem (#6998). Esta migration ensina as RPCs guardadas de criar/editar a GRAVAR contato + responsável
-- e o rollup a DEVOLVÊ-los (para a edição vir preenchida), validando que o responsável é usuário da empresa.
--
-- SECURITY DEFINER preservado: mesma guarda (get_user_company_ids/is_admin), mesmos grants
-- (authenticated/service_role; sem anon, sem PUBLIC). ADITIVO: só acrescenta parâmetros OPCIONAIS
-- (p_contato text, p_responsavel_id uuid, DEFAULT NULL) e colunas no retorno; nenhuma regra de dinheiro
-- muda, nenhum dado de cliente é alterado. DROP … IF EXISTS + CREATE do MESMO nome = redefinição (RD-97).
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

-- 1) CRIAR — agora aceita e grava p_contato e p_responsavel_id (opcionais)
DROP FUNCTION IF EXISTS public.fn_agency_campanha_criar(uuid, text, uuid, date, date, text, text, numeric);
CREATE FUNCTION public.fn_agency_campanha_criar(
  p_company_id uuid, p_nome text, p_cliente_id uuid, p_inicio date, p_fim date,
  p_status text, p_objetivo text, p_orcamento numeric, p_contato text DEFAULT NULL,
  p_responsavel_id uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_id uuid; v_status text := COALESCE(NULLIF(trim(p_status), ''), 'ativa');
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF p_nome IS NULL OR length(trim(p_nome)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio'); END IF;
  IF v_status NOT IN ('planejada','ativa','encerrada','cancelada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'status_invalido'); END IF;
  IF p_inicio IS NOT NULL AND p_fim IS NOT NULL AND p_fim < p_inicio THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido'); END IF;
  IF p_orcamento IS NOT NULL AND p_orcamento < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'orcamento_negativo'); END IF;
  IF p_cliente_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM agency_clientes WHERE id = p_cliente_id AND company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cliente_invalido'); END IF;
  IF p_responsavel_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.fn_usuarios_da_empresa(p_company_id) u WHERE u.id = p_responsavel_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'responsavel_invalido'); END IF;

  INSERT INTO agency_campanhas (company_id, nome, cliente_id, inicio, fim, status, objetivo, orcamento, contato, responsavel_id, criado_em, atualizado_em, atualizado_por)
  VALUES (p_company_id, trim(p_nome), p_cliente_id, p_inicio, p_fim, v_status, NULLIF(trim(COALESCE(p_objetivo, '')), ''), p_orcamento, NULLIF(trim(COALESCE(p_contato, '')), ''), p_responsavel_id, now(), now(), v_uid)
  RETURNING id INTO v_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (p_company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_campanhas', v_id::text, 'campanha_criar', NULL,
            jsonb_build_object('nome', trim(p_nome), 'status', v_status, 'orcamento', p_orcamento));
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_campanha_criar(uuid, text, uuid, date, date, text, text, numeric, text, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_campanha_criar(uuid, text, uuid, date, date, text, text, numeric, text, uuid) TO authenticated, service_role;

-- 2) EDITAR — agora aceita e grava p_contato e p_responsavel_id (opcionais)
DROP FUNCTION IF EXISTS public.fn_agency_campanha_editar(uuid, text, uuid, date, date, text, text, numeric);
CREATE FUNCTION public.fn_agency_campanha_editar(
  p_id uuid, p_nome text, p_cliente_id uuid, p_inicio date, p_fim date,
  p_status text, p_objetivo text, p_orcamento numeric, p_contato text DEFAULT NULL,
  p_responsavel_id uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_c agency_campanhas%ROWTYPE; v_status text := COALESCE(NULLIF(trim(p_status), ''), 'ativa');
BEGIN
  SELECT * INTO v_c FROM agency_campanhas WHERE id = p_id AND excluido_em IS NULL;
  IF v_c.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrada'); END IF;
  IF NOT (v_c.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF p_nome IS NULL OR length(trim(p_nome)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio'); END IF;
  IF v_status NOT IN ('planejada','ativa','encerrada','cancelada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'status_invalido'); END IF;
  IF p_inicio IS NOT NULL AND p_fim IS NOT NULL AND p_fim < p_inicio THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido'); END IF;
  IF p_orcamento IS NOT NULL AND p_orcamento < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'orcamento_negativo'); END IF;
  IF p_cliente_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM agency_clientes WHERE id = p_cliente_id AND company_id = v_c.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cliente_invalido'); END IF;
  IF p_responsavel_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.fn_usuarios_da_empresa(v_c.company_id) u WHERE u.id = p_responsavel_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'responsavel_invalido'); END IF;

  UPDATE agency_campanhas
     SET nome = trim(p_nome), cliente_id = p_cliente_id, inicio = p_inicio, fim = p_fim,
         status = v_status, objetivo = NULLIF(trim(COALESCE(p_objetivo, '')), ''), orcamento = p_orcamento,
         contato = NULLIF(trim(COALESCE(p_contato, '')), ''), responsavel_id = p_responsavel_id,
         atualizado_em = now(), atualizado_por = v_uid
   WHERE id = p_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_c.company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_campanhas', p_id::text, 'campanha_editar',
            jsonb_build_object('nome', v_c.nome, 'status', v_c.status, 'orcamento', v_c.orcamento),
            jsonb_build_object('nome', trim(p_nome), 'status', v_status, 'orcamento', p_orcamento));
  END IF;
  RETURN jsonb_build_object('ok', true);
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_campanha_editar(uuid, text, uuid, date, date, text, text, numeric, text, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_campanha_editar(uuid, text, uuid, date, date, text, text, numeric, text, uuid) TO authenticated, service_role;

-- 3) ROLLUP — devolve também contato, responsavel_id e responsavel_nome (edição já vem preenchida).
--    Mesma assinatura: CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION public.fn_agency_campanhas_rollup(p_company_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_arr jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.inicio DESC NULLS LAST, t.nome), '[]'::jsonb)
    INTO v_arr
  FROM (
    SELECT c.id, c.nome, c.cliente_id, c.inicio, c.fim, c.status, c.objetivo, c.contato, c.responsavel_id,
           COALESCE(NULLIF(btrim(ru.full_name), ''), ru.email)        AS responsavel_nome,
           COALESCE(c.orcamento, 0)                                   AS orcamento,
           cl.nome                                                    AS cliente_nome,
           COALESCE(j.n_jobs, 0)                                      AS n_jobs,
           COALESCE(j.receita, 0)                                     AS receita,
           COALESCE(j.custo, 0)                                       AS custo,
           COALESCE(j.receita, 0) - COALESCE(j.custo, 0)              AS resultado,
           COALESCE(j.horas_estimadas, 0)                             AS horas_estimadas,
           COALESCE(j.horas_realizadas, 0)                            AS horas_realizadas
    FROM agency_campanhas c
    LEFT JOIN agency_clientes cl ON cl.id = c.cliente_id
    LEFT JOIN users ru ON ru.id = c.responsavel_id
    LEFT JOIN LATERAL (
      SELECT count(*)                                              AS n_jobs,
             sum(COALESCE(jb.valor_job, 0))                        AS receita,
             sum(COALESCE(jb.custo_real, jb.custo_estimado, 0))    AS custo,
             sum(COALESCE(jb.horas_estimadas, 0))                  AS horas_estimadas,
             sum(COALESCE(jb.horas_realizadas, 0))                 AS horas_realizadas
      FROM agency_jobs jb
      WHERE jb.campanha_id = c.id AND jb.company_id = c.company_id AND jb.excluido_em IS NULL
    ) j ON true
    WHERE c.company_id = p_company_id AND c.excluido_em IS NULL
  ) t;

  RETURN jsonb_build_object('ok', true, 'campanhas', v_arr);
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_campanhas_rollup(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_campanhas_rollup(uuid) TO authenticated, service_role;

-- 4) Ajuda "?" (RD-95) dos campos novos "Contato do cliente" e "Responsável"
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.campanhas.campo_contato', 'Campanhas',
  'Contato do cliente',
  'Quem fala pelo cliente nesta campanha (nome, e-mail ou telefone). Já vem preenchido com o contato do cadastro do cliente — troque se nesta campanha o contato for outro.',
  'Evita redigitar o contato em cada campanha: ao escolher o cliente, o contato principal do cadastro é herdado automaticamente (só quando o campo está vazio — nunca apaga o que você digitou). Fica salvo na campanha para quem for tocar o trabalho saber com quem falar.',
  'Cliente "Padaria do Zé" tem contato principal "maria@padaria.com" no cadastro: ao criar a campanha e escolher esse cliente, o contato já aparece preenchido. Se quem acompanha esta campanha for o João, troque para "joao@padaria.com".',
  'Apagar o contato herdado achando que é obrigatório redigitar: ele já vem do cadastro do cliente e pode ficar como está.',
  7, '/dashboard/pm/campanhas'),
 ('pm.campanhas.campo_responsavel', 'Campanhas',
  'Responsável',
  'Quem responde por esta campanha na agência. Já vem preenchido com o responsável do cadastro do cliente — troque se nesta campanha for outra pessoa.',
  'Ao escolher o cliente, o responsável do cadastro é herdado automaticamente (só quando o campo está vazio — nunca troca quem você já escolheu). Deixa claro de quem é a campanha para cobrança e acompanhamento. A lista mostra as pessoas da agência (atendimento aparece primeiro).',
  'Cliente "Padaria do Zé" tem a Maria como responsável no cadastro: ao criar a campanha para esse cliente, a Maria já vem selecionada. Troque para o João se ele é quem toca esta campanha.',
  'Deixar sem responsável achando que é opcional sem importância: sem responsável ninguém fica dono da campanha. Escolha quem acompanha.',
  8, '/dashboard/pm/campanhas')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
