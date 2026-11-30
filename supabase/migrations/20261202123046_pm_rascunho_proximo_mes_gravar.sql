-- P&M · Planejamento · Rascunho do mês seguinte, sob demanda (PRIORIDADE 10/12 · fatia 2b)
-- GRAVA o rascunho proposto pela IA: a engine pura (rascunhoProximoMes, #6679) e a rota de preview
-- (/api/pm/rascunho-proximo-mes, fatia 2a) calculam os posts; AQUI persistimos como RASCUNHO, só quando a pessoa
-- confirma. Nada é publicado nem enviado ao cliente: o planejamento nasce 'rascunho' e os posts 'nao_iniciada'.
--
-- Aditiva: cria UMA função nova (nenhuma estrutura alterada). SECURITY DEFINER que valida empresa (fn__guarda_empresa),
-- confere que o fee é da empresa/ativo/tem cliente, e que o mês alvo é futuro. A lista de posts vem do cliente (já
-- revisada por quem confirmou — "a pessoa edita e confirma"); a função valida cada item (assunto não vazio, data dentro
-- do mês alvo), limita a quantidade e mapeia o serviço pelo nome dentro da empresa. Não duplica: se já há planejamento
-- do mesmo cliente/mês (sem campanha), devolve o existente sem recriar.

CREATE OR REPLACE FUNCTION public.fn_pm_rascunho_proximo_mes_gravar(
  p_fee_id uuid,
  p_mes date,
  p_posts jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  f agency_contratos%ROWTYPE;
  v_mes date := date_trunc('month', p_mes)::date;
  v_dias int;
  v_plan uuid;
  v_existente agency_planejamentos%ROWTYPE;
  v_cli_nome text;
  v_brief uuid;
  v_meses text[] := ARRAY['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
  it record;
  v_assunto text;
  v_dia int;
  v_pub timestamptz;
  v_srv uuid;
  v_ordem int := 0;
  v_total int := 0;
BEGIN
  IF p_fee_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'fee_obrigatorio'); END IF;
  IF p_mes IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'mes_obrigatorio'); END IF;

  SELECT * INTO f FROM agency_contratos WHERE id = p_fee_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'fee_nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(f.company_id);
  IF f.status <> 'ativo' THEN RETURN jsonb_build_object('ok', false, 'erro', 'fee_nao_ativo'); END IF;
  IF f.erp_cliente_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'fee_sem_cliente'); END IF;

  -- rascunho é do mês SEGUINTE: o mês alvo precisa ser futuro (começo do mês > começo do mês corrente)
  IF v_mes <= date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo'))::date THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'mes_precisa_ser_futuro');
  END IF;

  IF p_posts IS NULL OR jsonb_typeof(p_posts) <> 'array' OR jsonb_array_length(p_posts) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_posts');
  END IF;

  -- não duplica: planejamento do mesmo cliente/mês (sem campanha) já existente é devolvido como está
  SELECT * INTO v_existente FROM agency_planejamentos
   WHERE company_id = f.company_id AND cliente_id = f.erp_cliente_id AND mes = v_mes
     AND COALESCE(btrim(campanha), '') = '' AND excluido_em IS NULL;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'planejamento_id', v_existente.id, 'ja_existia', true, 'itens', 0);
  END IF;

  v_dias := extract(day FROM (v_mes + interval '1 month - 1 day'))::int;
  SELECT id INTO v_brief FROM agency_briefings WHERE fee_id = f.id ORDER BY created_at DESC LIMIT 1;
  SELECT COALESCE(NULLIF(btrim(nome_fantasia), ''), razao_social) INTO v_cli_nome FROM erp_clientes WHERE id = f.erp_cliente_id;

  INSERT INTO agency_planejamentos (company_id, cliente_id, mes, campanha, titulo, status, responsavel_id, fee_id, briefing_id, observacoes)
  VALUES (f.company_id, f.erp_cliente_id, v_mes, NULL,
          format('%s — %s/%s (rascunho IA)', COALESCE(v_cli_nome, 'Cliente'), initcap(v_meses[extract(month FROM v_mes)::int]), extract(year FROM v_mes)::int),
          'rascunho', f.responsavel_id, f.id, v_brief,
          'Rascunho proposto pela IA a partir do escopo do fee, das datas do segmento e do que foi aprovado/reprovado. Revise as datas e o conteúdo antes de aprovar.')
  RETURNING id INTO v_plan;

  FOR it IN SELECT * FROM jsonb_array_elements(p_posts) AS e(p)
  LOOP
    EXIT WHEN v_total >= 120; -- teto de segurança
    v_assunto := btrim(COALESCE(it.p->>'assunto', ''));
    CONTINUE WHEN v_assunto = ''; -- item inválido: ignora, não quebra
    v_assunto := left(v_assunto, 200);

    -- data: 'YYYY-MM-DD' dentro do mês alvo; fora do mês → joga para um dia válido do mês
    v_dia := NULL;
    BEGIN
      v_dia := extract(day FROM (it.p->>'publicar_em')::date)::int;
      IF (it.p->>'publicar_em')::date < v_mes OR (it.p->>'publicar_em')::date > (v_mes + (v_dias - 1)) THEN v_dia := NULL; END IF;
    EXCEPTION WHEN others THEN v_dia := NULL;
    END;
    IF v_dia IS NULL THEN v_dia := LEAST(v_dias, GREATEST(1, (v_total % v_dias) + 1)); END IF;
    v_pub := ((v_mes + (v_dia - 1)) + time '10:00') AT TIME ZONE 'America/Sao_Paulo';

    -- serviço pelo nome (opcional): casa com um agency_servico da empresa
    v_srv := NULL;
    IF btrim(COALESCE(it.p->>'tipo_servico', '')) <> '' THEN
      SELECT sv.id INTO v_srv FROM agency_servico sv
       WHERE sv.company_id = f.company_id AND lower(btrim(sv.nome)) = lower(btrim(it.p->>'tipo_servico'))
       LIMIT 1;
    END IF;

    v_ordem := v_ordem + 1; v_total := v_total + 1;
    INSERT INTO agency_posts (company_id, planejamento_id, cliente_id, assunto, publicar_em, redes, servico_id, status, ordem)
    VALUES (f.company_id, v_plan, f.erp_cliente_id, v_assunto, v_pub, ARRAY[]::text[], v_srv, 'nao_iniciada', v_ordem);
  END LOOP;

  IF v_total = 0 THEN
    -- nenhum post válido: desfaz o planejamento vazio
    DELETE FROM agency_planejamentos WHERE id = v_plan;
    RETURN jsonb_build_object('ok', false, 'erro', 'nenhum_post_valido');
  END IF;

  RETURN jsonb_build_object('ok', true, 'planejamento_id', v_plan, 'ja_existia', false, 'itens', v_total, 'mes', v_mes);
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_rascunho_proximo_mes_gravar(uuid, date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_rascunho_proximo_mes_gravar(uuid, date, jsonb) TO authenticated;
