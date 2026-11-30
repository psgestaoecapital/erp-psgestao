-- Oficina centralizado · 5 ajustes na OS (PR A: itens 2, 3, 5 + gravação do KM; o texto do KM na nota é a PR B).
-- Empresas: modelo_atendimento='centralizado' (163, Vianz, Triches). Tablet (Gean) INALTERADO.
-- ADITIVO/idempotente. Lê as definições vivas (RD-38) e só acrescenta.

-- ╔═══ (3) Parâmetro "Trabalhar com aprovação da OS" ═══╗
ALTER TABLE public.erp_oficina_parametros
  ADD COLUMN IF NOT EXISTS trabalha_com_aprovacao boolean NOT NULL DEFAULT true;  -- true = comportamento de hoje (preserva todas)

-- ╔═══ (3) modelo de atendimento devolve também o novo parâmetro ═══╗
CREATE OR REPLACE FUNCTION public.fn_oficina_modelo_atendimento(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_modelo text; v_papel text; v_aprov boolean;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('modelo', 'tablet', 'pode_preco', false, 'trabalha_com_aprovacao', true);
  END IF;
  SELECT modelo_atendimento, COALESCE(trabalha_com_aprovacao, true) INTO v_modelo, v_aprov
    FROM erp_oficina_parametros WHERE company_id = p_company_id;
  v_papel := public.fn_oficina_papel(p_company_id);
  RETURN jsonb_build_object(
    'modelo', COALESCE(v_modelo, 'tablet'),
    'pode_preco', COALESCE(v_modelo, 'tablet') = 'centralizado'
                  AND COALESCE(v_papel, '') NOT IN ('OFICINA_MECANICO', 'CLIENT_OPERATOR'),
    -- #ajuste3 · só o centralizado tem a opção; o tablet é SEMPRE com aprovação.
    'trabalha_com_aprovacao', CASE WHEN COALESCE(v_modelo,'tablet') = 'centralizado' THEN COALESCE(v_aprov, true) ELSE true END);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_modelo_atendimento(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_modelo_atendimento(uuid) TO authenticated, service_role;

-- ╔═══ (2) diagnóstico obter: devolve o CUSTO do item (interno) ═══╗
-- custo_unitario só para a gestão (mesma regra do preço: nulo para o mecânico do tablet). Não vai no link público/PDF/NF
-- (esses usam outras funções, que NÃO recebem o custo). Só acrescenta a chave; todo o resto é idêntico.
CREATE OR REPLACE FUNCTION public.fn_oficina_diagnostico_obter(p_company_id uuid, p_os_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH f AS (SELECT (public.fn_oficina_papel(p_company_id) = 'OFICINA_MECANICO') AS mec),
  itens AS (
    SELECT i.*,
      ROUND(COALESCE(i.preco,0) * COALESCE(i.quantidade,1), 2) AS subtotal,
      CASE WHEN i.aprovado IS TRUE THEN 'aprovado'
           WHEN i.aprovado IS FALSE AND i.aprovado_em IS NOT NULL THEN 'recusado'
           ELSE 'pendente' END AS status_item
    FROM erp_os_diagnostico_item i
    WHERE i.os_id = p_os_id AND i.company_id = p_company_id
  )
  SELECT jsonb_build_object(
    'os', (SELECT jsonb_build_object(
             'id', o.id, 'numero', o.numero, 'status', o.status,
             'cliente_nome', o.cliente_nome, 'placa', o.placa, 'marca', o.marca,
             'modelo', o.modelo, 'ano', o.ano, 'km', o.km,
             'defeito_relatado', o.defeito_relatado, 'diagnostico', o.diagnostico)
           FROM erp_os o
           WHERE o.id = p_os_id AND o.company_id = p_company_id
             AND (p_company_id IN (SELECT get_user_company_ids()) OR is_admin())),
    'itens', coalesce((SELECT jsonb_agg(jsonb_build_object(
             'id', i.id, 'tipo', i.tipo, 'servico_id', i.servico_id, 'produto_id', i.produto_id,
             'servico_fiscal_id', i.servico_fiscal_id,
             'descricao', i.descricao, 'quantidade', i.quantidade,
             'preco',    CASE WHEN (SELECT mec FROM f) THEN NULL ELSE i.preco END,
             'subtotal', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE i.subtotal END,
             -- #ajuste2 · custo unitário (interno) — nulo p/ o mecânico, como o preço
             'custo_unitario', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE i.custo_unitario END,
             'aprovado', i.aprovado, 'aprovado_em', i.aprovado_em, 'status_item', i.status_item,
             'tempo_estimado_h', i.tempo_estimado_h, 'severidade', i.severidade,
             'observacao', i.observacao) ORDER BY i.ordem, i.created_at)
           FROM itens i), '[]'::jsonb),
    'resumo', (SELECT jsonb_build_object(
             'total_aprovado', CASE WHEN (SELECT mec FROM f) THEN NULL ELSE COALESCE(SUM(subtotal) FILTER (WHERE status_item='aprovado'), 0) END,
             'total_geral',    CASE WHEN (SELECT mec FROM f) THEN NULL ELSE COALESCE(SUM(subtotal), 0) END,
             'qtd_aprovados',  COUNT(*) FILTER (WHERE status_item='aprovado'),
             'qtd_pendentes',  COUNT(*) FILTER (WHERE status_item='pendente'),
             'qtd_recusados',  COUNT(*) FILTER (WHERE status_item='recusado'))
           FROM itens)
  );
$function$;

-- ╔═══ (3) diagnóstico salvar: no modo "sem aprovação" os itens entram já aprovados ═══╗
-- Só muda o centralizado SEM aprovação (trabalha_com_aprovacao=false): itens novos/pendentes entram aprovado=true,
-- aprovado_em=now(), e recalcula o total da OS na hora (fn_os_recalcular_total_interno soma só aprovados). Com
-- aprovação (padrão) e no tablet, nada muda. RESTO IDÊNTICO à definição viva (RD-38).
CREATE OR REPLACE FUNCTION public.fn_oficina_diagnostico_salvar(p_company_id uuid, p_os_id uuid, p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_item jsonb; v_n int := 0; v_id uuid; v_ids uuid[] := ARRAY[]::uuid[]; v_bloqueados int := 0;
        v_prod uuid; v_custo numeric; v_pode_preco boolean; v_preco numeric;
        v_has_fiscal boolean; v_serv_fiscal uuid; v_auto_aprova boolean; v_modelo jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM erp_os WHERE id = p_os_id AND company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'OS nao encontrada nesta empresa');
  END IF;

  v_modelo := public.fn_oficina_modelo_atendimento(p_company_id);
  v_pode_preco := COALESCE((v_modelo->>'pode_preco')::boolean, false);
  -- #ajuste3 · modo "sem aprovação" (só centralizado): os itens já entram aprovados para o total/financeiro funcionarem.
  v_auto_aprova := (v_modelo->>'modelo') = 'centralizado' AND COALESCE((v_modelo->>'trabalha_com_aprovacao')::boolean, true) = false;

  UPDATE erp_os SET
    diagnostico = nullif(btrim(coalesce(p_dados->>'diagnostico','')), ''),
    km = coalesce(nullif(p_dados->>'km','')::int, km),
    updated_at = now()
  WHERE id = p_os_id AND company_id = p_company_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_dados->'itens', '[]'::jsonb))
  LOOP
    IF length(btrim(coalesce(v_item->>'descricao',''))) = 0 THEN CONTINUE; END IF;
    v_id := nullif(v_item->>'id','')::uuid;
    v_preco := CASE WHEN v_pode_preco THEN nullif(v_item->>'preco','')::numeric ELSE NULL END;

    v_prod := nullif(v_item->>'produto_id','')::uuid;
    v_custo := CASE WHEN v_prod IS NOT NULL THEN (
        SELECT coalesce(ve.preco_custo_medio, ve.preco_custo)
        FROM v_erp_produtos_estoque ve
        WHERE ve.id = v_prod AND ve.company_id = p_company_id LIMIT 1
      ) ELSE NULL END;

    v_has_fiscal := (v_item ? 'servico_fiscal_id');
    v_serv_fiscal := CASE WHEN v_has_fiscal
      THEN (SELECT s.id FROM erp_servicos s WHERE s.id = nullif(v_item->>'servico_fiscal_id','')::uuid AND s.company_id = p_company_id)
      ELSE NULL END;

    IF v_id IS NOT NULL THEN
      UPDATE erp_os_diagnostico_item SET
        tipo             = coalesce(nullif(v_item->>'tipo',''), tipo),
        servico_id       = nullif(v_item->>'servico_id','')::uuid,
        produto_id       = v_prod,
        descricao        = btrim(v_item->>'descricao'),
        quantidade       = coalesce(nullif(v_item->>'quantidade','')::numeric, 1),
        tempo_estimado_h = nullif(v_item->>'tempo_estimado_h','')::numeric,
        severidade       = coalesce(nullif(v_item->>'severidade',''), severidade),
        observacao       = nullif(v_item->>'observacao',''),
        custo_unitario   = COALESCE(custo_unitario, v_custo),
        preco            = CASE WHEN v_preco IS NOT NULL AND aprovado IS DISTINCT FROM true THEN v_preco ELSE preco END,
        servico_fiscal_id = CASE WHEN v_has_fiscal THEN v_serv_fiscal ELSE servico_fiscal_id END,
        -- #ajuste3 · sem aprovação: item pendente passa a aprovado ao salvar (o preço acima usa o estado ANTERIOR)
        aprovado         = CASE WHEN v_auto_aprova AND aprovado IS NULL THEN true ELSE aprovado END,
        aprovado_em      = CASE WHEN v_auto_aprova AND aprovado IS NULL THEN now() ELSE aprovado_em END
      WHERE id = v_id AND os_id = p_os_id AND company_id = p_company_id;
      IF FOUND THEN v_ids := array_append(v_ids, v_id); ELSE v_id := NULL; END IF;
    END IF;
    IF v_id IS NULL THEN
      INSERT INTO erp_os_diagnostico_item (company_id, os_id, tipo, servico_id, produto_id, descricao,
        quantidade, tempo_estimado_h, severidade, observacao, custo_unitario, ordem, criado_por, preco, servico_fiscal_id,
        aprovado, aprovado_em)
      VALUES (p_company_id, p_os_id, coalesce(nullif(v_item->>'tipo',''), 'servico'),
        nullif(v_item->>'servico_id','')::uuid, v_prod, btrim(v_item->>'descricao'),
        coalesce(nullif(v_item->>'quantidade','')::numeric, 1), nullif(v_item->>'tempo_estimado_h','')::numeric,
        coalesce(nullif(v_item->>'severidade',''), 'recomendado'), nullif(v_item->>'observacao',''), v_custo, v_n, auth.uid(), v_preco, v_serv_fiscal,
        CASE WHEN v_auto_aprova THEN true ELSE NULL END,
        CASE WHEN v_auto_aprova THEN now() ELSE NULL END)
      RETURNING id INTO v_id;
      v_ids := array_append(v_ids, v_id);
    END IF;
    v_n := v_n + 1;
  END LOOP;

  SELECT count(*) INTO v_bloqueados
  FROM erp_os_diagnostico_item d
  WHERE d.os_id = p_os_id AND d.company_id = p_company_id AND NOT (d.id = ANY(v_ids))
    AND ( EXISTS (SELECT 1 FROM erp_cotacoes_itens ci WHERE ci.origem_diag_item_id = d.id)
       OR EXISTS (SELECT 1 FROM erp_os_apontamento ap WHERE ap.diagnostico_item_id = d.id) );

  BEGIN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    SELECT p_company_id, auth.uid(), (SELECT email FROM users WHERE id = auth.uid()),
           'erp_os_diagnostico_item', d.id::text, 'EXCLUIU_ITEM',
           jsonb_build_object('os_id', p_os_id, 'tipo', d.tipo, 'descricao', d.descricao,
                              'quantidade', d.quantidade, 'preco', d.preco,
                              'produto_id', d.produto_id, 'servico_id', d.servico_id),
           NULL
    FROM erp_os_diagnostico_item d
    WHERE d.os_id = p_os_id AND d.company_id = p_company_id AND NOT (d.id = ANY(v_ids))
      AND NOT ( EXISTS (SELECT 1 FROM erp_cotacoes_itens ci WHERE ci.origem_diag_item_id = d.id)
             OR EXISTS (SELECT 1 FROM erp_os_apontamento ap WHERE ap.diagnostico_item_id = d.id) );
  EXCEPTION WHEN OTHERS THEN NULL; END;

  DELETE FROM erp_os_diagnostico_item d
  WHERE d.os_id = p_os_id AND d.company_id = p_company_id AND NOT (d.id = ANY(v_ids))
    AND NOT ( EXISTS (SELECT 1 FROM erp_cotacoes_itens ci WHERE ci.origem_diag_item_id = d.id)
           OR EXISTS (SELECT 1 FROM erp_os_apontamento ap WHERE ap.diagnostico_item_id = d.id) );

  -- #ajuste3 · sem aprovação: recalcula o total agora (soma só aprovados — que acabaram de entrar aprovados).
  IF v_auto_aprova THEN PERFORM public.fn_os_recalcular_total_interno(p_os_id); END IF;

  RETURN jsonb_build_object('ok', true, 'os_id', p_os_id, 'itens', v_n, 'nao_removidos', v_bloqueados);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_diagnostico_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_diagnostico_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

-- ╔═══ (5) adicionar mecânico à OS (centralizado · um ou mais) ═══╗
-- Espelha fn_os_designar_responsavel, mas papel 'mecanico' e PERMITE VÁRIOS ativos. Nome livre cadastra na 1ª vez
-- (só o nome, sem login). Dedup por nome normalizado (sem acento/caixa/espaço) entre os ativos da OS.
CREATE OR REPLACE FUNCTION public.fn_os_mecanico_adicionar(p_os_id uuid, p_nome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_os erp_os; v_nome text; v_uid uuid := auth.uid();
BEGIN
  SELECT * INTO v_os FROM erp_os WHERE id = p_os_id;
  IF v_os IS NULL OR NOT (v_os.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta OS');
  END IF;
  v_nome := initcap(btrim(coalesce(p_nome, '')));
  IF v_nome = '' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe o nome do mecânico.'); END IF;
  IF v_nome ILIKE '%@%' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Use o nome do mecânico, não e-mail/login.'); END IF;
  -- já indicado (ativo)? dedup por nome normalizado — não duplica
  IF EXISTS (SELECT 1 FROM erp_os_mecanico m WHERE m.os_id = p_os_id AND m.ativo
             AND public.fn_texto_busca_norm(m.mecanico_nome) = public.fn_texto_busca_norm(v_nome)) THEN
    RETURN jsonb_build_object('ok', true, 'nome', v_nome, 'ja_indicado', true);
  END IF;
  INSERT INTO erp_os_mecanico (company_id, os_id, mecanico_nome, papel, criado_por)
    VALUES (v_os.company_id, p_os_id, v_nome, 'mecanico', v_uid);
  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
    VALUES (v_os.company_id, v_uid, 'erp_os', v_os.numero, 'INCLUIU_MECANICO', jsonb_build_object('mecanico', v_nome));
  RETURN jsonb_build_object('ok', true, 'nome', v_nome);
END $function$;
REVOKE ALL ON FUNCTION public.fn_os_mecanico_adicionar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_mecanico_adicionar(uuid, text) TO authenticated, service_role;

-- ╔═══ (5) relatório "Serviços por mecânico" (leitura, com rateio) ═══╗
-- Para cada mecânico ATIVO das OS do período (por data de ENTREGA), o total de SERVIÇOS (itens tipo='servico'
-- aprovados, preco×qtd) RATEADO igualmente entre os mecânicos ativos de cada OS. Peças NÃO entram. Mostra a situação
-- do financeiro de cada OS (gerado/por_fora/pendente). Só leitura; não usa erp_os_apontamento (tablet).
CREATE OR REPLACE FUNCTION public.fn_oficina_servicos_por_mecanico(p_company_id uuid, p_de date, p_ate date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v jsonb; v_fora uuid[] := ARRAY[]::uuid[];
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;
  -- "por fora" só se a tabela existir (independe da PR do financeiro por fora)
  IF to_regclass('public.erp_os_fin_fora') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(array_agg(os_id), ARRAY[]::uuid[]) FROM public.erp_os_fin_fora WHERE company_id = $1'
      INTO v_fora USING p_company_id;
  END IF;

  WITH os_periodo AS (
    SELECT o.id, o.numero,
           (o.entregue_em AT TIME ZONE 'America/Sao_Paulo')::date AS data_entrega,
           CASE WHEN COALESCE(o.titulos_gerados,false) OR o.lancamento_id IS NOT NULL THEN 'gerado'
                WHEN o.id = ANY(v_fora) THEN 'por_fora' ELSE 'pendente' END AS financeiro
    FROM erp_os o
    WHERE o.company_id = p_company_id AND NOT COALESCE(o.excluida,false)
      AND o.entregue_em IS NOT NULL
      AND (o.entregue_em AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_de AND p_ate
  ), serv AS (
    SELECT i.os_id, COALESCE(SUM(ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1),2)),0) AS total_servico
    FROM erp_os_diagnostico_item i
    WHERE i.company_id = p_company_id AND i.tipo = 'servico' AND i.aprovado IS TRUE
      AND i.os_id IN (SELECT id FROM os_periodo)
    GROUP BY i.os_id
  ), mecs AS (
    SELECT m.os_id, initcap(btrim(m.mecanico_nome)) AS nome
    FROM erp_os_mecanico m
    WHERE m.company_id = p_company_id AND m.ativo AND btrim(coalesce(m.mecanico_nome,'')) <> ''
      AND m.os_id IN (SELECT id FROM os_periodo)
  ), mec_cnt AS (
    SELECT os_id, COUNT(*) AS n FROM mecs GROUP BY os_id
  ), rateio AS (
    SELECT op.id AS os_id, op.numero, op.data_entrega, op.financeiro, m.nome,
           COALESCE(s.total_servico,0) AS total_servico_os,
           ROUND(COALESCE(s.total_servico,0) / NULLIF(c.n,0), 2) AS rateio
    FROM os_periodo op
    JOIN mecs m ON m.os_id = op.id
    JOIN mec_cnt c ON c.os_id = op.id
    LEFT JOIN serv s ON s.os_id = op.id
  ), por_mec AS (
    SELECT nome, COUNT(*) AS qtd_os, ROUND(SUM(rateio),2) AS total_servicos
    FROM rateio GROUP BY nome
  )
  SELECT jsonb_build_object(
    'ok', true, 'de', p_de, 'ate', p_ate,
    'mecanicos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'mecanico', pm.nome,
        'qtd_os', pm.qtd_os,
        'total_servicos', pm.total_servicos,
        'os', (SELECT jsonb_agg(jsonb_build_object(
                 'numero', r2.numero, 'data_entrega', r2.data_entrega,
                 'servico_total_os', r2.total_servico_os, 'rateio', r2.rateio, 'financeiro', r2.financeiro)
                 ORDER BY r2.data_entrega DESC, r2.numero)
               FROM rateio r2 WHERE r2.nome = pm.nome)
      ) ORDER BY pm.total_servicos DESC, pm.nome)
      FROM por_mec pm
    ), '[]'::jsonb),
    -- conferência: soma dos rateios do período bate com a soma dos serviços das OS (com mecânico indicado)
    'total_rateado', COALESCE((SELECT ROUND(SUM(rateio),2) FROM rateio), 0),
    'total_servicos_os', COALESCE((SELECT ROUND(SUM(t),2) FROM (
        SELECT DISTINCT os_id, total_servico_os AS t FROM rateio) q), 0)
  ) INTO v;
  RETURN v;
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_servicos_por_mecanico(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_servicos_por_mecanico(uuid, date, date) TO authenticated, service_role;

-- ╔═══ (5) tela no MENU (module_catalog) e em system_screens ═══╗
INSERT INTO public.module_catalog (id, nome, rota, ativo, grupo, layer, ordem, subgrupo, vertical_specific, dependencies)
SELECT 'oficina_servicos_mecanico', 'Serviços por mecânico', '/dashboard/oficina/servicos-mecanico', true, 'oficina', '3_specific', 23, 'oficina_operacao', ARRAY['oficina']::text[], ARRAY['oficina_os']::text[]
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='module_catalog')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.system_screens (id, area, rota, modulo, titulo, rpcs_chamadas, views_consumidas, estado_real, auditavel_robo, prioridade_monitoramento)
SELECT gen_random_uuid()::text, 'oficina', '/dashboard/oficina/servicos-mecanico', 'oficina_servicos_mecanico', 'Serviços por mecânico',
       ARRAY['fn_oficina_servicos_por_mecanico']::text[], ARRAY['erp_os','erp_os_mecanico','erp_os_diagnostico_item']::text[], 'parcial', true, 'media'
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='system_screens')
  AND NOT EXISTS (SELECT 1 FROM public.system_screens WHERE rota = '/dashboard/oficina/servicos-mecanico');

-- ╔═══ AJUDA "?" RD-95 ═══╗
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'oficina', 'publicado'
FROM (VALUES
 ('oficina.param.trabalha_aprovacao','Parâmetros da oficina','Trabalhar com aprovação da OS',
  'Escolha se a OS passa pela aprovação do cliente antes de entrar no financeiro.',
  'Sim: a OS passa pela aprovação do cliente e o valor só entra no financeiro depois de aprovada. Não: a OS não tem etapa de aprovação, e o ciclo é mais rápido.',
  'Oficina que fecha na hora com o cliente presente: escolha Não.',
  'Trocar para Não e estranhar que OS antigas não aprovadas só entram ao salvar de novo.', 60, '/dashboard/oficina/tempario'),
 ('os.km','Ordem de Serviço','KM do veículo',
  'A quilometragem do veículo na entrada (opcional, só números).',
  'Fica no histórico da OS e pode sair na nota fiscal (KM: …).',
  '85000', 'Digitar pontos/letras — informe só o número.', 61, '/dashboard/os'),
 ('os.item_custo','Ordem de Serviço','Custo da peça',
  'Valor de custo da peça (vem do estoque). Informação interna.',
  'Mostra a margem ao lado do preço de venda. Não aparece para o cliente (link público, PDF ou nota).',
  'Custo 40,00 · venda 90,00.', 'Confundir custo com preço de venda — o cliente vê só a venda.', 62, '/dashboard/os'),
 ('os.mecanico','Ordem de Serviço','Mecânico que atendeu',
  'Indique um ou mais mecânicos que atenderam a OS. Se não estiver na lista, digite o nome (cadastra na 1ª vez).',
  'Alimenta o relatório "Serviços por mecânico" (o total de serviços é rateado igualmente entre os indicados).',
  'João e Pedro na mesma OS → o serviço divide meio a meio.',
  'Digitar e-mail/login — use só o nome.', 63, '/dashboard/os'),
 ('oficina.rel.servicos_mecanico.periodo','Serviços por mecânico','Período (por entrega)',
  'O intervalo de datas; o recorte usa a DATA DE ENTREGA da OS.',
  'Define quais OS entram na conta de cada mecânico.',
  '01/11 a 30/11.', 'Esperar OS ainda não entregue — só entra depois de entregue.', 64, '/dashboard/oficina/servicos-mecanico'),
 ('oficina.rel.servicos_mecanico.rateio','Serviços por mecânico','Total de serviços (rateado)',
  'Soma dos serviços das OS em que o mecânico atuou, rateada igualmente quando há mais de um mecânico na OS.',
  'Base justa para comissão/produtividade por pessoa, sem contar peças.',
  'OS de R$ 100 com 2 mecânicos → R$ 50 para cada.',
  'Achar que peça entra — só serviço entra no rateio.', 65, '/dashboard/oficina/servicos-mecanico')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
