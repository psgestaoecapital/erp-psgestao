-- P&M · tela 110 (Eventos & Produções) · req 36ab1b1c — o cadastro do evento liga a CONTRATO e JOB.
-- As colunas agency_eventos.contrato_id/job_id já existem (aditivas, nullable); faltava o formulário gravá-las.
-- Esta migration só ACRESCENTA: estende fn_pm_evento_salvar para aceitar contrato_id/job_id validando que
-- pertencem à empresa, e semeia as 2 chaves de ajuda (RD-95). Não toca lancamento_id nem dados já gravados
-- (CEO 29/11, Pdois: nada de UPDATE/backfill em linha existente — o vínculo só vale para o que o usuário salvar).

CREATE OR REPLACE FUNCTION public.fn_pm_evento_salvar(p_company_id uuid, p_id uuid, p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid(); v_id uuid; v_ant agency_eventos%ROWTYPE;
  v_nome text := nullif(btrim(p_dados->>'nome'),'');
  v_status text := COALESCE(nullif(btrim(p_dados->>'status'),''),'planejado');
  v_cli uuid := nullif(p_dados->>'cliente_id','')::uuid;
  v_contrato uuid := nullif(p_dados->>'contrato_id','')::uuid;
  v_job uuid := nullif(p_dados->>'job_id','')::uuid;
  v_resp uuid := nullif(p_dados->>'responsavel_id','')::uuid;
  v_ini date := CASE WHEN p_dados->>'data_inicio' ~ '^\d{4}-\d{2}-\d{2}$' THEN (p_dados->>'data_inicio')::date END;
  v_fim date := CASE WHEN p_dados->>'data_fim' ~ '^\d{4}-\d{2}-\d{2}$' THEN (p_dados->>'data_fim')::date END;
  v_orc numeric := nullif(p_dados->>'orcamento_previsto','')::numeric;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN RETURN jsonb_build_object('ok',false,'erro','sem acesso'); END IF;
  IF v_nome IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','o nome do evento é obrigatório'); END IF;
  IF v_status NOT IN ('planejado','confirmado','realizado','cancelado') THEN RETURN jsonb_build_object('ok',false,'erro','status inválido'); END IF;
  IF v_fim IS NOT NULL AND v_ini IS NOT NULL AND v_fim < v_ini THEN RETURN jsonb_build_object('ok',false,'erro','a data de término é anterior à de início'); END IF;
  IF COALESCE(v_orc,0) < 0 THEN RETURN jsonb_build_object('ok',false,'erro','orçamento não pode ser negativo'); END IF;
  IF v_cli IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_clientes WHERE id = v_cli AND company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok',false,'erro','cliente de outra empresa'); END IF;
  IF v_contrato IS NOT NULL AND NOT EXISTS (SELECT 1 FROM agency_contratos WHERE id = v_contrato AND company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok',false,'erro','contrato de outra empresa'); END IF;
  IF v_job IS NOT NULL AND NOT EXISTS (SELECT 1 FROM agency_jobs WHERE id = v_job AND company_id = p_company_id AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok',false,'erro','job de outra empresa ou excluído'); END IF;

  IF p_id IS NULL THEN
    INSERT INTO agency_eventos (company_id, cliente_id, contrato_id, job_id, nome, tipo, data_inicio, data_fim, local, status, orcamento_previsto, responsavel_id, observacoes)
    VALUES (p_company_id, v_cli, v_contrato, v_job, v_nome, nullif(btrim(p_dados->>'tipo'),''), v_ini, v_fim, nullif(btrim(p_dados->>'local'),''), v_status, v_orc, v_resp, nullif(btrim(p_dados->>'observacoes'),''))
    RETURNING id INTO v_id;
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (p_company_id, v_uid, (SELECT email FROM users WHERE id=v_uid), 'agency_eventos', v_id, 'evento_criar', NULL, p_dados);
    RETURN jsonb_build_object('ok',true,'id',v_id);
  ELSE
    SELECT * INTO v_ant FROM agency_eventos WHERE id = p_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'erro','evento não encontrado'); END IF;
    IF NOT (v_ant.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN RETURN jsonb_build_object('ok',false,'erro','sem acesso'); END IF;
    IF v_ant.excluido_em IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'erro','evento excluído'); END IF;
    UPDATE agency_eventos
       SET cliente_id=v_cli, contrato_id=v_contrato, job_id=v_job, nome=v_nome, tipo=nullif(btrim(p_dados->>'tipo'),''), data_inicio=v_ini, data_fim=v_fim,
           local=nullif(btrim(p_dados->>'local'),''), status=v_status, orcamento_previsto=v_orc, responsavel_id=v_resp,
           observacoes=nullif(btrim(p_dados->>'observacoes'),''), atualizado_em=now()
     WHERE id = p_id;
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_ant.company_id, v_uid, (SELECT email FROM users WHERE id=v_uid), 'agency_eventos', p_id, 'evento_editar',
            jsonb_build_object('nome',v_ant.nome,'status',v_ant.status,'orcamento_previsto',v_ant.orcamento_previsto,'contrato_id',v_ant.contrato_id,'job_id',v_ant.job_id), p_dados);
    RETURN jsonb_build_object('ok',true,'id',p_id);
  END IF;
END $function$;

-- Guarda RD/segurança (check-fn-guards): SECURITY DEFINER recriada fecha o acesso ao anon.
REVOKE ALL ON FUNCTION public.fn_pm_evento_salvar(uuid, uuid, jsonb) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_evento_salvar(uuid, uuid, jsonb) TO authenticated;

-- RD-95: "?" das 2 novas campos do formulário (idempotente, não altera chave já publicada).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
SELECT * FROM (VALUES
  ('pm.eventos.campo_contrato', '/dashboard/pm/eventos', 'Eventos · Formulário', 'Contrato',
   'Contrato da agência a que este evento pertence (opcional).',
   'Ligar o evento ao contrato para enxergar o custo e o resultado dentro daquele contrato.',
   'Contrato mensal da Acme.', 'Escolher contrato de outra empresa: o sistema recusa.', 'pm', 13, 'publicado'),
  ('pm.eventos.campo_job', '/dashboard/pm/eventos', 'Eventos · Formulário', 'Job',
   'Job (produção) a que este evento está vinculado (opcional).',
   'Amarrar o evento ao job para consolidar custos e entregas da mesma produção.',
   'Job #128 — Lançamento de verão.', 'Escolher job de outra empresa ou já excluído: o sistema recusa.', 'pm', 14, 'publicado')
) AS v(chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo e WHERE e.chave = v.chave);
